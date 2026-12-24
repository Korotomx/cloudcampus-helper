import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { buildJobRequest } from './jobModel.js';
import { emitActivity } from './activityLog.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function snapshot(job) {
  if (!job) return null;
  return {
    id: job.id,
    action: job.action,
    label: job.label,
    dangerous: job.dangerous,
    courseId: job.courseId,
    semester: job.semester,
    status: job.status,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    exitCode: job.exitCode,
    error: job.error,
    output: job.output.slice(-120),
  };
}

export function createJobManager(config, { spawnProcess } = {}) {
  const spawnFn =
    spawnProcess ?? ((args, options) => spawn(process.execPath, args, options));
  let active = null;
  let last = null;
  let seq = 0;

  function finish(job, status, exitCode = null, error = null) {
    if (job.status !== 'running') return;
    job.status = status;
    job.exitCode = exitCode;
    job.error = error;
    job.endedAt = new Date().toISOString();
    job.child = null;
    emitActivity({
      type: 'job.done',
      source: 'dashboard',
      message: `${job.label}：${status}${error ? `（${error}）` : ''}`,
      data: { id: job.id, action: job.action, status, exitCode },
    });
    active = null;
    last = job;
  }

  function start(input = {}) {
    if (active) {
      const error = new Error('已有任务在运行，请等待完成或先停止');
      error.statusCode = 409;
      throw error;
    }
    let request;
    try {
      request = buildJobRequest(input, config);
    } catch (error) {
      error.statusCode = error.statusCode ?? 400;
      throw error;
    }

    const job = {
      id: `job-${Date.now()}-${++seq}`,
      ...request,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      error: null,
      output: [],
      child: null,
    };
    active = job;
    emitActivity({
      type: 'job.start',
      source: 'dashboard',
      message: `开始：${job.label}（课程 ${job.courseId}）`,
      data: { id: job.id, action: job.action, courseId: job.courseId, semester: job.semester },
    });

    let child;
    try {
      child = spawnFn(job.args, { cwd: rootDir, env: { ...process.env, FORCE_COLOR: '0' } });
    } catch (error) {
      finish(job, 'failed', null, error.message);
      return snapshot(last);
    }
    job.child = child;

    const recordLine = (raw) => {
      const line = String(raw ?? '').trimEnd().slice(0, 2000);
      if (!line) return;
      job.output.push(line);
      if (job.output.length > 300) job.output.shift();
      emitActivity({
        type: 'job.output',
        source: 'dashboard',
        message: line.slice(0, 400),
        data: { id: job.id, action: job.action },
      });
    };

    if (child.stdout) {
      readline.createInterface({ input: child.stdout }).on('line', recordLine);
    }
    if (child.stderr) {
      readline.createInterface({ input: child.stderr }).on('line', recordLine);
    }
    child.on('error', (error) => finish(job, 'failed', null, error.message));
    child.on('close', (code, signal) => {
      if (code === 0) finish(job, 'succeeded', 0, null);
      else finish(job, 'failed', code, signal ? `signal ${signal}` : `exit ${code}`);
    });

    return snapshot(job);
  }

  function cancel() {
    if (!active) return null;
    const job = active;
    emitActivity({
      type: 'job.cancel',
      source: 'dashboard',
      message: `停止：${job.label}`,
      data: { id: job.id, action: job.action },
    });
    if (job.child?.kill) {
      try {
        job.child.kill('SIGTERM');
      } catch {
        // ignore kill errors
      }
    }
    finish(job, 'cancelled', null, '用户取消');
    return { active: snapshot(active), last: snapshot(last) };
  }

  return {
    start,
    cancel,
    getState: () => ({ active: snapshot(active), last: snapshot(last) }),
  };
}
