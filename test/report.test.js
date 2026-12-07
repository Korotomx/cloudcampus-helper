import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReportMarkdown, formatDuration, summarizeAnswers } from '../src/report.js';

test('summarizeAnswers counts sources, cache hits, and flags', () => {
  const summary = summarizeAnswers([
    { questionId: 'q1', source: 'answer-key' },
    { questionId: 'q2', source: 'primary', cached: true },
    { questionId: 'q3', source: 'primary', flag: 'divergent-review' },
    { questionId: 'q4', source: 'primary', flag: 'low-confidence-short-answer' },
    { questionId: 'q5', source: 'primary', flag: 'invalid-answer' },
  ]);

  assert.equal(summary.total, 5);
  assert.equal(summary.key, 1);
  assert.equal(summary.primary, 4);
  assert.equal(summary.cached, 1);
  assert.equal(summary.divergent, 1);
  assert.equal(summary.lowConfidence, 1);
  assert.equal(summary.invalid, 1);
});

test('formatDuration renders minutes and seconds', () => {
  assert.equal(formatDuration(83000), '1m 23s');
  assert.equal(formatDuration(5000), '5s');
});

test('buildReportMarkdown includes activity status, scores, failures, and flags', () => {
  const markdown = buildReportMarkdown({
    section: { title: 'Week 1' },
    mode: 'dry-run',
    startedAt: '2026-12-07T00:00:00.000Z',
    elapsedMs: 83000,
    results: [
      {
        activityTitle: 'Blanks',
        status: 'ok',
        completion: true,
        completionInfo: { tracked: true },
        fill: { type: 'blanks', filled: 10, expected: 10 },
        check: { text: 'You got 10 out of 10 points' },
        screenshots: { before: '/tmp/before.png', after: '/tmp/after.png' },
      },
      {
        activityTitle: 'Book',
        status: 'ok',
        completion: null,
        completionInfo: { tracked: false },
        fill: { type: 'interactive-book', completedSets: 10, results: [] },
      },
      {
        activityTitle: 'Broken',
        status: 'failed',
        reason: 'timeout',
      },
    ],
    answerSummary: {
      total: 5,
      key: 1,
      primary: 4,
      cached: 1,
      divergent: 1,
      lowConfidence: 1,
      invalid: 0,
    },
  });

  assert.match(markdown, /Week 1/);
  assert.match(markdown, /Blanks/);
  assert.match(markdown, /10 out of 10/);
  assert.match(markdown, /Book/);
  assert.match(markdown, /Broken/);
  assert.match(markdown, /timeout/);
  assert.match(markdown, /1m 23s/);
  assert.match(markdown, /divergent/i);
});