import fs from 'node:fs/promises';
import path from 'node:path';
import { SessionExpiredError } from './errors.js';
import { sectionSlug } from './extract.js';
import { buildFillPlan, shouldSkipActivity } from './fillPlan.js';
import { readCourseCompletion, readCourseCompletions, runActivity } from './h5pDriver.js';
import { buildReportMarkdown, formatDuration, summarizeAnswers } from './report.js';
import { findSectionDir, listSectionDirs } from './solveRun.js';
import { emitActivity } from './activityLog.js';

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function loadLocalSubmissions(config, sectionName) {
  const runDir = path.join(
    config.runsDir,
    config.semester ?? 'unknown-semester',
    sectionName,
  );
  const entries = await fs.readdir(runDir).catch(() => []);
  const submitted = new Map();

  for (const entry of entries.filter((name) => name.startsWith('run-') && name.endsWith('.json'))) {
    try {
      const data = JSON.parse(await fs.readFile(path.join(runDir, entry), 'utf8'));
      if (data.mode !== 'submit') continue;
      for (const result of data.results ?? []) {
        const submittedHere =
          result.status === 'ok' &&
          (result.completion === true ||
            result.fill?.submitted ||
            result.fill?.clickedFinish ||
            result.fill?.clickedCheck ||
            result.check?.clicked ||
            result.fill?.finalText ||
            result.fill?.summaryText?.includes('submitted for review'));
        if (submittedHere) submitted.set(result.activityId, { file: entry, result });
      }
    } catch {
      // Ignore unreadable or partial manifests.
    }
  }

  return submitted;
}

function filledCount(result) {
  return (
    result.fill.filled ??
    result.fill.completed ??
    result.fill.completedSets ??
    (result.fill.answered ? result.fill.answered.filter((entry) => entry.filled).length : 0)
  );
}

export async function runSection(page, config, flags = {}) {
  const startedAt = new Date();
  const startedMs = Date.now();
  const dir = flags.dir
    ? path.resolve(flags.dir)
    : await findSectionDir(config, flags.section);

  const questionsPayload = JSON.parse(await fs.readFile(path.join(dir, 'questions.json'), 'utf8'));
  const answersPayload = JSON.parse(await fs.readFile(path.join(dir, 'answers.json'), 'utf8'));
  const answerSummary = summarizeAnswers(answersPayload.answers);

  const plans = buildFillPlan(questionsPayload.questions, answersPayload.answers);
  const activitiesById = new Map(
    (questionsPayload.activities ?? []).map((activity) => [activity.id, activity]),
  );
  if (flags['include-empty']) {
    for (const activity of questionsPayload.activities ?? []) {
      if (Number(activity.questions ?? 0) === 0 && !plans.some((plan) => plan.activityId === activity.id)) {
        plans.push({
          activityId: activity.id,
          activityTitle: activity.title,
          questions: [],
        });
      }
    }
  }
  const selected = flags.activity
    ? plans.filter((plan) => plan.activityId === String(flags.activity))
    : plans;

  const sectionName = sectionSlug(questionsPayload.section);
  const localSubmissions = await loadLocalSubmissions(config, sectionName);

  const completionByActivity = await readCourseCompletions(
    page,
    config,
    selected.map((plan) => plan.activityId),
  );

  const results = [];
  for (const plan of selected) {
    const activity = activitiesById.get(plan.activityId);
    if (!activity?.href) {
      emitActivity({
        type: 'activity.skip',
        source: 'run',
        message: `跳过：${plan.activityTitle ?? plan.activityId}（缺少活动元数据）`,
        data: { activityId: plan.activityId },
      });
      results.push({
        activityId: plan.activityId,
        activityTitle: plan.activityTitle,
        status: 'skipped',
        reason: 'missing activity metadata',
      });
      continue;
    }

    const before = completionByActivity[plan.activityId];
    if (shouldSkipActivity(before, Boolean(flags.force))) {
      emitActivity({
        type: 'activity.skip',
        source: 'run',
        message: `跳过：${activity.title}（已完成）`,
        data: { activityId: plan.activityId, reason: 'already complete' },
      });
      results.push({
        activityId: plan.activityId,
        activityTitle: activity.title,
        status: 'skipped',
        reason: 'already complete',
        completion: true,
        completionInfo: before,
      });
      console.log(`[run] ${activity.title}: skipped (already complete)`);
      continue;
    }

    const local = localSubmissions.get(plan.activityId);
    if (local && !flags.force) {
      emitActivity({
        type: 'activity.skip',
        source: 'run',
        message: `跳过：${activity.title}（本地已提交）`,
        data: { activityId: plan.activityId, reason: 'already submitted locally' },
      });
      results.push({
        activityId: plan.activityId,
        activityTitle: activity.title,
        status: 'skipped',
        reason: 'already submitted locally',
        completion: before?.complete ?? null,
        completionInfo: before,
        localSubmission: local.file,
      });
      console.log(`[run] ${activity.title}: skipped (already submitted locally)`);
      continue;
    }

    emitActivity({
      type: 'activity.start',
      source: 'run',
      message: `开始：${activity.title}`,
      data: { activityId: plan.activityId, section: sectionName, mode: flags.submit ? 'submit' : 'dry-run' },
    });

    const screenshotDir = path.join(
      config.runsDir,
      config.semester ?? 'unknown-semester',
      sectionSlug(questionsPayload.section),
      plan.activityId,
    );

    const maxAttempts = 1 + (config.activityRetries ?? 2);
    let result = null;
    let lastError = null;
    let attemptsUsed = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        result = await runActivity(page, config, activity, plan.questions, {
          submit: Boolean(flags.submit),
          screenshotDir,
        });
        const completionInfo = await readCourseCompletion(page, config, plan.activityId);
        result.completionInfo = completionInfo;
        result.completion = completionInfo.complete;
        break;
      } catch (error) {
        if (error instanceof SessionExpiredError) throw error;
        lastError = error;
        result = null;
        if (attempt < maxAttempts) await page.waitForTimeout(2000);
      }
    }

    if (!result) {
      emitActivity({
        type: 'activity.failed',
        source: 'run',
        message: `失败：${activity.title}（${lastError?.message ?? 'unknown error'}）`,
        data: { activityId: plan.activityId, attempts: attemptsUsed },
      });
      results.push({
        activityId: plan.activityId,
        activityTitle: activity.title,
        status: 'failed',
        reason: lastError?.message ?? 'unknown error',
        attempts: attemptsUsed,
      });
      console.log(`[run] ${activity.title}: failed after ${attemptsUsed} attempts: ${lastError?.message ?? 'unknown'}`);
    } else {
      const status = result.completion === false ? 'incomplete' : 'ok';
      emitActivity({
        type: 'activity.done',
        source: 'run',
        message: `完成：${activity.title}（${result.mode} · ${filledCount(result)} 项 · completion=${result.completion}）`,
        data: { activityId: plan.activityId, status, attempts: attemptsUsed },
      });
      results.push({
        ...result,
        status,
        attempts: attemptsUsed,
      });
      console.log(
        `[run] ${activity.title}: ${result.mode} ${result.fill.type} filled=${filledCount(result)} completion=${result.completion} tracked=${result.completionInfo?.tracked}`,
      );
    }

    if (config.activityDelayMs > 0) {
      await page.waitForTimeout(config.activityDelayMs);
    }
  }

  const runDir = path.join(
    config.runsDir,
    config.semester ?? 'unknown-semester',
    sectionName,
  );
  const stamp = Date.now();
  const manifestPath = path.join(runDir, `run-${stamp}.json`);
  const reportPath = path.join(runDir, `report-${stamp}.md`);
  const mode = flags.submit ? 'submit' : 'dry-run';
  const elapsedMs = Date.now() - startedMs;

  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(
    manifestPath,
    JSON.stringify(
      {
        section: questionsPayload.section,
        mode,
        generatedAt: new Date().toISOString(),
        elapsedMs,
        answerSummary,
        results,
      },
      null,
      2,
    ),
  );
  await fs.writeFile(
    reportPath,
    buildReportMarkdown({
      section: questionsPayload.section,
      mode,
      startedAt: startedAt.toISOString(),
      elapsedMs,
      results,
      answerSummary,
    }),
  );
  emitActivity({
    type: 'section.done',
    source: 'run',
    message: `小节完成：${questionsPayload.section?.title ?? sectionName}（${results.length} 项 · ${mode}）`,
    data: { section: sectionName, mode, results: results.length },
  });

  return { dir, manifestPath, reportPath, results, answerSummary, elapsedMs };
}

function countStatuses(results = []) {
  return results.reduce((accumulator, result) => {
    accumulator[result.status] = (accumulator[result.status] ?? 0) + 1;
    return accumulator;
  }, {});
}

function buildCourseReport(config, summaries, { mode, startedAt, elapsedMs, paused }) {
  const lines = [
    `# Course run report — ${config.semester ?? 'unknown semester'}`,
    '',
    `- Mode: ${mode}`,
    `- Started: ${startedAt.toISOString()}`,
    `- Duration: ${formatDuration(elapsedMs)}`,
    `- Paused: ${paused}`,
  ];

  const totals = { total: 0, key: 0, primary: 0, cached: 0, divergent: 0, lowConfidence: 0, invalid: 0 };
  for (const summary of summaries.filter((entry) => entry.ok)) {
    for (const key of Object.keys(totals)) {
      totals[key] += summary.answerSummary?.[key] ?? 0;
    }
  }
  lines.push(
    `- Answers: ${totals.total} (key ${totals.key}, primary ${totals.primary}, cached ${totals.cached})`,
  );
  lines.push(
    `- Flags: divergent ${totals.divergent}, low-confidence ${totals.lowConfidence}, invalid ${totals.invalid}`,
  );
  lines.push(
    '',
    '| Section | Activities | ok | skipped | incomplete | failed | Report |',
    '|---|---|---|---|---|---|---|',
  );

  for (const summary of summaries) {
    if (!summary.ok) {
      const label = summary.skipped ? 'skipped' : 'failed';
      lines.push(
        `| ${path.basename(summary.dir)} | - | - | - | - | - | ${label}: ${summary.error ?? 'unknown'} |`,
      );
      continue;
    }
    const counts = countStatuses(summary.results);
    lines.push(
      `| ${path.basename(summary.dir)} | ${summary.results.length} | ${counts.ok ?? 0} | ${counts.skipped ?? 0} | ${counts.incomplete ?? 0} | ${counts.failed ?? 0} | ${summary.reportPath} |`,
    );
  }

  return lines.join('\n');
}

export async function runAllSections(page, config, flags = {}) {
  const startedAt = new Date();
  const startedMs = Date.now();
  const dirs = await listSectionDirs(config);
  const summaries = [];
  let paused = false;

  for (const dir of dirs) {
    if (!(await fileExists(path.join(dir, 'answers.json')))) {
      summaries.push({
        dir,
        ok: false,
        skipped: true,
        error: 'answers.json missing; run solve --all',
      });
      console.log(`[run] section ${path.basename(dir)}: skipped (answers.json missing)`);
      continue;
    }

    try {
      const result = await runSection(page, config, { ...flags, dir, section: undefined });
      summaries.push({
        dir,
        ok: true,
        results: result.results,
        answerSummary: result.answerSummary,
        reportPath: result.reportPath,
      });
      console.log(`[run] section ${path.basename(dir)}: ${result.results.length} activities`);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        paused = true;
        summaries.push({ dir, ok: false, paused: true, error: error.message });
        console.log('[run] paused: session expired; run `npm run login` and continue');
        break;
      }
      summaries.push({ dir, ok: false, error: error.message });
      console.log(`[run] section ${path.basename(dir)}: failed ${error.message}`);
    }
  }

  const reportPath = path.join(
    config.runsDir,
    config.semester ?? 'unknown-semester',
    `course-report-${Date.now()}.md`,
  );
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(
    reportPath,
    buildCourseReport(config, summaries, {
      mode: flags.submit ? 'submit' : 'dry-run',
      startedAt,
      elapsedMs: Date.now() - startedMs,
      paused,
    }),
  );

  return { summaries, reportPath, paused };
}
