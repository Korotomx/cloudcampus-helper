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
