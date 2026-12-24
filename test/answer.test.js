import test from 'node:test';
import assert from 'node:assert/strict';
import { AnswerCache, buildAnswers, buildPrompt, validateAnswer } from '../src/answer.js';

test('buildAnswers uses the H5P answer key without calling the model', async () => {
  const question = {
    id: 'q1',
    type: 'drag-text',
    library: 'H5P.DragText 1.10',
    prompt: 'Match the words',
    answerKey: true,
    blanks: [{ answer: 'layer' }, { answer: 'element' }],
  };

  let calls = 0;
  const answers = await buildAnswers([question], {
    primaryModel: async () => {
      calls += 1;
    },
  });

  assert.equal(calls, 0);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].questionId, 'q1');
  assert.deepEqual(answers[0].values, ['layer', 'element']);
  assert.equal(answers[0].source, 'answer-key');
  assert.equal(answers[0].confidence, 1);
});

test('buildAnswers uses the correct options from the key', async () => {
  const question = {
    id: 'q2',
    type: 'multi-choice',
    answerKey: true,
    options: [
      { text: 'A', correct: false },
      { text: 'B', correct: true },
      { text: 'C', correct: true },
    ],
  };

  const [answer] = await buildAnswers([question]);

  assert.deepEqual(answer.values, ['B', 'C']);
  assert.equal(answer.source, 'answer-key');
});

test('buildAnswers uses ordered items from the key', async () => {
  const question = {
    id: 'q8',
    type: 'sort-paragraphs',
    answerKey: true,
    items: ['First', 'Second'],
  };

  const [answer] = await buildAnswers([question]);

  assert.deepEqual(answer.values, ['First', 'Second']);
  assert.equal(answer.source, 'answer-key');
});

test('buildAnswers calls the primary model for keyless questions and passes context', async () => {
  const question = {
    id: 'q3',
    type: 'short-answer',
    answerKey: false,
    prompt: 'Why cite sources?',
  };

  let seen = null;
  const [answer] = await buildAnswers([question], {
    context: 'Referencing gives credit to authors.',
    primaryModel: async (input) => {
      seen = input;
      return {
        values: ['To give credit to the original author'],
        rationale: 'The context says referencing gives credit.',
        confidence: 0.8,
      };
    },
  });

  assert.equal(seen.context, 'Referencing gives credit to authors.');
  assert.equal(seen.question.id, 'q3');
  assert.deepEqual(answer.values, ['To give credit to the original author']);
  assert.equal(answer.source, 'primary');
  assert.equal(answer.confidence, 0.4);
  assert.equal(answer.lowConfidence, true);
  assert.equal(answer.rationale, 'The context says referencing gives credit.');
});

test('buildAnswers reuses a cached answer for an identical question', async () => {
  const question = {
    id: 'q4',
    type: 'short-answer',
    answerKey: false,
    prompt: 'Why cite sources?',
  };

  let calls = 0;
  const primaryModel = async () => {
    calls += 1;
    return { values: ['To give credit'], rationale: 'Context', confidence: 0.7 };
  };
  const cache = new AnswerCache();

  await buildAnswers([question], { primaryModel, cache });
  const [second] = await buildAnswers([{ ...question, id: 'q4-copy' }], { primaryModel, cache });

  assert.equal(calls, 1);
  assert.equal(second.questionId, 'q4-copy');
  assert.equal(second.cached, true);
  assert.deepEqual(second.values, ['To give credit']);
});

test('buildAnswers does not cache an answer flagged as invalid', async () => {
  const question = {
    id: 'q9',
    type: 'short-answer',
    answerKey: false,
    prompt: 'Pick one option',
    options: [{ text: 'layer' }, { text: 'element' }],
  };

  let calls = 0;
  const primaryModel = async () => {
    calls += 1;
    return { values: ['atom'], rationale: 'wrong', confidence: 0.6 };
  };
  const cache = new AnswerCache();

  const [first] = await buildAnswers([question], { primaryModel, cache });
  const [second] = await buildAnswers([question], { primaryModel, cache });

  assert.equal(first.flagged, true);
  assert.equal(second.flagged, true);
  assert.equal(second.cached, undefined);
  assert.equal(calls, 2);
});

test('buildAnswers does not cache an objective answer that stays invalid after the re-ask', async () => {
  const question = {
    id: 'q10',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };

  let calls = 0;
  const primaryModel = async () => {
    calls += 1;
    return { values: ['atom'], rationale: 'wrong', confidence: 0.6 };
  };
  const cache = new AnswerCache();

  const [first] = await buildAnswers([question], { primaryModel, cache });
  const [second] = await buildAnswers([question], { primaryModel, cache });

  assert.equal(first.flagged, true);
  assert.equal(second.flagged, true);
  assert.equal(second.cached, undefined);
  assert.equal(calls, 4);
});

test('buildAnswers still caches a valid objective answer', async () => {
  const question = {
    id: 'q11',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };

  let calls = 0;
  const primaryModel = async () => {
    calls += 1;
    return { values: ['layer'], rationale: 'from word bank', confidence: 0.9 };
  };
  const cache = new AnswerCache();

  const [first] = await buildAnswers([question], { primaryModel, cache });
  const [second] = await buildAnswers([question], { primaryModel, cache });

  assert.equal(first.flagged, undefined);
  assert.equal(second.cached, true);
  assert.deepEqual(second.values, ['layer']);
  assert.equal(calls, 1);
});

test('buildPrompt includes context, question, options, and word bank', () => {
  const prompt = buildPrompt(
    {
      type: 'multi-choice',
      prompt: 'Why cite sources?',
      options: [{ text: 'To give credit' }, { text: 'To pad length' }],
      wordBank: ['To give credit', 'To pad length'],
    },
    'Referencing gives credit to authors.',
  );

  assert.match(prompt, /Referencing gives credit to authors\./);
  assert.match(prompt, /Why cite sources\?/);
  assert.match(prompt, /0\. To give credit/);
  assert.match(prompt, /1\. To pad length/);
  assert.match(prompt, /Word bank: To give credit, To pad length/);
  assert.match(prompt, /JSON/);
});

test('validateAnswer rejects a blank value outside the word bank', () => {
  const question = {
    type: 'drag-text',
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer', 'element'],
  };

  const result = validateAnswer(question, { values: ['atom'] });

  assert.equal(result.valid, false);
  assert.match(result.errors[0], /atom/);
});

test('buildAnswers re-asks once when the primary answer fails validation', async () => {
  const question = {
    id: 'q5',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }, { answer: 'element' }],
    wordBank: ['layer', 'element'],
  };

  let calls = 0;
  const primaryModel = async (input) => {
    calls += 1;
    if (calls === 1) {
      return { values: ['layer', 'atom'], rationale: 'first attempt', confidence: 0.5 };
    }
    assert.equal(input.attempt, 2);
    assert.ok(input.validationErrors.length > 0);
    return { values: ['layer', 'element'], rationale: 'fixed', confidence: 0.9 };
  };

  const [answer] = await buildAnswers([question], { primaryModel });

  assert.equal(calls, 2);
  assert.equal(answer.validation.status, 'repaired');
  assert.equal(answer.flagged, undefined);
  assert.deepEqual(answer.values, ['layer', 'element']);
});

test('buildAnswers flags an answer that still fails validation after the re-ask', async () => {
  const question = {
    id: 'q7',
    type: 'blanks',
    answerKey: false,
    blanks: [{ answer: 'layer' }],
    wordBank: ['layer'],
  };

  let calls = 0;
  const primaryModel = async () => {
    calls += 1;
    return { values: ['atom'], rationale: 'wrong', confidence: 0.6 };
  };

  const [answer] = await buildAnswers([question], { primaryModel });

  assert.equal(calls, 2);
  assert.equal(answer.flagged, true);
  assert.equal(answer.flag, 'invalid-answer');
  assert.equal(answer.validation.valid, false);
  assert.equal(answer.validation.status, 'invalid');
});
