import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyActivity, normalizeCourseMap } from '../src/activity.js';

test('classifyActivity recognizes H5P and quiz activity links', () => {
  assert.equal(classifyActivity('https://example.test/mod/h5pactivity/view.php?id=1', ''), 'h5p');
  assert.equal(classifyActivity('https://example.test/mod/hvp/view.php?id=4', ''), 'h5p');
  assert.equal(classifyActivity('https://example.test/mod/quiz/view.php?id=2', ''), 'quiz');
  assert.equal(classifyActivity('https://example.test/mod/forum/view.php?id=3', ''), 'forum');
  assert.equal(classifyActivity('https://example.test/mod/page/view.php?id=5', ''), 'page');
  assert.equal(classifyActivity('https://example.test/mod/folder/view.php?id=6', ''), 'folder');
  assert.equal(classifyActivity('https://example.test/mod/feedback/view.php?id=7', ''), 'feedback');
  assert.equal(
    classifyActivity('https://example.test/course/view.php?id=12345&section=2#module-663344', ''),
    'label',
  );
  assert.equal(classifyActivity('https://example.test/course/view.php?id=12345', ''), 'unknown');
});

test('normalizeCourseMap keeps unsupported activities and labels them', () => {
  const weeks = normalizeCourseMap([
    {
      title: ' Week 1 ',
      activities: [
        { title: 'Activity C', href: 'https://example.test/mod/h5pactivity/view.php?id=1', classes: 'activity h5pactivity' },
        { title: 'Quiz 1', href: 'https://example.test/mod/quiz/view.php?id=2', classes: 'activity quiz' },
        { title: 'Forum', href: 'https://example.test/mod/forum/view.php?id=3', classes: 'activity forum' },
      ],
    },
    { title: '', activities: [] },
  ]);

  assert.equal(weeks.length, 2);
  assert.equal(weeks[0].title, 'Week 1');
  assert.deepEqual(weeks[0].activities.map((activity) => activity.type), ['h5p', 'quiz', 'forum']);
  assert.deepEqual(weeks[0].activities.map((activity) => activity.supported), [true, true, false]);
  assert.equal(weeks[1].title, 'Section 2');
});
