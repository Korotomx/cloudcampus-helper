import test from 'node:test';
import assert from 'node:assert/strict';
import { matchOptionIndices, matchQuestionByPrompt } from '../src/choice.js';

test('matchQuestionByPrompt matches by prompt text and skips used questions', () => {
  const questions = [
    { id: 'q1', prompt: 'Why do writers cite sources?' },
    { id: 'q2', prompt: 'What is a topic sentence?' },
  ];

  const used = new Set();
  const first = matchQuestionByPrompt(questions, '  Why do writers cite sources?  ', used);
  assert.equal(first.id, 'q1');

  used.add('q1');
  const second = matchQuestionByPrompt(questions, 'Why do writers cite sources?', used);
  assert.equal(second, null);

  const third = matchQuestionByPrompt(questions, 'What is a topic sentence?', used);
  assert.equal(third.id, 'q2');
});

test('matchOptionIndices maps answer values to option positions', () => {
  assert.deepEqual(matchOptionIndices(['False'], ['False', 'True', 'Not Given']), [0]);
  assert.deepEqual(
    matchOptionIndices(['B', 'C'], ['A', 'B', 'C', 'D']),
    [1, 2],
  );
  assert.deepEqual(matchOptionIndices(['missing'], ['A', 'B']), []);
});
