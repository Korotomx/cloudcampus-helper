import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySubmission,
  isEmptyGrade,
  parseMindMap,
  parseModLink,
  parsePoster,
  paragraphsToHtml,
  safeFileName,
  selectGradeGaps,
  statusFromText,
  summarizeGradeGaps,
} from '../src/assign.js';
import { buildImageSvg } from '../src/assignFiles.js';

test('parseModLink extracts module and course-module id', () => {
  assert.deepEqual(
    parseModLink('https://www.cloudcampus.com.cn/mod/assign/view.php?id=666033'),
    { mod: 'assign', cmid: '666033' },
  );
  assert.equal(parseModLink('https://example.com/course/view.php?id=1'), null);
});

test('classifySubmission distinguishes online text, files and both', () => {
  assert.equal(classifySubmission({ hasOnline: true }), 'online');
  assert.equal(classifySubmission({ hasFiles: true }), 'file');
  assert.equal(classifySubmission({ hasOnline: true, hasFiles: true }), 'both');
  assert.equal(classifySubmission({}), 'none');
});

test('isEmptyGrade treats dash and blank as gaps', () => {
  assert.equal(isEmptyGrade('-'), true);
  assert.equal(isEmptyGrade('–'), true);
  assert.equal(isEmptyGrade(''), true);
  assert.equal(isEmptyGrade('10.00'), false);
});

test('selectGradeGaps keeps only ungraded assignments', () => {
  const items = [
    { href: 'https://x/mod/assign/view.php?id=1', grade: '-' },
    { href: 'https://x/mod/assign/view.php?id=2', grade: '10.00' },
    { href: 'https://x/mod/hvp/view.php?id=3', grade: '-' },
  ];
  assert.deepEqual(
    selectGradeGaps(items).map((item) => item.href),
    ['https://x/mod/assign/view.php?id=1'],
  );
});

test('paragraphsToHtml escapes text and keeps paragraphs', () => {
  assert.equal(
    paragraphsToHtml('A & B\n\nSecond <line>'),
    '<p>A &amp; B</p>\n<p>Second &lt;line&gt;</p>',
  );
});

test('parsePoster reads title, sections and conclusion', () => {
  const parsed = parsePoster(
    'Title: My Poster\n\nSection 1 - Problem: Too much waste.\n\nSection 2 - Solution: Reuse materials.\n\nConclusion: Act together.',
  );
  assert.equal(parsed.title, 'My Poster');
  assert.equal(parsed.sections.length, 2);
  assert.equal(parsed.sections[0].heading, 'Problem');
  assert.equal(parsed.conclusion, 'Act together.');
});

test('parseMindMap reads branches and conclusion', () => {
  const parsed = parseMindMap(
    'Essay question: Is social media good?\n\nPosition: Mostly yes.\n\nBranch 1 - Planning: It helps research.\n\nBranch 2 - Problems: Misinformation.\n\nConclusion: Use it critically.',
  );
  assert.equal(parsed.branches.length, 2);
  assert.equal(parsed.branches[0].heading, 'Planning');
  assert.equal(parsed.position, 'Mostly yes.');
});

test('statusFromText normalizes Moodle submission states', () => {
  assert.equal(statusFromText('Submitted for grading'), 'submitted');
  assert.equal(statusFromText('Draft (not submitted)'), 'draft');
  assert.equal(statusFromText('No submissions have been made yet'), 'new');
  assert.equal(statusFromText('Not graded'), 'new');
});

test('safeFileName strips unsafe characters', () => {
  assert.equal(safeFileName('My File: v2?.docx'), 'my-file-v2-.docx');
});

test('buildImageSvg renders the three file layouts', () => {
  const poster = buildImageSvg({
    layout: 'poster',
    text: 'Title: Test\nSection 1 - A: B\nConclusion: C',
  });
  const mindmap = buildImageSvg({
    layout: 'mindmap',
    text: 'Essay question: Q\nBranch 1 - A: B\nConclusion: C',
  });
  const page = buildImageSvg({ layout: 'text', title: 'Page', text: 'Hello' });
  assert.match(poster, /<svg/);
  assert.match(mindmap, /Social media and youth/);
  assert.match(page, /Hello/);
});

test('summarizeGradeGaps counts assignments, assignment gaps, and ungraded H5P items', () => {
  const items = [
    { cmid: '1', name: 'Essay', mod: 'assign', href: 'https://x/mod/assign/view.php?id=1', grade: '-' },
    { cmid: '2', name: 'Quiz', mod: 'assign', href: 'https://x/mod/assign/view.php?id=2', grade: '10.00' },
    { cmid: '3', name: 'H5P', mod: 'hvp', href: 'https://x/mod/hvp/view.php?id=3', grade: '–' },
    { cmid: '4', name: 'Interactive', mod: 'h5pactivity', href: 'https://x/mod/h5pactivity/view.php?id=4', grade: '' },
    { cmid: '5', name: 'Other', mod: 'quiz', href: 'https://x/mod/quiz/view.php?id=5', grade: '-' },
  ];

  const summary = summarizeGradeGaps(items);

  assert.equal(summary.total, 5);
  assert.equal(summary.assignments.length, 2);
  assert.deepEqual(summary.gaps.map((item) => item.cmid), ['1']);
  assert.deepEqual(summary.h5pGaps.map((item) => item.cmid), ['3', '4']);
});

test('summarizeGradeGaps handles an empty gradebook', () => {
  assert.deepEqual(summarizeGradeGaps(), { total: 0, assignments: [], gaps: [], h5pGaps: [] });
});
