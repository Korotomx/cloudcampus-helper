import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig } from '../src/config.js';

test('resolveConfig derives the course URL and absolute storage paths', () => {
  const config = resolveConfig(
    {
      baseUrl: 'https://example.test',
      courseId: 12345,
      profileDir: 'profile',
      fixturesDir: 'fixtures',
      runsDir: 'runs',
    },
    '/repo',
  );

  assert.equal(config.courseId, 12345);
  assert.equal(config.courseUrl, 'https://example.test/course/view.php?id=12345');
  assert.equal(config.profileDir, '/repo/profile');
  assert.equal(config.fixturesDir, '/repo/fixtures');
  assert.equal(config.runsDir, '/repo/runs');
});

test('resolveConfig normalizes a trailing slash in baseUrl', () => {
  const config = resolveConfig(
    { baseUrl: 'https://example.test/', courseId: '42' },
    '/repo',
  );

  assert.equal(config.courseId, 42);
  assert.equal(config.courseUrl, 'https://example.test/course/view.php?id=42');
});

test('resolveConfig rejects invalid baseUrl values', () => {
  for (const baseUrl of ['not a url', 'ftp://example.test', 'javascript:alert(1)']) {
    assert.throws(
      () => resolveConfig({ baseUrl, courseId: 1 }, '/repo'),
      /config\.baseUrl must be an http\(s\) URL/,
    );
  }
  for (const baseUrl of [undefined, null, '', 42, {}]) {
    assert.throws(
      () => resolveConfig({ baseUrl, courseId: 1 }, '/repo'),
      /config\.baseUrl is required/,
    );
  }
});

test('resolveConfig rejects invalid courseId values', () => {
  for (const courseId of [true, false, 1.5, 0, -1, 'abc', '12.5', '', null, undefined, {}, [1]]) {
    assert.throws(
      () => resolveConfig({ baseUrl: 'https://example.test', courseId }, '/repo'),
      /config\.courseId must be a positive integer/,
    );
  }
});

test('resolveConfig accepts http baseUrl and numeric string courseId', () => {
  const config = resolveConfig(
    { baseUrl: 'http://example.test/moodle', courseId: '7' },
    '/repo',
  );

  assert.equal(config.courseId, 7);
  assert.equal(config.courseUrl, 'http://example.test/moodle/course/view.php?id=7');
});

test('resolveConfig rejects unsafe semester names', () => {
  for (const semester of ['../escape', 'a/b', '', 42, null]) {
    assert.throws(
      () => resolveConfig({ baseUrl: 'https://example.test', courseId: 1, semester }, '/repo'),
      /config\.semester must be a simple directory name/,
    );
  }
  const config = resolveConfig({ baseUrl: 'https://example.test', courseId: 1, semester: '2026-autumn-12821' }, '/repo');
  assert.equal(config.semester, '2026-autumn-12821');
});
