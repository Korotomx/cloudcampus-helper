import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { escapeHtml, paragraphsToHtml, parseMindMap, parsePoster, splitLines } from './assign.js';

const execFileAsync = promisify(execFile);

function wrapText(text = '', maxChars = 78) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line ? `${line} ${word}` : word).length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function svgText(lines, { x, y, size = 24, lineHeight = 34, fill = '#1f2937', weight = 'normal' }) {
  return lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${y + index * lineHeight}" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeHtml(line)}</text>`,
    )
    .join('\n');
}

function renderTextPage({ title, text, subtitle = '' }) {
  const bodyLines = [];
  for (const paragraph of String(text).split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)) {
    for (const line of wrapText(paragraph, 84)) bodyLines.push(line);
    bodyLines.push('');
  }
  const height = Math.max(1800, 360 + bodyLines.length * 34 + 180);
  const paragraphs = [];
  let cursor = 220;
  for (const line of bodyLines) {
    if (!line) {
      cursor += 18;
      continue;
    }
    paragraphs.push(`<text x="110" y="${cursor}" font-family="DejaVu Sans, sans-serif" font-size="26" fill="#1f2937">${escapeHtml(line)}</text>`);
    cursor += 34;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="${height}" viewBox="0 0 1400 ${height}">
  <rect width="1400" height="${height}" fill="#ffffff"/>
  <rect x="0" y="0" width="1400" height="18" fill="#2563eb"/>
  ${title ? svgText(wrapText(title, 40), { x: 110, y: 110, size: 42, weight: 'bold' }) : ''}
  ${subtitle ? svgText(wrapText(subtitle, 70), { x: 110, y: 165, size: 20, fill: '#64748b' }) : ''}
  ${paragraphs.join('\n')}
  </svg>`;
}

function renderMindMap(text) {
  const data = parseMindMap(text);
  const width = 1600;
  const height = 1100;
  const center = { x: 800, y: 555, w: 520, h: 170 };
  const branches = data.branches.slice(0, 4);
  const positions = [
    { x: 60, y: 170, w: 440, h: 230 },
    { x: 60, y: 690, w: 440, h: 230 },
    { x: 1100, y: 170, w: 440, h: 230 },
    { x: 1100, y: 690, w: 440, h: 230 },
  ];
  const lines = [];
  const boxes = [];
  for (let index = 0; index < branches.length; index += 1) {
    const branch = branches[index];
    const pos = positions[index];
    const endX = index < 2 ? pos.x + pos.w : pos.x;
    const endY = pos.y + pos.h / 2;
    lines.push(`<line x1="${center.x}" y1="${center.y}" x2="${endX}" y2="${endY}" stroke="#94a3b8" stroke-width="4"/>`);
    boxes.push(`<rect x="${pos.x}" y="${pos.y}" width="${pos.w}" height="${pos.h}" rx="18" fill="#eff6ff" stroke="#3b82f6" stroke-width="3"/>`);
    boxes.push(svgText(wrapText(branch.heading, 28), { x: pos.x + 24, y: pos.y + 48, size: 26, weight: 'bold', fill: '#1e40af' }));
    boxes.push(svgText(wrapText(branch.body, 38).slice(0, 6), { x: pos.x + 24, y: pos.y + 94, size: 19, lineHeight: 28 }));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#ffffff"/>
  ${svgText(wrapText(data.question || 'Mind map', 70), { x: 80, y: 70, size: 30, weight: 'bold' })}
  ${lines.join('\n')}
  <rect x="${center.x - center.w / 2}" y="${center.y - center.h / 2}" width="${center.w}" height="${center.h}" rx="22" fill="#1d4ed8"/>
  ${svgText(wrapText('Social media and youth travel', 30), { x: center.x - center.w / 2 + 28, y: center.y - 32, size: 26, weight: 'bold', fill: '#ffffff' })}
  ${svgText(wrapText(data.position || 'Balanced position', 38), { x: center.x - center.w / 2 + 28, y: center.y + 42, size: 19, fill: '#dbeafe' })}
  ${boxes.join('\n')}
  <rect x="220" y="960" width="1160" height="100" rx="16" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
  ${svgText(wrapText(`Conclusion: ${data.conclusion}`, 90), { x: 250, y: 1000, size: 20 })}
  </svg>`;
}

function renderPoster(text) {
  const data = parsePoster(text);
  const width = 1400;
  const height = 1900;
  const parts = [];
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(`<rect x="0" y="0" width="${width}" height="280" fill="#0f766e"/>`);
  parts.push(svgText(wrapText(data.title || 'Academic Poster', 42), { x: 80, y: 105, size: 44, lineHeight: 58, weight: 'bold', fill: '#ffffff' }));
  parts.push(svgText(['EAP101-ALC1 Academic Language and Communication Skills'], { x: 80, y: 235, size: 22, fill: '#ccfbf1' }));
  let y = 340;
  const colors = ['#ecfeff', '#f0fdf4', '#fff7ed'];
  data.sections.forEach((section, index) => {
    const bodyLines = wrapText(section.body, 70);
    const boxHeight = 170 + bodyLines.length * 32;
    parts.push(`<rect x="80" y="${y}" width="1240" height="${boxHeight}" rx="18" fill="${colors[index % colors.length]}" stroke="#5eead4" stroke-width="2"/>`);
    parts.push(svgText(wrapText(section.heading, 50), { x: 120, y: y + 60, size: 30, weight: 'bold', fill: '#0f766e' }));
    parts.push(svgText(bodyLines.slice(0, 8), { x: 120, y: y + 110, size: 22, lineHeight: 32 }));
    y += boxHeight + 40;
  });
  parts.push(`<rect x="80" y="${y}" width="1240" height="220" rx="18" fill="#1e293b"/>`);
  parts.push(svgText(['Conclusion'], { x: 120, y: y + 60, size: 30, weight: 'bold', fill: '#f8fafc' }));
  parts.push(svgText(wrapText(data.conclusion, 72).slice(0, 5), { x: 120, y: y + 110, size: 22, lineHeight: 32, fill: '#e2e8f0' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${parts.join('\n')}
  </svg>`;
}

export function buildImageSvg({ text = '', layout = 'text', title = '' }) {
  if (layout === 'mindmap') return renderMindMap(text);
  if (layout === 'poster') return renderPoster(text);
  if (layout === 'edited-work') return renderTextPage({ title: title || 'Edited Work', text, subtitle: 'Draft, revised version and editor notes' });
  return renderTextPage({ title: title || 'Response', text });
}

async function writeTempFile(extension, content) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloudcampus-assign-'));
  const filePath = path.join(dir, `document.${extension}`);
  await fs.writeFile(filePath, content);
  return { dir, filePath };
}

export async function writeDocx(text, outPath, title = '') {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: "Liberation Serif", "DejaVu Serif", serif; font-size: 12pt; line-height: 1.55; color: #111827; }
  h1 { font-size: 16pt; margin: 0 0 12pt; }
  p { margin: 0 0 8pt; }
</style></head>
<body>${title ? `<h1>${escapeHtml(title)}</h1>` : ''}${paragraphsToHtml(text)}</body></html>`;
  const { dir, filePath } = await writeTempFile('html', html);
  try {
    await execFileAsync(
      'soffice',
      ['--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', dir, filePath],
      { timeout: 120000 },
    );
    const produced = path.join(dir, 'document.docx');
    await fs.copyFile(produced, outPath);
    return outPath;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function writePng(spec, outPath) {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const svg = buildImageSvg(spec);
  const { dir, filePath } = await writeTempFile('svg', svg);
  try {
    await execFileAsync('rsvg-convert', ['-w', '1400', '-o', outPath, filePath], { timeout: 60000 });
    return outPath;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function writeAssignmentFile({ type, layout, text, title, name }, outDir) {
  const fileName = name || (type === 'png' ? 'response.png' : 'response.docx');
  const outPath = path.join(outDir, fileName);
  if (type === 'png') await writePng({ text, layout, title }, outPath);
  else await writeDocx(text, outPath, title);
  return outPath;
}

export function plainTextLines(text) {
  return splitLines(text);
}
