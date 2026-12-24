import test from 'node:test';
import assert from 'node:assert/strict';
import { AnswerCache, buildAnswers } from '../src/answer.js';
import { buildReviewPrompt, reviewAnswers } from '../src/review.js';

test('buildReviewPrompt includes the question, constraints, and primary answer only', () => {
  const question = {
    type: 'blanks',
    prompt: 'Fill in the missing word.',
    text: 'A thin sheet is a ___.',
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer', 'element'],
  };

  const prompt = buildReviewPrompt(question, { values: ['layer'] });

  assert.match(prompt, /A thin sheet is a ___\./);
  assert.match(prompt, /Word bank: layer, element/);
  assert.match(prompt, /Primary answer: \["layer"\]/);
  assert.match(prompt, /JSON/);
});

test('reviewAnswers records agreement without re-answering', async () => {
  const question = {
    id: 'r1',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };
  const answer = {
    questionId: 'r1',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    confidence: 0.7,
  };

  let reviewerCalls = 0;
  let primaryCalls = 0;
  const reviewer = async () => {
    reviewerCalls += 1;
    return { values: ['layer'], rationale: 'same answer', confidence: 0.9 };
  };
  const primaryModel = async () => {
    primaryCalls += 1;
    return { values: ['unused'] };
  };

  const [result] = await reviewAnswers([question], [answer], { reviewer, primaryModel });

  assert.equal(reviewerCalls, 1);
  assert.equal(primaryCalls, 0);
  assert.equal(result.review.agrees, true);
  assert.equal(result.review.status, 'agreed');
  assert.equal(result.flagged, undefined);
});

test('reviewAnswers reconciles a divergent answer through the primary model', async () => {
  const question = {
    id: 'r2',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer', 'element'],
  };
  const answer = {
    questionId: 'r2',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    confidence: 0.6,
  };

  let reconcileInput = null;
  const reviewer = async () => ({
    values: ['element'],
    rationale: 'reviewer prefers element',
    confidence: 0.9,
  });
  const primaryModel = async (input) => {
    reconcileInput = input;
    return { values: ['element'], rationale: 'changed after review', confidence: 0.8 };
  };

  const [result] = await reviewAnswers([question], [answer], { reviewer, primaryModel });

  assert.equal(reconcileInput.attempt, 'reconcile');
  assert.deepEqual(reconcileInput.reviewerAnswer.values, ['element']);
  assert.deepEqual(result.values, ['element']);
  assert.equal(result.review.status, 'reconciled');
  assert.equal(result.flagged, undefined);
});

test('reviewAnswers flags a reconciled answer that still disagrees', async () => {
  const question = {
    id: 'r3',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer', 'element'],
  };
  const answer = {
    questionId: 'r3',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
  };

  const reviewer = async () => ({
    values: ['element'],
    rationale: 'reviewer prefers element',
    confidence: 0.9,
  });
  const primaryModel = async () => ({
    values: ['layer'],
    rationale: 'kept the original',
    confidence: 0.8,
  });

  const [result] = await reviewAnswers([question], [answer], { reviewer, primaryModel });

  assert.equal(result.review.status, 'divergent');
  assert.equal(result.flagged, true);
  assert.equal(result.flag, 'divergent-review');
  assert.deepEqual(result.values, ['layer']);
});

test('reviewAnswers falls back to the primary model when the reviewer fails', async () => {
  const question = {
    id: 'r4',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };
  const answer = {
    questionId: 'r4',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
  };

  const reviewer = async () => {
    throw new Error('429 quota exceeded');
  };
  let fallbackInput = null;
  const primaryModel = async (input) => {
    fallbackInput = input;
    return { values: ['layer'], rationale: 'fallback agrees', confidence: 0.7 };
  };

  const [result] = await reviewAnswers([question], [answer], { reviewer, primaryModel });

  assert.equal(fallbackInput.mode, 'review-fallback');
  assert.equal(result.review.independent, false);
  assert.match(result.review.note, /no independent opinion/);
  assert.equal(result.review.status, 'fallback-agreed');
  assert.equal(result.flagged, undefined);
});

test('reviewAnswers reuses a cached answer that already has a review', async () => {
  const question = {
    id: 'c1',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };
  const review = {
    agrees: true,
    independentValues: ['layer'],
    rationale: 'cached review',
    independent: true,
    status: 'agreed',
  };
  const answer = {
    questionId: 'c1',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    cached: true,
    review,
  };

  let reviewerCalls = 0;
  const [result] = await reviewAnswers([question], [answer], {
    reviewer: async () => {
      reviewerCalls += 1;
      return { values: ['layer'] };
    },
    primaryModel: async () => {
      throw new Error('primary should not be called');
    },
  });

  assert.equal(reviewerCalls, 0);
  assert.deepEqual(result.review, review);
});

test('reviewAnswers reviews a cached answer that has no prior review', async () => {
  const question = {
    id: 'c2',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };
  const answer = {
    questionId: 'c2',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    cached: true,
  };

  let reviewerCalls = 0;
  const [result] = await reviewAnswers([question], [answer], {
    reviewer: async () => {
      reviewerCalls += 1;
      return { values: ['layer'], rationale: 'same answer', confidence: 0.9 };
    },
    primaryModel: async () => {
      throw new Error('primary should not be called');
    },
  });

  assert.equal(reviewerCalls, 1);
  assert.equal(result.review.status, 'agreed');
  assert.equal(result.review.agrees, true);
});

test('reviewAnswers writes a freshly reviewed cached answer back so the next round reuses it', async () => {
  const question = {
    id: 'c3',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };
  const cache = new AnswerCache();
  cache.set(question, {
    questionId: 'c3',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    confidence: 0.7,
    rationale: 'old cached answer',
    validation: { valid: true, errors: [], status: 'valid' },
  });

  let reviewerCalls = 0;
  const reviewer = async () => {
    reviewerCalls += 1;
    return { values: ['layer'], rationale: 'same answer', confidence: 0.9 };
  };
  const primaryModel = async () => {
    throw new Error('primary should not be called');
  };

  const first = await buildAnswers([question], { primaryModel, cache });
  const firstReviewed = await reviewAnswers([question], first, { reviewer, primaryModel, cache });
  assert.equal(reviewerCalls, 1);
  assert.equal(firstReviewed[0].review.status, 'agreed');

  const second = await buildAnswers([question], { primaryModel, cache });
  const secondReviewed = await reviewAnswers([question], second, { reviewer, primaryModel, cache });

  assert.equal(reviewerCalls, 1);
  assert.equal(second[0].cached, true);
  assert.equal(secondReviewed[0].review.status, 'agreed');
  assert.equal(secondReviewed[0].review.agrees, true);
  assert.equal(cache.get(question).cached, undefined);
});

test('reviewAnswers writes reconciliation changes from a cached answer back to the cache', async () => {
  const question = {
    id: 'c4',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer', 'element'],
  };
  const cache = new AnswerCache();
  cache.set(question, {
    questionId: 'c4',
    type: 'blanks',
    source: 'primary',
    values: ['layer'],
    confidence: 0.6,
    rationale: 'old cached answer',
    validation: { valid: true, errors: [], status: 'valid' },
  });

  let reviewerCalls = 0;
  const reviewer = async () => {
    reviewerCalls += 1;
    return { values: ['element'], rationale: 'reviewer prefers element', confidence: 0.9 };
  };
  const primaryModel = async () => ({
    values: ['element'],
    rationale: 'changed after review',
    confidence: 0.8,
  });

  const first = await buildAnswers([question], { primaryModel, cache });
  await reviewAnswers([question], first, { reviewer, primaryModel, cache });
  assert.equal(reviewerCalls, 1);
  assert.deepEqual(cache.get(question).values, ['element']);
  assert.equal(cache.get(question).review.status, 'reconciled');

  const second = await buildAnswers([question], { primaryModel, cache });
  const secondReviewed = await reviewAnswers([question], second, { reviewer, primaryModel, cache });

  assert.equal(reviewerCalls, 1);
  assert.equal(second[0].cached, true);
  assert.deepEqual(second[0].values, ['element']);
  assert.equal(secondReviewed[0].review.status, 'reconciled');
});

test('reviewAnswers skips answer-key and short-answer questions', async () => {
  const questions = [
    { id: 'k1', type: 'blanks', answerKey: true, blanks: [{ answer: 'layer' }] },
    { id: 's1', type: 'short-answer', answerKey: false, prompt: 'Why?' },
  ];
  const answers = [
    { questionId: 'k1', source: 'answer-key', values: ['layer'] },
    { questionId: 's1', source: 'primary', values: ['Because'] },
  ];

  let calls = 0;
  const reviewer = async () => {
    calls += 1;
    return { values: [] };
  };

  const results = await reviewAnswers(questions, answers, {
    reviewer,
    primaryModel: async () => ({}),
  });

  assert.equal(calls, 0);
  assert.equal(results.length, 2);
});
