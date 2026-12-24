import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssignmentTasks,
  buildCourseOverview,
  findSemesterForCourse,
  parseCourseLinks,
  summarizeActivityTask,
  summarizeTasks,
} from '../src/dashboardModel.js';
import { createActivityEvent, parseActivityLines } from '../src/activityLog.js';

test('parseCourseLinks deduplicates course links and ignores other URLs', () => {
  const courses = parseCourseLinks([
    { href: 'https://x/course/view.php?id=12519', title: 'EAP 101' },
    { href: 'https://x/course/view.php?id=12519&section=2', title: 'EAP 101 duplicate' },
    { href: 'https://x/course/view.php?id=99', title: '' },
    { href: 'https://x/mod/assign/view.php?id=1', title: 'Assignment' },
    { href: 'https://x/course/view.php?id=7', title: '  Writing   Skills  ' },
  ]);

  assert.deepEqual(courses, [
    { id: '12519', title: 'EAP 101', url: 'https://x/course/view.php?id=12519' },
    { id: '99', title: 'Course 99', url: 'https://x/course/view.php?id=99' },
    { id: '7', title: 'Writing Skills', url: 'https://x/course/view.php?id=7' },
  ]);
});

test('summarizeActivityTask combines questions, answers, and latest run status', () => {
  const activity = { id: '668226', title: 'Vocabulary', href: 'https://x/mod/hvp/view.php?id=668226' };
  const questions = [
    { id: 'q1', activityId: '668226', type: 'blanks' },
    { id: 'q2', activityId: '668226', type: 'blanks' },
    { id: 'q3', activityId: '999', type: 'blanks' },
  ];
  const answers = [
    { questionId: 'q1', validation: { valid: true } },
    { questionId: 'q2', flagged: true, flag: 'divergent-review' },
  ];
  const manifest = {
    mode: 'submit',
    generatedAt: '2026-12-24T00:00:00.000Z',
    results: [
      {
        activityId: '668226',
        status: 'ok',
        completion: true,
        check: { text: 'You got 2 out of 2 points' },
      },
    ],
  };

  const task = summarizeActivityTask({ activity, questions, answers, manifest });

  assert.equal(task.id, 'h5p:668226');
  assert.equal(task.status, 'completed');
  assert.equal(task.questions, 2);
  assert.equal(task.answered, 2);
  assert.equal(task.divergent, 1);
  assert.equal(task.score, 'You got 2 out of 2 points');
  assert.equal(task.progressPercent, 100);
  assert.equal(task.progressLabel, '已作答 2/2');
  assert.equal(task.lastRun, '2026-12-24T00:00:00.000Z');
});

test('summarizeActivityTask marks dry-run and pending states', () => {
  const activity = { id: '1', title: 'A' };
  const dryRun = summarizeActivityTask({
    activity,
    questions: [{ id: 'q1', activityId: '1' }],
    answers: [],
    manifest: { mode: 'dry-run', results: [{ activityId: '1', status: 'ok', completion: false }] },
  });
  const pending = summarizeActivityTask({ activity, questions: [], answers: [] });
  const failed = summarizeActivityTask({
    activity,
    questions: [],
    answers: [],
    manifest: { mode: 'submit', results: [{ activityId: '1', status: 'failed', reason: 'boom' }] },
  });

  assert.equal(dryRun.status, 'dry-run');
  assert.equal(pending.status, 'pending');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.note, 'boom');
});

test('buildAssignmentTasks maps submission results and missing content', () => {
  const gradebookItems = [
    { cmid: '666033', name: 'Reflection', mod: 'assign', href: 'https://x/mod/assign/view.php?id=666033', grade: '-' },
    { cmid: '666524', name: 'Poster', mod: 'assign', href: 'https://x/mod/assign/view.php?id=666524', grade: '-' },
    { cmid: '668226', name: 'Vocabulary', mod: 'hvp', href: 'https://x/mod/hvp/view.php?id=668226', grade: '100' },
  ];

  const tasks = buildAssignmentTasks({
    gradebookItems,
    resultsByCmid: {
      666033: { status: 'submitted' },
      666524: { status: 'failed', reason: 'no internet' },
    },
    assignmentAnswers: { 666033: { title: 'Reflection', text: 'done' } },
  });

  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].status, 'submitted');
  assert.equal(tasks[0].hasContent, true);
  assert.equal(tasks[0].progressPercent, 100);
  assert.equal(tasks[1].status, 'failed');
  assert.equal(tasks[1].note, 'no internet');
  assert.equal(tasks[1].hasContent, false);
  assert.equal(tasks[1].progressPercent, 0);
});

test('buildAssignmentTasks distinguishes graded from submitted-ungraded', () => {
  const gradebookItems = [
    { cmid: '1', name: 'Graded', mod: 'assign', href: 'https://x/mod/assign/view.php?id=1', grade: '85.00' },
    { cmid: '2', name: 'Ungraded', mod: 'assign', href: 'https://x/mod/assign/view.php?id=2', grade: '-' },
  ];
  const tasks = buildAssignmentTasks({
    gradebookItems,
    resultsByCmid: {
      1: { status: 'submitted' },
      2: { status: 'submitted' },
    },
    assignmentAnswers: {},
  });

  assert.equal(tasks[0].status, 'graded');
  assert.equal(tasks[1].status, 'submitted');
});

test('H5P activity uses gradebook grade when no local run exists', () => {
  const task = summarizeActivityTask({
    activity: { id: '663390', title: 'E-Learning' },
    questions: [],
    answers: [],
    manifest: null,
    gradebookItem: { cmid: '663390', mod: 'hvp', grade: '100.00' },
  });

  assert.equal(task.status, 'completed');
  assert.equal(task.grade, '100.00');
});

test('buildCourseOverview groups sections and computes progress', () => {
  const overview = buildCourseOverview({
    course: { id: '12519', title: 'EAP 101' },
    semester: '2026-autumn',
    sections: [
      {
        slug: '01-intro',
        payload: {
          section: { number: '1', title: 'Intro' },
          activities: [
            { id: '668226', title: 'Vocabulary', href: 'https://x/mod/hvp/view.php?id=668226' },
            { id: '668227', title: 'Quiz', href: 'https://x/mod/hvp/view.php?id=668227' },
          ],
          questions: [
            { id: 'q1', activityId: '668226' },
            { id: 'q2', activityId: '668227' },
          ],
        },
        answersPayload: { answers: [{ questionId: 'q1' }, { questionId: 'q2' }] },
        latestRun: { mode: 'submit', generatedAt: '2026-12-24T00:00:00.000Z', results: [{ activityId: '668226', status: 'ok', completion: true }] },
      },
    ],
    assignment: {
      gradebookItems: [{ cmid: '666033', name: 'Reflection', mod: 'assign', href: 'https://x/mod/assign/view.php?id=666033', grade: '-' }],
      resultsByCmid: { 666033: { status: 'submitted' } },
    },
    assignmentAnswers: { 666033: { title: 'Reflection', text: 'done' } },
  });

  assert.equal(overview.sections.length, 2);
  assert.equal(overview.tasks.length, 3);
  assert.deepEqual(overview.summary, {
    total: 3,
    completed: 2,
    submitted: 1,
    failed: 0,
    pending: 1,
    dryRun: 0,
    incomplete: 0,
    progressPercent: 67,
  });
});

test('activity events are normalized and malformed log lines are ignored', () => {
  const event = createActivityEvent({ type: 'model.start', source: 'deepseek', message: 'hi' });
  assert.equal(event.type, 'model.start');
  assert.equal(event.source, 'deepseek');
  assert.ok(event.ts);

  const parsed = parseActivityLines(`${JSON.stringify(event)}\nnot-json\n\n`);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].message, 'hi');
});

test('findSemesterForCourse prefers metadata and falls back to config default', () => {
  const metas = [
    { courseId: 12821, semester: '2026-autumn-12821' },
    { courseId: '12519', semester: '2026-autumn-old' },
  ];

  assert.equal(
    findSemesterForCourse({ courseId: '12821', metas, defaultCourseId: 12519, defaultSemester: '2026-autumn' }),
    '2026-autumn-12821',
  );
  assert.equal(
    findSemesterForCourse({ courseId: '12519', metas, defaultCourseId: 12519, defaultSemester: '2026-autumn' }),
    '2026-autumn-old',
  );
  assert.equal(
    findSemesterForCourse({ courseId: '12519', metas: [], defaultCourseId: 12519, defaultSemester: '2026-autumn' }),
    '2026-autumn',
  );
  assert.equal(
    findSemesterForCourse({ courseId: '99999', metas: [], defaultCourseId: 12519, defaultSemester: '2026-autumn' }),
    null,
  );
});
