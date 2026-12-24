import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowserSession } from './browser.js';
import { fetchEnrolledCourses } from './courseDiscovery.js';
import { buildCourseOverview, findSemesterForCourse } from './dashboardModel.js';
import { activityLogPath, parseActivityLines } from './activityLog.js';
import { readCourseMeta } from './dataMeta.js';
import { createJobManager } from './jobRunner.js';
import { SessionExpiredError } from './errors.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const uiDir = path.join(here, 'dashboard');

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function loadLocalData(config, semesterOverride = null) {
  const semester = semesterOverride ?? config.semester ?? 'unknown-semester';
  const dataDir = path.join(config.rootDir, 'data', semester);
  const runsDir = path.join(config.runsDir, semester);
  const entries = await fs.readdir(dataDir, { withFileTypes: true }).catch(() => []);

  const sections = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const payload = await readJson(path.join(dataDir, entry.name, 'questions.json'));
    if (!payload) continue;
    const answersPayload = await readJson(path.join(dataDir, entry.name, 'answers.json'), { answers: [] });
    const runDir = path.join(runsDir, entry.name);
    const runFiles = (await fs.readdir(runDir).catch(() => []))
      .filter((file) => file.startsWith('run-') && file.endsWith('.json'))
      .sort();
    const latestFile = runFiles[runFiles.length - 1];
    const latestRun = latestFile ? await readJson(path.join(runDir, latestFile)) : null;
    sections.push({ slug: entry.name, payload, answersPayload, latestRun });
  }

  const assignDir = path.join(runsDir, 'assignments');
  const assignFiles = (await fs.readdir(assignDir).catch(() => []))
    .filter((file) => file.startsWith('assign-run-') && file.endsWith('.json'))
    .sort();
  let gradebookItems = [];
  const resultsByCmid = {};
  for (const file of assignFiles) {
    const manifest = await readJson(path.join(assignDir, file));
    if (!manifest) continue;
    if (Array.isArray(manifest.gradebook) && manifest.gradebook.length > 0) {
      gradebookItems = manifest.gradebook;
    }
    for (const result of manifest.results ?? []) {
      if (result?.cmid) {
        resultsByCmid[String(result.cmid)] = { ...result, at: result.at ?? manifest.startedAt ?? null };
      }
    }
  }
  const assignmentAnswers =
    (await readJson(path.join(config.rootDir, 'data', 'assignments', 'answers.json'))) ?? {};

  return {
    semester,
    sections,
    assignment: { gradebookItems, resultsByCmid },
    assignmentAnswers,
  };
}

async function loadCourseMetas(config) {
  const dataRoot = path.join(config.rootDir, 'data');
  const entries = await fs.readdir(dataRoot, { withFileTypes: true }).catch(() => []);
  const metas = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    const meta = readCourseMeta(path.join(dataRoot, entry.name));
    if (meta?.courseId) metas.push({ ...meta, semester: meta.semester ?? entry.name });
  }
  return metas;
}

async function fetchLocalCourse(config) {
  try {
    const { browser, context, page } = await openBrowserSession({ ...config, headless: true });
    try {
      await page.goto(config.courseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(400);
      const title = (await page.title()).replace(/\s*\|\s*Cloudcampus\s*$/i, '').trim();
      if (title && !/log ?in/i.test(title)) {
        return { id: String(config.courseId), title, url: config.courseUrl, local: true };
      }
    } finally {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  } catch {
    // Fall back to a plain label when the site cannot be reached.
  }
  return {
    id: String(config.courseId),
    title: `课程 ${config.courseId}（本地）`,
    url: config.courseUrl,
    local: true,
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error('request body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error('请求体不是合法 JSON');
    error.statusCode = 400;
    throw error;
  }
}

export function createDashboardHandlers(config) {
  let coursesCache = null;
  let coursesCacheAt = 0;
  let localCourseCache = null;
  const jobs = createJobManager(config);

  async function getLocalCourse() {
    if (!localCourseCache) localCourseCache = await fetchLocalCourse(config);
    return localCourseCache;
  }

  async function loadCourses(force = false) {
    if (!force && coursesCache && Date.now() - coursesCacheAt < 60000) return coursesCache;
    try {
      const { browser, context, page } = await openBrowserSession({ ...config, headless: true });
      try {
        const fetched = await fetchEnrolledCourses(page, config);
        if (fetched.length > 0) {
          const courses = fetched.map((course) => ({
            ...course,
            current: String(course.id) === String(config.courseId),
          }));
          coursesCache = { courses, source: 'moodle', defaultCourseId: String(config.courseId) };
          coursesCacheAt = Date.now();
          return coursesCache;
        }
      } finally {
        await context.close().catch(() => {});
        await browser.close().catch(() => {});
      }
    } catch (error) {
      const needsLogin = error instanceof SessionExpiredError;
      coursesCache = {
        courses: [{ ...(await getLocalCourse()), current: true }],
        source: 'local',
        defaultCourseId: String(config.courseId),
        needsLogin,
        error: needsLogin
          ? '登录态已过期：先运行 `npm run login` 再点刷新'
          : `读取 Moodle 课程列表失败：${error.message}`,
      };
      coursesCacheAt = Date.now();
      return coursesCache;
    }
    coursesCache = { courses: [{ ...(await getLocalCourse()), current: true }], source: 'local', defaultCourseId: String(config.courseId), needsLogin: true, error: '登录态已过期：先运行 `npm run login` 再点刷新' };
    coursesCacheAt = Date.now();
    return coursesCache;
  }

  async function handleApiCourses(url, res, refresh = false) {
    const payload = await loadCourses(refresh);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  }

  async function handleApiOverview(url, res) {
    const requested = url.searchParams.get('courseId') || String(config.courseId);
    let course = await getLocalCourse();
    if (coursesCache?.courses) {
      course = coursesCache.courses.find((entry) => String(entry.id) === String(requested)) ?? course;
    }
    const metas = await loadCourseMetas(config);
    const semester = findSemesterForCourse({
      courseId: requested,
      metas,
      defaultCourseId: config.courseId,
      defaultSemester: config.semester,
    });
    if (!semester) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        course: { ...course, id: String(requested) },
        supported: false,
        message: '本地还没有该课程数据；先用该课程运行 extract / solve / run 生成数据。',
        summary: { total: 0, completed: 0, submitted: 0, failed: 0, pending: 0, dryRun: 0, incomplete: 0, progressPercent: 0 },
        sections: [],
        tasks: [],
        updatedAt: new Date().toISOString(),
      }));
      return;
    }
    const local = await loadLocalData(config, semester);
    const overview = buildCourseOverview({
      course: { ...course, id: String(requested) },
      semester: local.semester,
      sections: local.sections,
      assignment: local.assignment,
      assignmentAnswers: local.assignmentAnswers,
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ...overview, supported: true }));
  }

  function handleApiEvents(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    const logPath = activityLogPath(config);
    let sent = 0;
    let lastText = '';
    const push = async () => {
      let text;
      try {
        text = await fs.readFile(logPath, 'utf8');
      } catch {
        return;
      }
      if (text === lastText) return;
      lastText = text;
      const events = parseActivityLines(text);
      if (events.length < sent) sent = 0;
      for (const event of events.slice(sent)) {
        res.write(`event: activity\ndata: ${JSON.stringify(event)}\n\n`);
      }
      sent = events.length;
    };
    push();
    const timer = setInterval(push, 500);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => {
      clearInterval(timer);
      clearInterval(heartbeat);
    });
  }

  async function handleApiJobStart(req, res) {
    const body = await readJsonBody(req);
    const job = jobs.start(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ job, ...jobs.getState() }));
  }

  function handleApiJobState(res) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(jobs.getState()));
  }

  function handleApiJobCancel(res) {
    jobs.cancel();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(jobs.getState()));
  }

  return {
    loadCourses,
    handleApiCourses,
    handleApiOverview,
    handleApiEvents,
    handleApiJobStart,
    handleApiJobState,
    handleApiJobCancel,
  };
}

async function serveStatic(res, filePath, contentType) {
  try {
    const content = await fs.readFile(filePath);
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
}

export function startDashboard(config, { port = 4173, host = '127.0.0.1' } = {}) {
  const handlers = createDashboardHandlers(config);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}:${port}`);
      if (req.method === 'GET') {
        if (url.pathname === '/') return serveStatic(res, path.join(uiDir, 'index.html'), 'text/html; charset=utf-8');
        if (url.pathname === '/app.js') return serveStatic(res, path.join(uiDir, 'app.js'), 'text/javascript; charset=utf-8');
        if (url.pathname === '/style.css') return serveStatic(res, path.join(uiDir, 'style.css'), 'text/css; charset=utf-8');
        if (url.pathname === '/api/courses') return handlers.handleApiCourses(url, res, url.searchParams.get('refresh') === '1');
        if (url.pathname === '/api/overview') return handlers.handleApiOverview(url, res);
        if (url.pathname === '/api/events') return handlers.handleApiEvents(req, res);
        if (url.pathname === '/api/jobs/current') return handlers.handleApiJobState(res);
      } else if (req.method === 'POST') {
        if (url.pathname === '/api/jobs') return await handlers.handleApiJobStart(req, res);
        if (url.pathname === '/api/jobs/cancel') return handlers.handleApiJobCancel(res);
      } else {
        res.writeHead(405);
        res.end();
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    } catch (error) {
      res.writeHead(error.statusCode ?? 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: error.message }));
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      resolve({
        server,
        url: `http://${host}:${port}`,
        close: () => server.close(),
      });
    });
  });
}
