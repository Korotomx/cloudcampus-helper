import fs from 'node:fs/promises';
import path from 'node:path';
import { isLoginUrl } from './browser.js';
import { matchOptionIndices, matchQuestionByPrompt, normalizePrompt } from './choice.js';
import { SessionExpiredError } from './errors.js';
import { detectCompletion } from './fillPlan.js';
import { findWordInGrid } from './grid.js';

async function hideDrawers(page) {
  await page
    .addStyleTag({
      content: '#courseindex, .drawer-left, .drawer-right, .drawer { display: none !important; }',
    })
    .catch(() => {});
}

async function findH5PFrame(page, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (await frame.locator('.h5p-content').count().catch(() => 0)) return frame;
    }
    await page.waitForTimeout(500);
  }
  return null;
}

async function dismissResetDialog(frame) {
  const dialog = frame.locator('.h5p-content-user-data-reset-dialog.h5p-open');
  if (!(await dialog.count().catch(() => 0))) return { shown: false };

  const buttons = await dialog.locator('button').allTextContents();
  const preferred = dialog.locator('button', { hasText: /resume|continue|ok/i }).first();
  if (await preferred.count().catch(() => 0)) await preferred.click();
  else await dialog.locator('button').first().click();
  await frame.page().waitForTimeout(500);
  return { shown: true, buttons };
}

function matchesText(current, value) {
  const left = normalizePrompt(String(current ?? '').replace(/\.\.\.$/, ''));
  const right = normalizePrompt(String(value ?? ''));
  if (!left || !right) return false;
  return (
    left === right ||
    right.startsWith(left) ||
    left.startsWith(right) ||
    right.startsWith(left.slice(0, 20))
  );
}

async function resetIfNeeded(frame, page) {
  const retry = frame
    .locator('.h5p-question-try-again:visible, .h5p-question-retry:visible')
    .first();
  if ((await retry.count().catch(() => 0)) === 0) return;

  const reset = await frame
    .evaluate(() => {
      const instance = window.H5P?.instances?.[0];
      if (instance?.resetTask) {
        instance.resetTask();
        return true;
      }
      return false;
    })
    .catch(() => false);

  if (!reset) await retry.click();
  await page.waitForTimeout(800);
}

async function fillBlanks(frame, questions, page) {
  await resetIfNeeded(frame, page);
  const values = questions.flatMap(({ answer }) => answer.values ?? []);
  const inputs = frame.locator('.h5p-text-input');
  const available = await inputs.count();
  const count = Math.min(available, values.length);
  for (let index = 0; index < count; index += 1) {
    await inputs.nth(index).fill(values[index]);
  }
  const domValues = await inputs.evaluateAll((elements) => elements.map((element) => element.value));
  return { type: 'blanks', filled: count, expected: values.length, domValues };
}

async function fillDragText(frame, questions, page) {
  await resetIfNeeded(frame, page);
  const values = questions.flatMap(({ answer }) => answer.values ?? []);
  const draggables = frame.locator(
    '.h5p-drag-draggables-container .ui-draggable, .h5p-drag-draggable-wide-screen',
  );
  const dropzones = frame.locator('.h5p-drag-dropzone-container .ui-droppable');
  const draggableCount = await draggables.count();
  const dropzoneCount = await dropzones.count();
  let filled = 0;

  for (let index = 0; index < Math.min(values.length, dropzoneCount); index += 1) {
    const value = values[index];
    const current = (await dropzones.nth(index).textContent().catch(() => ''))?.trim() ?? '';
    if (matchesText(current, value)) {
      filled += 1;
      continue;
    }

    let sourceIndex = -1;
    for (let candidate = 0; candidate < draggableCount; candidate += 1) {
      const text = await draggables
        .nth(candidate)
        .evaluate((element) =>
          (element.querySelector('span')?.textContent ?? element.textContent ?? '').trim(),
        );
      if (matchesText(text, value)) {
        sourceIndex = candidate;
        break;
      }
    }
    if (sourceIndex === -1) continue;

    await draggables.nth(sourceIndex).dragTo(dropzones.nth(index));
    await page.waitForTimeout(350);
    filled += 1;
  }

  const placements = await dropzones.evaluateAll((elements) =>
    elements.map((element) => element.textContent?.trim() ?? ''),
  );
  return { type: 'drag-text', filled, expected: values.length, placements };
}

async function fillSingleChoiceSets(frame, page, { resetToStart = false } = {}) {
  const sets = frame.locator('.h5p-single-choice-set');
  const count = await sets.count();
  let completed = 0;
  const results = [];

  for (let setIndex = 0; setIndex < count; setIndex += 1) {
    const set = sets.nth(setIndex);
    if (!(await set.isVisible().catch(() => false))) continue;

    let current = set.locator('.h5p-sc-current-slide');
    if ((await current.count().catch(() => 0)) === 0) continue;
    const alreadyDone = await current
      .evaluate((element) => element.classList.contains('h5p-sc-set-results'))
      .catch(() => false);

    if (alreadyDone) {
      if (!resetToStart) {
        completed += 1;
        results.push({ setIndex, alreadyDone: true, text: (await current.innerText()).slice(-300) });
        continue;
      }
      const retry = set.locator('.h5p-question-try-again').first();
      if ((await retry.count().catch(() => 0)) > 0) {
        await retry.click();
        await page.waitForTimeout(800);
      }
    }

    for (let step = 0; step < 60; step += 1) {
      current = set.locator('.h5p-sc-current-slide');
      if ((await current.count().catch(() => 0)) === 0) break;
      const resultsSlide = await current
        .evaluate((element) => element.classList.contains('h5p-sc-set-results'))
        .catch(() => false);
      if (resultsSlide) {
        completed += 1;
        results.push({ setIndex, alreadyDone: false, text: (await current.innerText()).slice(-300) });
        break;
      }

      const correct = current.locator('.h5p-sc-alternative.h5p-sc-is-correct').first();
      if ((await correct.count().catch(() => 0)) === 0) break;

      const beforeKey = await current
        .evaluate((element) => {
          const question = element.querySelector('.h5p-sc-question');
          return question?.id || element.className;
        })
        .catch(() => '');

      await correct.click();

      let advanced = false;
      for (let wait = 0; wait < 12; wait += 1) {
        await page.waitForTimeout(300);
        const afterKey = await set
          .locator('.h5p-sc-current-slide')
          .evaluate((element) => {
            const question = element.querySelector('.h5p-sc-question');
            return question?.id || element.className;
          })
          .catch(() => '');
        if (afterKey && afterKey !== beforeKey) {
          advanced = true;
          break;
        }
      }
      if (!advanced) break;
    }
  }

  return { type: 'single-choice-set', sets: count, completed, results };
}

async function fillInteractiveBook(frame, page, { submit }) {
  const readButton = frame
    .locator('.h5p-interactive-book-cover-readbutton button, .h5p-interactive-book-cover-readbutton')
    .first();
  if (
    (await readButton.count().catch(() => 0)) > 0 &&
    (await readButton.isVisible().catch(() => false))
  ) {
    await readButton.click();
    await page.waitForTimeout(800);
  }

  const chapterTitles = await frame
    .locator('.h5p-interactive-book-navigation-chapter-button')
    .allTextContents();
  const chapters = [
    ...new Set(
      chapterTitles
        .map((title) => title.trim())
        .filter((title) => title && !/summary/i.test(title)),
    ),
  ];

  let completedSets = 0;
  const setResults = [];
  for (const title of chapters) {
    const chapter = frame
      .locator('.h5p-interactive-book-navigation-chapter-button', { hasText: title })
      .first();
    if ((await chapter.count().catch(() => 0)) === 0) continue;

    await chapter.click();
    await page.waitForTimeout(800);
    const chapterFill = await fillSingleChoiceSets(frame, page);
    completedSets += chapterFill.completed;
    setResults.push(...chapterFill.results);

    const sections = frame.locator('.section-button');
    const sectionCount = await sections.count();
    for (let index = 0; index < sectionCount; index += 1) {
      const section = sections.nth(index);
      if (!(await section.isVisible().catch(() => false))) continue;
      await section.click();
      await page.waitForTimeout(700);
      const sectionFill = await fillSingleChoiceSets(frame, page);
      completedSets += sectionFill.completed;
      setResults.push(...sectionFill.results);
    }
  }

  const summary = frame
    .locator('.h5p-interactive-book-summary-menu-button, .h5p-interactive-book-navigation-chapter-button', {
      hasText: 'Summary',
    })
    .first();
  let summaryText = '';
  if ((await summary.count().catch(() => 0)) > 0) {
    await summary.click();
    await page.waitForTimeout(1000);
    summaryText = await frame
      .evaluate(() => document.querySelector('.h5p-interactive-book')?.innerText.slice(0, 1500) ?? '')
      .catch(() => '');
  }

  if (submit) {
    const submitButton = frame.locator('.h5p-interactive-book-summary-submit').first();
    if ((await submitButton.count().catch(() => 0)) > 0) {
      await submitButton.click();
      await page.waitForTimeout(1500);
    }
  }

  return {
    type: 'interactive-book',
    chapters: chapters.length,
    completedSets,
    results: setResults,
    summaryText,
    submitted: submit,
  };
}

async function fillChoiceContainer(container, page, matched) {
  const retry = container
    .locator('.h5p-question-try-again:visible, .h5p-question-retry:visible')
    .first();
  if ((await retry.count().catch(() => 0)) > 0 && (await retry.isVisible().catch(() => false))) {
    await retry.click();
    await page.waitForTimeout(700);
  }

  const type = await container.evaluate((element) => {
    if (element.classList.contains('h5p-multichoice')) return 'multi-choice';
    if (element.classList.contains('h5p-true-false')) return 'true-false';
    if (element.classList.contains('h5p-drag-text')) return 'drag-text';
    if (element.classList.contains('h5p-blanks')) return 'blanks';
    if (element.classList.contains('h5p-essay')) return 'essay';
    return 'unsupported';
  });

  if (type === 'multi-choice') {
    const options = await container.locator('.h5p-answer .h5p-alternative-inner').allInnerTexts();
    const indices = matchOptionIndices(matched?.answer.values ?? [], options);
    for (const index of indices) {
      await container.locator('.h5p-answer').nth(index).click();
      await page.waitForTimeout(250);
    }
    return { type, filled: indices.length > 0 };
  }

  if (type === 'true-false') {
    const buttons = container.locator('.h5p-true-false-answer');
    const texts = await buttons.allInnerTexts();
    const indices = matchOptionIndices(matched?.answer.values ?? [], texts);
    for (const index of indices) {
      await buttons.nth(index).click();
      await page.waitForTimeout(250);
    }
    return { type, filled: indices.length > 0 };
  }

  if (type === 'drag-text') {
    const values = matched?.answer.values ?? [];
    const draggables = container.locator(
      '.h5p-drag-draggables-container .ui-draggable, .h5p-drag-draggable-wide-screen',
    );
    const dropzones = container.locator('.h5p-drag-dropzone-container .ui-droppable');
    let filled = 0;
    for (let index = 0; index < Math.min(values.length, await dropzones.count()); index += 1) {
      const value = values[index];
      const current = (await dropzones.nth(index).textContent().catch(() => ''))?.trim() ?? '';
      if (matchesText(current, value)) {
        filled += 1;
        continue;
      }

      let sourceIndex = -1;
      for (let candidate = 0; candidate < (await draggables.count()); candidate += 1) {
        const text = await draggables
          .nth(candidate)
          .evaluate((element) =>
          (element.querySelector('span')?.textContent ?? element.textContent ?? '').trim(),
        );
        if (matchesText(text, value)) {
          sourceIndex = candidate;
          break;
        }
      }
      if (sourceIndex === -1) continue;
      await draggables.nth(sourceIndex).dragTo(dropzones.nth(index));
      await page.waitForTimeout(300);
      filled += 1;
    }
    return { type, filled };
  }

  if (type === 'blanks') {
    const values = matched?.answer.values ?? [];
    const inputs = container.locator('.h5p-text-input');
    const count = Math.min(values.length, await inputs.count());
    for (let index = 0; index < count; index += 1) {
      await inputs.nth(index).fill(values[index]);
    }
    return { type, filled: count };
  }

  if (type === 'essay') {
    const textarea = container.locator('textarea').first();
    if ((await textarea.count().catch(() => 0)) === 0) return { type, filled: false };
    if (await textarea.isDisabled().catch(() => false)) {
      return { type, filled: true, alreadyAnswered: true };
    }
    const text = (matched?.answer.values ?? []).join('\n');
    await textarea.fill(text);
    return { type, filled: Boolean(text) };
  }

  return { type: 'unsupported', filled: false };
}

async function rewindQuestionSet(frame, page) {
  for (let step = 0; step < 80; step += 1) {
    const previous = frame.locator('.h5p-question-prev:visible').first();
    if ((await previous.count().catch(() => 0)) === 0) break;

    const before = await frame
      .locator('.question-container:visible .h5p-question-introduction')
      .innerText()
      .catch(() => '');
    await previous.click();
    await page.waitForTimeout(400);
    const after = await frame
      .locator('.question-container:visible .h5p-question-introduction')
      .innerText()
      .catch(() => '');
    if (after === before) break;
  }
}

async function fillQuestionSet(frame, page, questions, { submit }) {
  const answeredMap = new Map();
  const used = new Set();
  let finalText = '';
  const rawQuestions = questions.map((entry) => entry.question);

  await rewindQuestionSet(frame, page);

  let lastPrompt = '';
  let repeats = 0;

  for (let step = 0; step < 80; step += 1) {
    const unanswered = frame.locator('.progress-dot.unanswered').first();
    if ((await unanswered.count().catch(() => 0)) > 0) {
      await unanswered.click({ force: true }).catch(() => {});
      await page.waitForTimeout(600);
    }

    const container = frame.locator('.question-container:visible').first();
    if ((await container.count().catch(() => 0)) === 0) break;

    const prompt = await container
      .locator('.h5p-question-introduction')
      .innerText()
      .catch(() => '');

    if (prompt === lastPrompt) {
      repeats += 1;
      if (repeats > 2) break;
    } else {
      repeats = 0;
      lastPrompt = prompt;
    }

    let matched = matchQuestionByPrompt(rawQuestions, prompt);
    if (!matched || used.has(matched.id)) {
      matched = rawQuestions.find((question) => !used.has(question.id)) ?? null;
    }
    if (matched) used.add(matched.id);
    const pair = matched ? questions.find((entry) => entry.question.id === matched.id) : null;

    const fill = await fillChoiceContainer(container, page, pair);
    const key = matched?.id ?? prompt;
    answeredMap.set(key, {
      questionId: matched?.id ?? null,
      prompt: prompt.slice(0, 120),
      type: fill.type,
      filled: fill.filled,
    });

    await page.waitForTimeout(600);

    const check = container.locator('.h5p-question-check-answer');
    if (
      (await check.count().catch(() => 0)) > 0 &&
      (await check.isVisible().catch(() => false))
    ) {
      await check.click();
      await page.waitForTimeout(800);
    }

    let finish = null;
    let next = null;
    for (let wait = 0; wait < 15; wait += 1) {
      finish = frame.locator('.h5p-question-finish:visible').first();
      if ((await finish.count().catch(() => 0)) > 0) break;
      next = frame.locator('.h5p-question-next:visible').first();
      if ((await next.count().catch(() => 0)) > 0) break;
      await page.waitForTimeout(300);
    }

    if (finish && (await finish.count().catch(() => 0)) > 0) {
      if (submit) {
        await finish.click();
        await page.waitForTimeout(1000);

        const confirm = frame
          .locator(
            '.h5p-confirmation-dialog button, .h5p-popup-dialog .h5p-dialog-ok-button, .h5p-popup-dialog button',
          )
          .filter({ hasText: /ok|submit|finish|continue/i })
          .first();
        if (
          (await confirm.count().catch(() => 0)) > 0 &&
          (await confirm.isVisible().catch(() => false))
        ) {
          await confirm.click();
        }

        await page.waitForTimeout(2000);
        finalText = await frame
          .evaluate(() => document.querySelector('.h5p-content')?.innerText.slice(-2000) ?? '')
          .catch(() => '');
      }
      break;
    }

    if (!next || (await next.count().catch(() => 0)) === 0) break;
    await next.click();
    await page.waitForTimeout(1000);
  }

  return {
    type: 'question-set',
    answered: [...answeredMap.values()],
    finalText,
    clickedFinish: submit,
  };
}

async function fillStandaloneChoice(frame, page, questions, { submit }) {
  const answered = [];
  const containers = frame.locator('.h5p-question');
  const count = await containers.count();
  const rawQuestions = questions.map((entry) => entry.question);
  for (let index = 0; index < count; index += 1) {
    const container = containers.nth(index);
    if (!(await container.isVisible().catch(() => false))) continue;
    const prompt = await container
      .locator('.h5p-question-introduction')
      .innerText()
      .catch(() => '');
    const matched = matchQuestionByPrompt(rawQuestions, prompt);
    const pair = matched ? questions.find((entry) => entry.question.id === matched.id) : null;
    const fill = await fillChoiceContainer(container, page, pair);
    answered.push({ questionId: matched?.id ?? null, prompt: prompt.slice(0, 120), ...fill });

    const check = container.locator('.h5p-question-check-answer');
    if (
      submit &&
      (await check.count().catch(() => 0)) > 0 &&
      (await check.isVisible().catch(() => false))
    ) {
      await check.click();
      await page.waitForTimeout(1000);
    }
  }
  return { type: 'choice', answered, clickedCheck: submit };
}

async function fillSortParagraphs(frame, page, questions, { submit }) {
  const pair = questions.find((entry) => entry.question.type === 'sort-paragraphs');
  const target = pair?.answer.values ?? [];
  const paragraphs = frame.locator('.h5p-sort-paragraphs-paragraph');

  const readOrder = () =>
    paragraphs.evaluateAll((elements) =>
      elements.map(
        (element) =>
          element.querySelector('.h5p-sort-paragraphs-paragraph-container')?.innerText.trim() ?? '',
      ),
    );

  let order = await readOrder();
  for (let targetIndex = 0; targetIndex < target.length; targetIndex += 1) {
    for (let guard = 0; guard < target.length * 3; guard += 1) {
      order = await readOrder();
      const currentIndex = order.findIndex(
        (text) => normalizePrompt(text) === normalizePrompt(target[targetIndex]),
      );
      if (currentIndex === -1 || currentIndex === targetIndex) break;

      const buttonClass =
        currentIndex > targetIndex
          ? '.h5p-sort-paragraphs-paragraph-button-up'
          : '.h5p-sort-paragraphs-paragraph-button-down';
      const button = paragraphs.nth(currentIndex).locator(buttonClass);
      if ((await button.count().catch(() => 0)) === 0) break;
      const buttonClassNames = await button.getAttribute('class').catch(() => '');
      if (buttonClassNames?.includes('h5p-sort-paragraphs-disabled')) break;

      const before = order.join('|');
      await button.click({ force: true }).catch(async () => {
        await button.click();
      });
      for (let wait = 0; wait < 10; wait += 1) {
        await page.waitForTimeout(200);
        const next = await readOrder();
        if (next.join('|') !== before) {
          order = next;
          break;
        }
      }
    }
  }

  order = await readOrder();
  let score = '';
  if (submit) {
    const check = frame.locator('.h5p-question-check-answer').first();
    if ((await check.count().catch(() => 0)) > 0) {
      await check.click();
      await page.waitForTimeout(1000);
      score = await frame
        .evaluate(() => document.querySelector('.h5p-content')?.innerText.slice(-800) ?? '')
        .catch(() => '');
    }
  }

  return {
    type: 'sort-paragraphs',
    filled: target.length,
    ordered: target.length,
    order,
    score,
    submitted: submit,
  };
}

async function fillFlashcards(frame, page, questions, { submit }) {
  const rawQuestions = questions.map((entry) => entry.question);
  const answered = [];

  for (let step = 0; step < 60; step += 1) {
    const card = frame.locator('.h5p-card.h5p-current').first();
    if ((await card.count().catch(() => 0)) === 0) break;

    const clue = await card.locator('.h5p-imagetext').innerText().catch(() => '');
    const matched = matchQuestionByPrompt(rawQuestions, clue);
    const pair = matched ? questions.find((entry) => entry.question.id === matched.id) : null;
    const value = pair?.answer.values?.[0] ?? '';

    const input = card.locator('input.h5p-textinput').first();
    await input.fill(value);

    const check = card.locator('.h5p-check-button').first();
    if ((await check.count().catch(() => 0)) > 0) {
      await check.click();
      await page.waitForTimeout(500);
    }

    answered.push({ questionId: matched?.id ?? null, prompt: clue.slice(0, 120), filled: Boolean(value) });

    const next = frame.locator('.h5p-next:visible').first();
    if ((await next.count().catch(() => 0)) === 0) break;
    await next.click();
    await page.waitForTimeout(700);
  }

  let finalText = '';
  if (submit) {
    const showResults = frame.locator('button', { hasText: /show results|results/i }).first();
    if (
      (await showResults.count().catch(() => 0)) > 0 &&
      (await showResults.isVisible().catch(() => false))
    ) {
      await showResults.click();
      await page.waitForTimeout(1000);
    }
    finalText = await frame
      .evaluate(() => document.querySelector('.h5p-flashcards')?.innerText.slice(-1200) ?? '')
      .catch(() => '');
  }

  return { type: 'flashcards', answered, finalText, submitted: submit };
}

async function fillFindTheWords(frame, page, questions, { submit }) {
  const data = await frame
    .evaluate(() => {
      const instance = window.H5P?.instances?.[0];
      if (!instance?.grid?.wordGrid) return null;
      return {
        grid: instance.grid.wordGrid,
        words: String(instance.options?.wordList ?? '')
          .split(',')
          .map((word) => word.trim())
          .filter(Boolean),
        elementSize: instance.elementSize,
        alreadyFound: instance.vocabulary?.wordsFound ?? [],
      };
    })
    .catch(() => null);

  if (!data) return { type: 'find-the-words', filled: 0, error: 'no grid instance' };

  const canvas = frame.locator('#grid-canvas');
  await canvas.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(500);
  const box = await canvas.boundingBox();
  if (!box) return { type: 'find-the-words', filled: 0, error: 'no grid canvas' };

  const found = [];
  const missed = [];
  for (const word of data.words) {
    if (data.alreadyFound.includes(word)) {
      found.push({ word, alreadyFound: true });
      continue;
    }

    const position = findWordInGrid(data.grid, word);
    if (!position) {
      missed.push(word);
      continue;
    }

    const startX = box.x + (position.start[1] + 0.5) * data.elementSize;
    const startY = box.y + (position.start[0] + 0.5) * data.elementSize;
    const endX = box.x + (position.end[1] + 0.5) * data.elementSize;
    const endY = box.y + (position.end[0] + 0.5) * data.elementSize;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    found.push({ word });
  }

  const numFound = await frame
    .evaluate(() => window.H5P?.instances?.[0]?.numFound ?? 0)
    .catch(() => 0);

  let score = '';
  if (submit) {
    const check = frame.locator('button', { hasText: /check/i }).first();
    if ((await check.count().catch(() => 0)) > 0) {
      await check.click();
      await page.waitForTimeout(1200);
      score = await frame
        .evaluate(() => document.querySelector('.h5p-find-the-words')?.innerText.slice(-800) ?? '')
        .catch(() => '');
    }
  }

  const words = await frame
    .evaluate(() =>
      [...document.querySelectorAll('.vocabulary-container .word')].map((element) => ({
        text: element.textContent.trim(),
        cls: element.className,
        aria: element.getAttribute('aria-label'),
      })),
    )
    .catch(() => []);

  return {
    type: 'find-the-words',
    filled: found.length,
    found,
    missed,
    numFound,
    words,
    score,
    submitted: submit,
  };
}

async function clickCheck(frame, page) {
  const check = frame.locator('.h5p-question-check-answer').first();
  if ((await check.count().catch(() => 0)) === 0) return { clicked: false, text: '' };

  await check.click();
  await page.waitForTimeout(1500);
  const text = await frame
    .evaluate(() => {
      const candidates = [
        document.querySelector('.h5p-question-feedback')?.innerText,
        document.querySelector('.h5p-question-scorebar')?.innerText,
        document.querySelector('.h5p-question')?.innerText,
      ].filter(Boolean);
      return candidates.join('\n');
    })
    .catch(() => '');
  return { clicked: true, text };
}

export async function readCourseCompletion(page, config, activityId) {
  await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page
    .waitForSelector('#course-index .courseindex-section', { timeout: 15000 })
    .catch(() => {});

  const read = () =>
    page.evaluate((id) => {
      const item = document.querySelector(`#course-index-cm-${id}`);
      if (!item) return { found: false, value: null, complete: null, tracked: false };

      const info = item.querySelector('.completioninfo');
      const value = info?.getAttribute('data-value') ?? null;
      return {
        found: true,
        value,
        complete: value === '1' ? true : value === '0' ? false : null,
        tracked: value !== null && value !== 'NaN',
      };
    }, activityId);

  let result = await read();
  for (let attempt = 0; attempt < 8 && !result.tracked; attempt += 1) {
    await page.waitForTimeout(500);
    result = await read();
  }
  return result;
}

export async function readCourseCompletions(page, config, activityIds) {
  await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page
    .waitForSelector('#course-index .courseindex-section', { timeout: 15000 })
    .catch(() => {});

  const readAll = () =>
    page.evaluate((ids) => {
      const result = {};
      for (const id of ids) {
        const item = document.querySelector(`#course-index-cm-${id}`);
        const info = item?.querySelector('.completioninfo');
        const value = info?.getAttribute('data-value') ?? null;
        result[id] = {
          found: Boolean(item),
          value,
          complete: value === '1' ? true : value === '0' ? false : null,
          tracked: value !== null && value !== 'NaN',
        };
      }
      return result;
    }, activityIds);

  let result = await readAll();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const pending = Object.values(result).some(
      (entry) => entry.found && entry.value !== '0' && entry.value !== '1',
    );
    if (!pending) break;
    await page.waitForTimeout(500);
    result = await readAll();
  }
  return result;
}

export async function runActivity(
  page,
  config,
  activity,
  questions,
  { submit = false, screenshotDir = null } = {},
) {
  await page.goto(activity.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForTimeout(config.probeWaitMs ?? 8000);

  const frame = await findH5PFrame(page);
  if (!frame) throw new Error(`no H5P frame for activity ${activity.id}`);

  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await hideDrawers(page);
    await page.screenshot({ path: path.join(screenshotDir, 'before.png'), fullPage: true });
  }

  const resetDialog = await dismissResetDialog(frame);

  let fill;
  if ((await frame.locator('.h5p-interactive-book').count().catch(() => 0)) > 0) {
    fill = await fillInteractiveBook(frame, page, { submit });
  } else if ((await frame.locator('.questionset').count().catch(() => 0)) > 0) {
    fill = await fillQuestionSet(frame, page, questions, { submit });
  } else if ((await frame.locator('.h5p-drag-text').count().catch(() => 0)) > 0) {
    fill = await fillDragText(frame, questions, page);
  } else if ((await frame.locator('.h5p-blanks').count().catch(() => 0)) > 0) {
    fill = await fillBlanks(frame, questions, page);
  } else if ((await frame.locator('.h5p-sort-paragraphs').count().catch(() => 0)) > 0) {
    fill = await fillSortParagraphs(frame, page, questions, { submit });
  } else if ((await frame.locator('.h5p-flashcards').count().catch(() => 0)) > 0) {
    fill = await fillFlashcards(frame, page, questions, { submit });
  } else if ((await frame.locator('.h5p-find-the-words').count().catch(() => 0)) > 0) {
    fill = await fillFindTheWords(frame, page, questions, { submit });
  } else if (
    (await frame.locator('.h5p-multichoice, .h5p-true-false, .h5p-essay').count().catch(() => 0)) > 0
  ) {
    fill = await fillStandaloneChoice(frame, page, questions, { submit });
  } else if ((await frame.locator('.h5p-single-choice-set').count().catch(() => 0)) > 0) {
    fill = await fillSingleChoiceSets(frame, page, { resetToStart: submit });
  } else {
    fill = { type: 'unsupported', filled: 0 };
  }

  const check =
    submit && ['drag-text', 'blanks', 'single-choice-set'].includes(fill.type)
      ? await clickCheck(frame, page)
      : { clicked: false, text: '' };

  if (screenshotDir) {
    await hideDrawers(page);
    await page.screenshot({ path: path.join(screenshotDir, 'after.png'), fullPage: true });
  }

  const completionText = await page
    .evaluate(() => {
      const element = document.querySelector(
        '[data-region="completion-info"], .autocompletion, .completion-info',
      );
      return element?.innerText ?? '';
    })
    .catch(() => '');

  return {
    activityId: activity.id,
    activityTitle: activity.title,
    mode: submit ? 'submit' : 'dry-run',
    fill,
    check,
    resetDialog,
    completion: detectCompletion(completionText),
    completionText: completionText.trim(),
    screenshots: screenshotDir
      ? {
          before: path.join(screenshotDir, 'before.png'),
          after: path.join(screenshotDir, 'after.png'),
        }
      : null,
  };
}
