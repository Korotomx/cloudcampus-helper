const state = {
  courses: [],
  courseId: null,
  overview: null,
  events: [],
};

const els = {
  courseSelect: document.getElementById('course-select'),
  refresh: document.getElementById('refresh'),
  liveStatus: document.getElementById('live-status'),
  courseNote: document.getElementById('course-note'),
  statTotal: document.getElementById('stat-total'),
  statCompleted: document.getElementById('stat-completed'),
  statPending: document.getElementById('stat-pending'),
  statFailed: document.getElementById('stat-failed'),
  progressText: document.getElementById('progress-text'),
  progressBar: document.getElementById('progress-bar'),
  pendingReview: document.getElementById('pending-review'),
  updatedAt: document.getElementById('updated-at'),
  taskList: document.getElementById('task-list'),
  taskCount: document.getElementById('task-count'),
  activityList: document.getElementById('activity-list'),
  eventCount: document.getElementById('event-count'),
};

const STATUS_LABEL = {
  completed: '已完成',
  graded: '已批改',
  submitted: '已提交 · 待批改',
  pending: '待完成',
  'dry-run': '待提交',
  incomplete: '未完成',
  failed: '失败',
};

const KIND_LABEL = { h5p: 'H5P', assignment: '作业' };

function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function showNote(message) {
  if (!message) {
    els.courseNote.classList.add('hidden');
    els.courseNote.textContent = '';
    return;
  }
  els.courseNote.textContent = message;
  els.courseNote.classList.remove('hidden');
}

async function loadCourses(force = false) {
  const response = await fetch(`/api/courses${force ? '?refresh=1' : ''}`);
  const data = await response.json();
  state.courses = data.courses ?? [];
  const saved = localStorage.getItem('cloudcampus.courseId');
  if (!state.courseId) {
    state.courseId = state.courses.some((course) => String(course.id) === saved)
      ? saved
      : state.courses[0]?.id ?? null;
  }
  if (!state.courses.some((course) => String(course.id) === String(state.courseId))) {
    state.courseId = state.courses[0]?.id ?? null;
  }
  const notes = [];
  if (data.error) notes.push(data.error);
  if (data.source === 'local') notes.push('当前只显示本地课程；登录后点「刷新」可读取 Moodle 课程列表。');
  showNote(notes.join(' '));
  renderCourseSelect();
}

function renderCourseSelect() {
  els.courseSelect.innerHTML = '';
  if (state.courses.length === 0) {
    const option = el('option', '', '没有可选课程');
    option.value = '';
    els.courseSelect.appendChild(option);
    return;
  }
  for (const course of state.courses) {
    const option = el('option', '', course.title);
    option.value = String(course.id);
    if (String(course.id) === String(state.courseId)) option.selected = true;
    els.courseSelect.appendChild(option);
  }
}

async function loadOverview() {
  if (!state.courseId) return;
  const response = await fetch(`/api/overview?courseId=${encodeURIComponent(state.courseId)}`);
  state.overview = await response.json();
  renderOverview();
}

function renderOverview() {
  const overview = state.overview;
  if (!overview) return;
  const summary = overview.summary ?? {};
  els.statTotal.textContent = summary.total ?? 0;
  els.statCompleted.textContent = summary.completed ?? 0;
  els.statPending.textContent = summary.pending ?? 0;
  els.statFailed.textContent = summary.failed ?? 0;
  els.progressText.textContent = `${summary.progressPercent ?? 0}%`;
  els.progressBar.style.width = `${summary.progressPercent ?? 0}%`;
  els.pendingReview.textContent = summary.submitted ? `其中已提交待批改 ${summary.submitted} 项` : '';
  els.updatedAt.textContent = overview.updatedAt ? `更新于 ${formatTime(overview.updatedAt)}` : '';

  if (overview.supported === false) {
    showNote(overview.message || '该课程暂无本地数据');
  }
  els.taskList.innerHTML = '';
  const tasks = overview.tasks ?? [];
  els.taskCount.textContent = `${summary.completed ?? 0}/${summary.total ?? 0} 完成`;

  if (tasks.length === 0) {
    els.taskList.appendChild(el('div', 'empty', overview.message || '还没有任务数据；先运行 extract / solve。'));
    return;
  }

  for (const section of overview.sections ?? []) {
    if (!section.tasks?.length) continue;
    const block = el('div', 'section-block');
    const head = el('div', 'section-title', `${section.number ? `${section.number}. ` : ''}${section.title} · ${section.tasks.length} 项`);
    block.appendChild(head);
    for (const task of section.tasks) block.appendChild(renderTask(task));
    els.taskList.appendChild(block);
  }
}

function renderTask(task) {
  const row = el('div', 'task');
  const main = el('div', 'task-main');
  const title = el('div', 'task-title');
  if (task.href) {
    const link = el('a', '', task.title);
    link.href = task.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    title.appendChild(link);
  } else {
    title.textContent = task.title;
  }
  main.appendChild(title);

  const metaParts = [];
  if (task.kind === 'h5p') {
    metaParts.push(`题目 ${task.answered}/${task.questions}`);
    if (task.grade) metaParts.push(`成绩 ${task.grade}`);
    if (task.invalid) metaParts.push(`标红 ${task.invalid}`);
    if (task.divergent) metaParts.push(`分歧 ${task.divergent}`);
    if (task.lowConfidence) metaParts.push(`低置信 ${task.lowConfidence}`);
    if (task.score) metaParts.push(task.score);
  } else {
    if (task.grade && task.grade !== '-') metaParts.push(`成绩 ${task.grade}`);
    if (!task.hasContent) metaParts.push('缺少作答内容');
  }
  if (task.lastRun) metaParts.push(`最近运行 ${formatTime(task.lastRun)}${task.runMode ? ` (${task.runMode})` : ''}`);
  if (task.activityId) metaParts.push(`#${task.activityId}`);
  if (task.cmid) metaParts.push(`#${task.cmid}`);
  main.appendChild(el('div', 'task-meta', metaParts.join(' · ')));
  if (task.note) main.appendChild(el('div', 'task-note', task.note));
  row.appendChild(main);

  const badges = el('div', 'badges');
  badges.appendChild(el('span', 'badge kind', KIND_LABEL[task.kind] ?? task.kind));
  badges.appendChild(el('span', `badge ${task.status}`, STATUS_LABEL[task.status] ?? task.status));
  row.appendChild(badges);
  return row;
}

function renderEvents() {
  els.activityList.innerHTML = '';
  els.eventCount.textContent = `${state.events.length} 条`;
  if (state.events.length === 0) {
    els.activityList.appendChild(el('div', 'empty', '等待脚本/模型活动…运行 solve / run / assign 时会实时出现。'));
    return;
  }
  for (const event of state.events) {
    const item = el('div', `event ${event.type ?? ''} ${event.type === 'failed' ? 'failed' : ''}`);
    const head = el('div', 'event-head');
    head.appendChild(el('span', 'event-source', `${event.source ?? 'app'} · ${event.type ?? ''}`));
    head.appendChild(el('span', '', formatTime(event.ts)));
    item.appendChild(head);
    item.appendChild(el('div', 'event-msg', event.message ?? ''));
    els.activityList.appendChild(item);
  }
}

function connectEvents() {
  const source = new EventSource('/api/events');
  source.onopen = () => {
    els.liveStatus.textContent = '● 实时连接';
    els.liveStatus.className = 'live on';
  };
  source.onerror = () => {
    els.liveStatus.textContent = '● 重连中…';
    els.liveStatus.className = 'live off';
  };
  source.addEventListener('activity', (message) => {
    try {
      const event = JSON.parse(message.data);
      state.events.unshift(event);
      if (state.events.length > 200) state.events.length = 200;
      renderEvents();
    } catch {
      // ignore malformed line
    }
  });
}

els.courseSelect.addEventListener('change', async () => {
  state.courseId = els.courseSelect.value;
  localStorage.setItem('cloudcampus.courseId', state.courseId);
  await loadOverview();
});

els.refresh.addEventListener('click', async () => {
  await loadCourses(true);
  await loadOverview();
});

async function boot() {
  await loadCourses();
  await loadOverview();
  renderEvents();
  connectEvents();
  setInterval(() => {
    if (state.overview?.supported !== false) loadOverview().catch(() => {});
  }, 5000);
}

boot().catch((error) => showNote(`页面加载失败：${error.message}`));
