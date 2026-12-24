import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { buildJobRequest, resolveJobSemester } from '../src/jobModel.js';
import { createJobManager } from '../src/jobRunner.js';

const config = { courseId: 12519, semester: '2026-autumn' };

test('buildJobRequest builds whitelisted CLI args with course and semester', () => {
  const request = buildJobRequest(
    { action: 'run-dry', courseId: 12519, semester: '2026-autumn' },
    config,
  );

  assert.deepEqual(request.args, [
    'src/cli.js',
    'run',
    '--all',
    '--only-incomplete',
    '--course',
    '12519',
    '--semester',
    '2026-autumn',
    '--headless',
  ]);
  assert.equal(request.dangerous, false);
});

test('resolveJobSemester derives a per-course directory for other courses', () => {
  assert.equal(
    resolveJobSemester({ courseId: 12821, semester: undefined, config }),
    '2026-autumn-12821',
  );
  assert.equal(
    resolveJobSemester({ courseId: 12519, semester: undefined, config }),
    '2026-autumn',
  );
  assert.throws(
    () => resolveJobSemester({ courseId: 12821, semester: '../bad', config }),
    /semester/,
  );
});

test('dangerous actions require explicit confirmation', () => {
  assert.throws(
    () => buildJobRequest({ action: 'run-submit', courseId: 12519 }, config),
    /需要显式确认/,
  );
  assert.doesNotThrow(() =>
    buildJobRequest({ action: 'run-submit', courseId: 12519, confirm: true, acceptStatement: true }, config),
  );
});

test('assign-submit requires accepting the submission statement', () => {
  assert.throws(
    () => buildJobRequest({ action: 'assign-submit', courseId: 12519, confirm: true }, config),
    /接受提交声明/,
  );
  const request = buildJobRequest(
    { action: 'assign-submit', courseId: 12519, confirm: true, acceptStatement: true },
    config,
  );
  assert.ok(request.args.includes('--accept-statement'));
  assert.ok(request.args.includes('--submit'));
});

test('unknown action is rejected', () => {
  assert.throws(() => buildJobRequest({ action: 'rm-rf', courseId: 12519 }, config), /未知操作/);
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

test('job manager starts one job, captures output, and finishes', async () => {
  const child = fakeChild();
  let spawnedArgs = null;
  const manager = createJobManager(config, {
    spawnProcess: (args) => {
      spawnedArgs = args;
      return child;
    },
  });

  const started = manager.start({ action: 'solve', courseId: 12519 });
  assert.equal(started.status, 'running');
  assert.ok(spawnedArgs.includes('solve'));

  assert.throws(() => manager.start({ action: 'solve', courseId: 12519 }), /已有任务/);

  child.stdout.write('{"ok":true}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(manager.getState().active.output.includes('{"ok":true}'));

  child.emit('close', 0, null);
  const state = manager.getState();
  assert.equal(state.active, null);
  assert.equal(state.last.status, 'succeeded');
});

test('job manager cancel kills the child and marks cancelled', () => {
  const child = fakeChild();
  const manager = createJobManager(config, { spawnProcess: () => child });
  manager.start({ action: 'extract', courseId: 12519 });
  const state = manager.cancel();

  assert.equal(child.killed, true);
  assert.equal(state.active, null);
  assert.equal(state.last.status, 'cancelled');
});
