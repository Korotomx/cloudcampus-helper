const MOD_LINK = /\/mod\/([a-z0-9_]+)\/view\.php\?id=(\d+)/i;

export function classifySubmission({ hasOnline = false, hasFiles = false } = {}) {
  if (hasOnline && hasFiles) return 'both';
  if (hasOnline) return 'online';
  if (hasFiles) return 'file';
  return 'none';
}

export function parseModLink(href = '') {
  const match = String(href).match(MOD_LINK);
  return match ? { mod: match[1].toLowerCase(), cmid: match[2] } : null;
}

export function isAssignment(item) {
  return parseModLink(item?.href)?.mod === 'assign';
}

export function isH5P(item) {
  const mod = parseModLink(item?.href)?.mod;
  return mod === 'hvp' || mod === 'h5pactivity';
}

export function isEmptyGrade(grade = '') {
  const value = String(grade).trim();
  return value === '' || value === '-' || value === '–';
}

export function selectGradeGaps(items = []) {
  return items.filter((item) => isAssignment(item) && isEmptyGrade(item.grade));
}

export function summarizeGradeGaps(items = []) {
  const assignments = items.filter(isAssignment);
  const gaps = assignments.filter((item) => isEmptyGrade(item.grade));
  const h5pGaps = items.filter(
    (item) => (item.mod === 'hvp' || item.mod === 'h5pactivity') && isEmptyGrade(item.grade),
  );
  return { total: items.length, assignments, gaps, h5pGaps };
}

export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function paragraphsToHtml(text = '') {
  return String(text)
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

export function safeFileName(value = 'file') {
  const name = String(value)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return name || 'file';
}

export function splitLines(text = '') {
  return String(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function parsePoster(text = '') {
  const lines = splitLines(text);
  const result = { title: '', sections: [], conclusion: '' };
  let current = null;
  for (const line of lines) {
    if (/^title:/i.test(line)) {
      result.title = line.replace(/^title:\s*/i, '');
      continue;
    }
    if (/^section\s+\d+\s*[-–:]/i.test(line)) {
      const match = line.match(/^section\s+\d+\s*[-–:]\s*([^:]+):\s*(.*)$/i);
      current = { heading: match?.[1]?.trim() ?? line, body: match?.[2]?.trim() ?? '' };
      result.sections.push(current);
      continue;
    }
    if (/^conclusion:/i.test(line)) {
      result.conclusion = line.replace(/^conclusion:\s*/i, '');
      current = null;
      continue;
    }
    if (current) current.body = `${current.body} ${line}`.trim();
  }
  return result;
}

export function parseMindMap(text = '') {
  const lines = splitLines(text);
  const result = { question: '', position: '', branches: [], conclusion: '' };
  let current = null;
  for (const line of lines) {
    if (/^essay question:/i.test(line)) {
      result.question = line.replace(/^essay question:\s*/i, '');
      continue;
    }
    if (/^position:/i.test(line)) {
      result.position = line.replace(/^position:\s*/i, '');
      continue;
    }
    if (/^branch\s+\d+/i.test(line)) {
      const match = line.match(/^branch\s+\d+\s*[-–:]\s*([^:]+):\s*(.*)$/i);
      current = { heading: match?.[1]?.trim() ?? line, body: match?.[2]?.trim() ?? '' };
      result.branches.push(current);
      continue;
    }
    if (/^conclusion:/i.test(line)) {
      result.conclusion = line.replace(/^conclusion:\s*/i, '');
      current = null;
      continue;
    }
    if (current) current.body = `${current.body} ${line}`.trim();
  }
  return result;
}

export function statusFromText(text = '') {
  const value = String(text).toLowerCase();
  if (/draft \(not submitted\)/.test(value)) return 'draft';
  if (/submitted for grading|marked for grading|\bgraded\b/.test(value) && !/not graded/.test(value)) {
    return 'submitted';
  }
  if (/no submissions have been made|no submission|not submitted|not graded/.test(value)) return 'new';
  if (/reopened/.test(value)) return 'reopened';
  return 'unknown';
}
