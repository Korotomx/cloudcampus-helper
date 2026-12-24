import fs from 'node:fs/promises';
import path from 'node:path';
import { isEmptyGrade, isAssignment, summarizeGradeGaps } from './assign.js';
import { writeAssignmentFile } from './assignFiles.js';
import { readSubmissionStatus, runAssignmentSubmission } from './assignDriver.js';
import { SessionExpiredError } from './errors.js';
import { readGradeReport } from './gradebook.js';
import { formatDuration } from './report.js';
import { emitActivity } from './activityLog.js';

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function loadAssignmentAnswers(config) {
  const scopedPath = path.join(
    config.rootDir,
    'data',
    config.semester ?? 'unknown-semester',
    'assignments',
    'answers.json',
  );
  try {
    return { filePath: scopedPath, answers: JSON.parse(await fs.readFile(scopedPath, 'utf8')) };
  } catch {
    const legacyPath = path.join(config.rootDir, 'data', 'assignments', 'answers.json');
    const answers = await readJson(legacyPath, {});
    return { filePath: legacyPath, answers };
  }
}

export function buildAssignmentPlan(gradeItems, answers) {
  return gradeItems
    .filter(isAssignment)
    .map((item) => ({
      item,
      content: answers[item.cmid] ?? null,
      missingContent: !answers[item.cmid],
      gap: isEmptyGrade(item.grade),
    }));
}

function parseIdSet(value) {
  if (!value || value === true) return null;
  const ids = String(value)
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitterDelay(baseMs) {
  const base = Math.max(0, Number(baseMs) || 0);
  if (base === 0) return 0;
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

function buildAssignmentReport({ config, results, mode, startedAt, elapsedMs, paused }) {
  const lines = [
    `# Assignment run report — ${config.semester ?? 'unknown semester'}`,
    '',
    `- Mode: ${mode}`,
    `- Started: ${startedAt}`,
    `- Duration: ${formatDuration(elapsedMs)}`,
    `- Paused: ${paused}`,
    '',
    '| cmid | Assignment | Status | Notes |',
    '|---|---|---|---|',
  ];
  for (const result of results) {
    const notes = [
      result.reason,
      result.online ? `online ${result.online.length} chars` : '',
      result.upload ? `files ${result.upload.count ?? result.upload.uploaded?.length ?? 0}` : '',
      result.final?.statusText ? `final: ${result.final.statusText}` : '',
      result.final?.formErrors?.length ? `form: ${result.final.formErrors.join('; ')}` : '',
      result.before?.statusText ? `before: ${result.before.statusText}` : '',
    ]
      .filter(Boolean)
      .join('; ')
      .replace(/\|/g, '/');
    lines.push(
      `| ${result.cmid} | ${result.name ?? ''} | ${result.status} | ${notes} |`,
    );
  }
  return lines.join('\n');
}

export async function runAssignments(page, config, flags = {}) {
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const { answers, filePath: answersPath } = await loadAssignmentAnswers(config);
  const gradebook = await readGradeReport(page, config);
  const plan = buildAssignmentPlan(gradebook.items, answers);
  const idSet = parseIdSet(flags.id);
  const dryRun = !flags.submit && !flags.verify;
  const mode = flags.verify ? 'verify' : dryRun ? 'dry-run' : 'submit';
  const acceptStatement = Boolean(flags['accept-statement']);
  const results = [];
  let paused = false;

  const selected = plan.filter((entry) => (idSet ? idSet.has(entry.item.cmid) : true));
  emitActivity({
    type: 'assign.start',
    source: 'assign',
    message: `作业流程：${mode} · ${selected.length} 项`,
    data: { mode, selected: selected.length },
  });
  console.log(
    `[assign] grade items: ${gradebook.items.length}; assignments: ${plan.length}; selected: ${selected.length}; mode: ${mode}`,
  );
  if (!answersPath) console.log('[assign] no answers file found');

  for (const entry of selected) {
    const { item, content } = entry;
    const base = {
      cmid: item.cmid,
      name: item.name,
      grade: item.grade,
      href: item.href,
    };

    if (entry.missingContent && !flags.verify) {
      emitActivity({
        type: 'assign.skip',
        source: 'assign',
        message: `跳过：${item.name}（缺少作答内容）`,
        data: { cmid: item.cmid },
      });
      results.push({ ...base, status: 'no-content', reason: `missing ${answersPath}` });
      console.log(`[assign] ${item.name}: no content`);
      continue;
    }

    if (flags.verify) {
      try {
        const before = await readSubmissionStatus(page, item);
        results.push({ ...base, status: before.status, before });
        emitActivity({
          type: 'assign.verify',
          source: 'assign',
          message: `${item.name}：${before.status}`,
          data: { cmid: item.cmid, status: before.status },
        });
        console.log(`[assign] ${item.name}: ${before.status} (${before.statusText || 'no status'})`);
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          paused = true;
          results.push({ ...base, status: 'paused', reason: error.message });
          emitActivity({ type: 'assign.paused', source: 'assign', message: '会话过期，作业流程暂停', data: {} });
          break;
        }
        emitActivity({
          type: 'assign.failed',
          source: 'assign',
          message: `失败：${item.name}（${error.message}）`,
          data: { cmid: item.cmid },
        });
        results.push({ ...base, status: 'failed', reason: error.message });
        console.log(`[assign] ${item.name}: failed ${error.message}`);
      }
      await sleep(400);
      continue;
    }

    const outDir = path.join(
      config.runsDir,
      config.semester ?? 'unknown-semester',
      'assignments',
    );
    const contentDir = path.join(outDir, 'files', item.cmid);
    const screenshotDir = path.join(outDir, item.cmid);
    const filePaths = [];

    try {
      if (content.file) {
        const generated = await writeAssignmentFile(
          {
            type: content.file.type,
            layout: content.file.layout,
            name: content.file.name,
            text: content.text,
            title: content.title,
          },
          contentDir,
        );
        filePaths.push(generated);
        console.log(`[assign] ${item.name}: generated ${path.basename(generated)}`);
      }
    } catch (error) {
      results.push({ ...base, status: 'file-failed', reason: error.message });
      console.log(`[assign] ${item.name}: file generation failed: ${error.message}`);
      continue;
    }

    try {
      emitActivity({
        type: 'assign.start_item',
        source: 'assign',
        message: `处理作业：${item.name}`,
        data: { cmid: item.cmid, mode },
      });
      const result = await runAssignmentSubmission(
        page,
        config,
        item,
        { ...content, force: Boolean(flags.force) },
        {
          filePaths,
          submit: Boolean(flags.submit),
          dryRun,
          acceptStatement,
          screenshotDir,
        },
      );
      results.push({ ...base, ...result });
      emitActivity({
        type: 'assign.done',
        source: 'assign',
        message: `${item.name}：${result.status}${result.reason ? `（${result.reason}）` : ''}`,
        data: { cmid: item.cmid, status: result.status },
      });
      console.log(
        `[assign] ${item.name}: ${result.status}${result.reason ? ` (${result.reason})` : ''}`,
      );
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        paused = true;
        results.push({ ...base, status: 'paused', reason: error.message });
        emitActivity({ type: 'assign.paused', source: 'assign', message: '会话过期，作业流程暂停', data: {} });
        console.log('[assign] paused: session expired');
        break;
      }
      results.push({ ...base, status: 'failed', reason: error.message });
      emitActivity({
        type: 'assign.failed',
        source: 'assign',
        message: `失败：${item.name}（${error.message}）`,
        data: { cmid: item.cmid },
      });
      console.log(`[assign] ${item.name}: failed ${error.message}`);
    }

    await sleep(jitterDelay(config.assignmentDelayMs ?? 12000));
  }

  const elapsedMs = Date.now() - startedMs;
  await fs.mkdir(
    path.join(config.runsDir, config.semester ?? 'unknown-semester', 'assignments'),
    { recursive: true },
  );
  const stamp = Date.now();
  const manifestPath = path.join(
    config.runsDir,
    config.semester ?? 'unknown-semester',
    'assignments',
    `assign-run-${stamp}.json`,
  );
  const reportPath = path.join(
    config.runsDir,
    config.semester ?? 'unknown-semester',
    'assignments',
    `assign-report-${stamp}.md`,
  );
  await fs.writeFile(
    manifestPath,
    JSON.stringify(
      {
        mode,
        startedAt,
        elapsedMs,
        paused,
        gradebook: gradebook.items,
        results,
      },
      null,
      2,
    ),
  );
  await fs.writeFile(
    reportPath,
    buildAssignmentReport({
      config,
      results,
      mode,
      startedAt,
      elapsedMs,
      paused,
    }),
  );
  emitActivity({
    type: 'assign.finish',
    source: 'assign',
    message: `作业流程结束：${mode} · ${results.length} 项`,
    data: { mode, results: results.length, paused },
  });

  return {
    manifestPath,
    reportPath,
    results,
    paused,
    counts: results.reduce((accumulator, result) => {
      accumulator[result.status] = (accumulator[result.status] ?? 0) + 1;
      return accumulator;
    }, {}),
  };
}

export async function printGradeGaps(page, config, flags = {}) {
  const gradebook = await readGradeReport(page, config);
  const summary = summarizeGradeGaps(gradebook.items);
  if (flags.json) {
    console.log(JSON.stringify({
      total: summary.total,
      assignmentGaps: summary.gaps.map(({ cmid, name, grade, href }) => ({ cmid, name, grade, href })),
      h5pGaps: summary.h5pGaps.map(({ cmid, name, href }) => ({ cmid, name, href })),
    }, null, 2));
    return { gradebook, ...summary };
  }
  const assignments = summary.assignments;
  const gaps = summary.gaps;
  console.log(`[grade] items: ${gradebook.items.length}; assignments: ${assignments.length}; assignment gaps: ${gaps.length}`);
  for (const item of gaps) {
    console.log(`[grade] ${item.cmid} | ${item.name} | grade=${item.grade || '-'} | ${item.href}`);
  }
  const h5pGaps = summary.h5pGaps;
  console.log(`[grade] ungraded H5P items: ${h5pGaps.length}`);
  for (const item of h5pGaps) {
    console.log(`[grade] ${item.cmid} | ${item.name} | ${item.href}`);
  }
  console.log('[grade] note: grade "-" means "not graded yet", not necessarily "not submitted".');
  console.log('[grade] note: submitted assignments keep "-" until a teacher grades them.');
  return { gradebook, ...summary };
}
