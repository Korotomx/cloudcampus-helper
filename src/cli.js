#!/usr/bin/env node
import { loadConfig } from './config.js';
import { openBrowserSession, saveStorageState, waitForCourse } from './browser.js';
import { runExtract, runExtractAll } from './extractRun.js';
import { runProbe } from './probe.js';
import { runAllSections, runSection } from './runRun.js';
import { runSolve, runSolveAll } from './solveRun.js';
import { printGradeGaps, runAssignments } from './assignRun.js';
import { activityLogPath, configureActivityLog } from './activityLog.js';
import { startDashboard } from './dashboardServer.js';
import { writeCourseMeta } from './dataMeta.js';

function parseFlags(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      flags[key] = next;
      index += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

async function commandLogin(config) {
  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    console.log(`[login] browser opened: ${config.courseUrl}`);
    console.log('[login] complete Okta login in the browser; this exits once the course page is detected.');

    const ok = await waitForCourse(page, config);
    if (ok) await saveStorageState(context, config);
    console.log(ok ? '[login] logged in; session saved.' : '[login] timed out waiting for the course page.');
    process.exitCode = ok ? 0 : 1;
  } finally {
    await context.close();
    await browser.close();
  }
}

async function commandProbe(config, flags) {
  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await waitForCourse(page, config, config.probeLoginTimeoutMs ?? 30000);
    if (!ok) throw new Error(`course page not reached (current url: ${page.url()}); run \`npm run login\` first`);

    const result = await runProbe(page, config, flags);
    console.log(`[probe] sections: ${result.weeks.length}`);
    console.log(`[probe] activities: ${Object.entries(result.counts).map(([type, count]) => `${type}=${count}`).join(', ')}`);
    console.log(`[probe] H5P activities: ${result.h5pActivities.length}`);
    if (result.selected) {
      console.log(`[probe] captured: ${result.selected.weekTitle} / ${result.selected.title}`);
      console.log(`[probe] H5P contents: ${result.h5p?.contents.length ?? 0}, frames: ${result.h5p?.frames ?? 0}, requests: ${result.h5p?.requests ?? 0}`);
    } else {
      console.log('[probe] no H5P activity selected; course map saved only.');
    }
    console.log(`[probe] artifacts: ${result.outDir}`);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function commandExtract(config, flags) {
  if (!flags.all && !flags.section) {
    throw new Error('usage: npm run extract -- --section <number|title> | --all');
  }

  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await waitForCourse(page, config, config.probeLoginTimeoutMs ?? 30000);
    if (!ok) throw new Error(`course page not reached (current url: ${page.url()}); run \`npm run login\` first`);

    if (flags.all) {
      const result = await runExtractAll(page, config, flags);
      console.log(`[extract] sections with H5P: ${result.sections}`);
      for (const summary of result.summaries) {
        if (!summary.ok) console.log(`[extract] failed ${summary.section}: ${summary.error}`);
      }
      return;
    }

    const result = await runExtract(page, config, flags);
    console.log(`[extract] section: ${result.section.number ?? result.section.index} ${result.section.title}`);
    console.log(`[extract] activities: ${result.activities.length}, questions: ${result.questions.length}`);
    if (result.unsupported.length > 0) {
      console.log(`[extract] unsupported libraries: ${result.unsupported.join(', ')}`);
    }
    console.log(`[extract] output: ${result.outDir}`);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function commandSolve(config, flags) {
  if (!flags.all && !flags.section && !flags.dir) {
    throw new Error('usage: npm run solve -- --section <number> | --dir <path> | --all');
  }

  if (flags.all) {
    const result = await runSolveAll(config, flags);
    console.log(`[solve] sections: ${result.sections}`);
    for (const summary of result.summaries) {
      if (!summary.ok) console.log(`[solve] failed ${summary.dir}: ${summary.error}`);
    }
    return;
  }

  const result = await runSolve(config, flags);
  const keyed = result.answers.filter((answer) => answer.source === 'answer-key').length;
  const primary = result.answers.filter((answer) => answer.source === 'primary').length;
  const cached = result.answers.filter((answer) => answer.cached).length;
  const reviews = result.answers.filter((answer) => answer.review);
  const reconciled = reviews.filter((answer) => answer.review.status === 'reconciled').length;
  const divergent = reviews.filter((answer) => answer.review.status === 'divergent').length;
  const fallback = reviews.filter((answer) => answer.review.independent === false).length;

  console.log(`[solve] answers: ${result.answers.length} (answer-key ${keyed}, primary ${primary}, cached ${cached})`);
  console.log(`[solve] review: ${reviews.length} (reconciled ${reconciled}, divergent ${divergent}, fallback ${fallback})`);
  console.log(`[solve] output: ${result.dir}/answers.json`);
}

async function commandGrade(config, flags) {
  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await waitForCourse(page, config, config.probeLoginTimeoutMs ?? 30000);
    if (!ok) throw new Error(`course page not reached (current url: ${page.url()}); run \`npm run login\` first`);
    return await printGradeGaps(page, config, flags);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function commandDashboard(config, flags) {
  const port = Number(flags.port) || 4173;
  const dashboard = await startDashboard(config, { port });
  console.log(`[dashboard] ${dashboard.url}`);
  console.log('[dashboard] read-only monitor; press Ctrl+C to stop');
  return dashboard;
}

async function commandAssign(config, flags) {
  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await waitForCourse(page, config, config.probeLoginTimeoutMs ?? 30000);
    if (!ok) throw new Error(`course page not reached (current url: ${page.url()}); run \`npm run login\` first`);

    const result = await runAssignments(page, config, flags);
    console.log(`[assign] counts: ${Object.entries(result.counts).map(([key, value]) => `${key}=${value}`).join(', ')}`);
    console.log(`[assign] manifest: ${result.manifestPath}`);
    console.log(`[assign] report: ${result.reportPath}`);
    if (result.paused) {
      console.log('[assign] paused: session expired; run `npm run login`, then rerun');
      process.exitCode = 2;
    }
  } finally {
    await context.close();
    await browser.close();
  }
}

async function commandRun(config, flags) {
  if (!flags.all && !flags.section) {
    throw new Error('usage: npm run run -- --section <number> | --all [--only-incomplete] [--submit]');
  }

  const { browser, context, page } = await openBrowserSession(config);

  try {
    await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const ok = await waitForCourse(page, config, config.probeLoginTimeoutMs ?? 30000);
    if (!ok) throw new Error(`course page not reached (current url: ${page.url()}); run \`npm run login\` first`);

    if (flags.all) {
      const result = await runAllSections(page, config, flags);
      console.log(`[run] course report: ${result.reportPath}`);
      if (result.paused) {
        console.log('[run] paused: session expired; run `npm run login`, then rerun with --all --only-incomplete');
        process.exitCode = 2;
      }
      return;
    }

    const result = await runSection(page, config, flags);
    const counts = result.results.reduce((acc, entry) => {
      acc[entry.status] = (acc[entry.status] ?? 0) + 1;
      return acc;
    }, {});
    console.log(`[run] results: ${Object.entries(counts).map(([key, value]) => `${key}=${value}`).join(', ')}`);
    console.log(`[run] manifest: ${result.manifestPath}`);
    console.log(`[run] report: ${result.reportPath}`);
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  if (!command || command === 'help') {
    console.log('usage: node src/cli.js <login|probe|extract|solve|run|grade|assign|dashboard> [--course <id>] [--semester <name>] [--activity <index|url|id>] [--section <number|title>] [--dir <path>] [--all] [--only-incomplete] [--submit] [--verify] [--force] [--headless] [--include-empty] [--id <cmid[,cmid]>] [--accept-statement] [--json] [--port <port>]');
    return;
  }

  const config = await loadConfig({
    ...(flags.course ? { courseId: Number(flags.course) } : {}),
    ...(flags.semester ? { semester: String(flags.semester) } : {}),
    ...(flags.headless ? { headless: true } : {}),
  });
  configureActivityLog(activityLogPath(config));
  if (['extract', 'solve', 'run', 'assign'].includes(command)) writeCourseMeta(config);

  if (command === 'login') return commandLogin(config);
  if (command === 'probe') return commandProbe(config, flags);
  if (command === 'extract') return commandExtract(config, flags);
  if (command === 'solve') return commandSolve(config, flags);
  if (command === 'run') return commandRun(config, flags);
  if (command === 'grade') return commandGrade(config, flags);
  if (command === 'assign') return commandAssign(config, flags);
  if (command === 'dashboard') return commandDashboard(config, flags);
  throw new Error(`unknown command: ${command}`);
}

main().catch((error) => {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
});
