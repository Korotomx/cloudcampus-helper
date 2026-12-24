import fs from 'node:fs/promises';
import path from 'node:path';
import { AnswerCache, buildAnswers } from './answer.js';
import { createDeepSeekPrimary, loadEnvFile } from './deepseek.js';
import { createGeminiPrimary, createGeminiReviewer, loadGeminiKey } from './gemini.js';
import { reviewAnswers } from './review.js';
import { emitActivity } from './activityLog.js';

export async function findSectionDir(config, section) {
  const dataDir = path.join(config.rootDir, 'data', config.semester ?? 'unknown-semester');
  const entries = await fs.readdir(dataDir, { withFileTypes: true }).catch(() => []);
  const prefix = `${String(section).padStart(2, '0')}-`;
  const match = entries.find((entry) => entry.isDirectory() && entry.name.startsWith(prefix));
  if (!match) throw new Error(`no extracted data for section ${section} under ${dataDir}`);
  return path.join(dataDir, match.name);
}

export async function listSectionDirs(config) {
  const dataDir = path.join(config.rootDir, 'data', config.semester ?? 'unknown-semester');
  const entries = await fs.readdir(dataDir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dataDir, entry.name))
    .sort();
}

export async function runSolveAll(config, flags = {}) {
  const dirs = await listSectionDirs(config);
  const summaries = [];

  for (const dir of dirs) {
    try {
      const result = await runSolve(config, { ...flags, dir });
      summaries.push({ dir, ok: true, answers: result.answers.length });
      console.log(`[solve] ${path.basename(dir)}: ${result.answers.length} answers`);
    } catch (error) {
      summaries.push({ dir, ok: false, error: error.message });
      console.log(`[solve] ${path.basename(dir)}: failed ${error.message}`);
    }
  }

  return { sections: dirs.length, summaries };
}

export async function runSolve(config, flags = {}) {
  const dir = flags.dir
    ? path.resolve(flags.dir)
    : await findSectionDir(config, flags.section ?? '');

  const payload = JSON.parse(await fs.readFile(path.join(dir, 'questions.json'), 'utf8'));
  const context = await fs.readFile(path.join(dir, 'context.md'), 'utf8').catch(() => '');
  const sectionTitle = payload.section?.title ?? path.basename(dir);
  emitActivity({
    type: 'solve.start',
    source: 'solve',
    message: `开始解题：${sectionTitle}`,
    data: { dir, questions: payload.questions?.length ?? 0 },
  });

  const cachePath = path.join(config.rootDir, 'data', 'answer-cache.json');
  const cacheEntries = JSON.parse(await fs.readFile(cachePath, 'utf8').catch(() => '{}'));
  const cache = new AnswerCache(cacheEntries);

  const env = loadEnvFile(path.join(config.rootDir, '.env'));
  const deepseekKey = process.env.DEEPSEEK_API_KEY ?? env.DEEPSEEK_API_KEY;
  const geminiKey = loadGeminiKey({ envFile: env });
  const deepseekPrimary = createDeepSeekPrimary({ apiKey: deepseekKey });
  const geminiPrimary = createGeminiPrimary({
    apiKey: geminiKey,
    model: config.geminiModel,
  });

  const primaryModel = async (input) => {
    if (deepseekKey) {
      try {
        return await deepseekPrimary(input);
      } catch (error) {
        console.log(`[solve] DeepSeek failed, using Gemini: ${error.message}`);
      }
    }
    return geminiPrimary(input);
  };

  const answers = await buildAnswers(payload.questions, { context, primaryModel, cache });
  emitActivity({
    type: 'solve.answers',
    source: 'solve',
    message: `答案生成完毕：${answers.length} 题`,
    data: { section: sectionTitle, answers: answers.length },
  });

  const reviewer = createGeminiReviewer({
    apiKey: loadGeminiKey({ envFile: env }),
    model: config.geminiModel,
  });
  emitActivity({
    type: 'review.start',
    source: 'solve',
    message: `开始独立审查：${sectionTitle}`,
    data: { section: sectionTitle },
  });
  const reviewed = await reviewAnswers(payload.questions, answers, {
    reviewer,
    primaryModel,
    context,
    cache,
  });
  emitActivity({
    type: 'review.done',
    source: 'solve',
    message: `审查完成：${sectionTitle}`,
    data: { section: sectionTitle, answers: reviewed.length },
  });

  const output = {
    section: payload.section,
    generatedAt: new Date().toISOString(),
    answers: reviewed,
  };

  await fs.writeFile(path.join(dir, 'answers.json'), JSON.stringify(output, null, 2));
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify(cache.toJSON(), null, 2));
  emitActivity({
    type: 'solve.done',
    source: 'solve',
    message: `已写入 answers.json：${sectionTitle}`,
    data: { dir, answers: reviewed.length },
  });

  return { dir, answers: reviewed };
}
