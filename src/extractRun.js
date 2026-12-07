import fs from 'node:fs/promises';
import path from 'node:path';
import { captureH5PContents } from './capture.js';
import {
  collectText,
  extractQuestions,
  sectionSlug,
  selectSection,
  unsupportedLibraries,
} from './extract.js';
import { captureCourse } from './probe.js';

function buildContextMarkdown(section, contextParts) {
  const lines = [`# ${section.title}`, ''];
  for (const { activity, texts } of contextParts) {
    lines.push(`## ${activity.title}`, '');
    lines.push(texts.length === 0 ? '_No extractable text._' : texts.join('\n\n'), '');
  }
  return lines.join('\n');
}

export async function runExtract(page, config, flags = {}, preloadedWeeks = null) {
  const weeks = preloadedWeeks ?? (await captureCourse(page));
  const section = selectSection(weeks, flags.section);
  if (!section) {
    const available = weeks
      .map((week) => `${week.number ?? week.index}: ${week.title}`)
      .join('\n');
    throw new Error(`section not found: ${flags.section}\n${available}`);
  }

  const h5pActivities = section.activities.filter((activity) => activity.type === 'h5p');
  const activities = [];
  const questions = [];
  const contextParts = [];
  const unsupported = new Set();

  for (const activity of h5pActivities) {
    const { contents } = await captureH5PContents(page, activity.href, config.probeWaitMs);
    const meta = {
      activityId: activity.id ?? activity.href,
      activityTitle: activity.title,
      sectionTitle: section.title,
    };

    const activityQuestions = [];
    const texts = [];
    for (const entry of contents) {
      const parsed = extractQuestions(entry, meta);
      for (const library of unsupportedLibraries(entry)) unsupported.add(library);
      activityQuestions.push(...parsed);
      texts.push(...collectText(entry));
    }

    questions.push(...activityQuestions);
    activities.push({
      id: activity.id,
      title: activity.title,
      href: activity.href,
      libraries: [...new Set(contents.map((entry) => entry.library).filter(Boolean))],
      questions: activityQuestions.length,
    });
    contextParts.push({ activity, texts: [...new Set(texts)] });
  }

  const outDir = path.join(
    config.rootDir,
    'data',
    config.semester ?? 'unknown-semester',
    sectionSlug(section),
  );
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(
    path.join(outDir, 'questions.json'),
    JSON.stringify(
      {
        section: { number: section.number ?? section.index, title: section.title },
        generatedAt: new Date().toISOString(),
        activities,
        unsupported: [...unsupported],
        questions,
      },
      null,
      2,
    ),
  );
  await fs.writeFile(path.join(outDir, 'context.md'), buildContextMarkdown(section, contextParts));

  return { outDir, section, activities, questions, unsupported: [...unsupported] };
}

export async function runExtractAll(page, config, flags = {}) {
  const weeks = await captureCourse(page);
  const targets = weeks.filter((week) =>
    week.activities.some((activity) => activity.type === 'h5p'),
  );
  const summaries = [];

  for (const week of targets) {
    const selector = String(week.number ?? week.index);
    try {
      const result = await runExtract(page, config, { ...flags, section: selector }, weeks);
      summaries.push({
        section: week.title,
        number: week.number ?? week.index,
        ok: true,
        questions: result.questions.length,
        outDir: result.outDir,
      });
      console.log(`[extract] ${week.title}: ${result.questions.length} questions -> ${result.outDir}`);
    } catch (error) {
      summaries.push({
        section: week.title,
        number: week.number ?? week.index,
        ok: false,
        error: error.message,
      });
      console.log(`[extract] ${week.title}: failed ${error.message}`);
    }

    if (config.activityDelayMs > 0) {
      await page.waitForTimeout(config.activityDelayMs);
    }
  }

  return { sections: targets.length, summaries };
}
