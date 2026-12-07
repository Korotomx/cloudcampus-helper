import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFillPlan, detectCompletion, shouldSkipActivity } from '../src/fillPlan.js';

test('buildFillPlan groups answers under their activity', () => {
  const questions = [
    { id: 'a1:root', activityId: 'a1', activityTitle: 'Activity 1', type: 'blanks' },
    { id: 'a1:root:q1', activityId: 'a1', activityTitle: 'Activity 1', type: 'blanks' },
    { id: 'a2:root', activityId: 'a2', activityTitle: 'Activity 2', type: 'multi-choice' },
  ];
  const answers = [
    { questionId: 'a1:root', values: ['x'] },
    { questionId: 'a1:root:q1', values: ['y'] },
    { questionId: 'a2:root', values: ['z'] },
  ];

  const plans = buildFillPlan(questions, answers);

  assert.equal(plans.length, 2);
  assert.equal(plans[0].activityId, 'a1');
  assert.equal(plans[0].questions.length, 2);
  assert.equal(plans[1].activityId, 'a2');
  assert.equal(plans[1].questions.length, 1);
});

test('detectCompletion reads Moodle completion text', () => {
  assert.equal(detectCompletion('Done: View'), true);
  assert.equal(detectCompletion('Completed'), true);
  assert.equal(detectCompletion('Not completed'), false);
  assert.equal(detectCompletion('incomplete'), false);
  assert.equal(detectCompletion(''), null);
});

test('shouldSkipActivity skips tracked complete activities unless forced', () => {
  assert.equal(shouldSkipActivity({ complete: true }), true);
  assert.equal(shouldSkipActivity({ complete: true }, true), false);
  assert.equal(shouldSkipActivity({ complete: false }), false);
  assert.equal(shouldSkipActivity({ complete: null }), false);
});
