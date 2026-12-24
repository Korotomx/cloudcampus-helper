const state = {
  courses: [],
  courseId: null,
  overview: null,
  events: [],
  pendingAction: null,
  lastHandledJobId: null,
  activeJob: null,
  eventFilter: 'all',
};

const els = {
  courseSelect: document.getElementById('course-select'),
  refresh: document.getElementById('refresh'),
  liveStatus: document.getElementById('live-status'),
  courseNote: document.getElementById('course-note'),
  courseTitle: document.getElementById('course-title'),
  courseSubtitle: document.getElementById('course-subtitle'),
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
  filterChips: [...document.querySelectorAll('.filter-chip')],
  actionButtons: [...document.querySelectorAll('[data-action]')],
  jobBar: document.getElementById('job-bar'),
  jobLabel: document.getElementById('job-label'),
  jobState: document.getElementById('job-state'),
  jobDetail: document.getElementById('job-detail'),
  jobCancel: document.getElementById('job-cancel'),
  modal: document.getElementById('modal'),
  modalTitle: document.getElementById('modal-title'),
  modalDetail: document.getElementById('modal-detail'),
  modalConfirmCheck: document.getElementById('modal-confirm-check'),
  modalStatementRow: document.getElementById('statement-row'),
  modalStatementCheck: document.getElementById('modal-statement-check'),
  modalCancel: document.getElementById('modal-cancel'),
  modalOk: document.getElementById('modal-ok'),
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

const JOB_STATUS_LABEL = {
  running: '运行中…',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已停止',
};

const EVENT_TYPE_LABEL = {
  'model.start': '模型调用',
  'model.done': '模型完成',
  'model.error': '模型错误',
  'job.start': '任务开始',
  'job.output': '脚本输出',
  'job.done': '任务结束',
  'job.cancel': '任务取消',
  'solve.start': '开始解题',
  'solve.answers': '答案生成',
  'solve.done': '解题完成',
  'review.start': '开始审查',
  'review.done': '审查完成',
  'activity.start': '开始活动',
  'activity.done': '活动完成',
  'activity.skip': '跳过活动',
  'activity.failed': '活动失败',
  'section.done': '小节完成',
  'assign.start': '作业流程开始',
  'assign.done': '作业结果',
  'assign.failed': '作业失败',
  'assign.finish': '作业流程结束',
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

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

async function loadCourses(force = false) {
  const response = await fetch(`/api/courses${force ? '?refresh=1' : ''}`);
  const data = await response.json();
  state.courses = data.courses ?? [];
  const saved = localStorage.getItem('cloudcampus.courseId');
  const preferred =
    (saved && state.courses.find((course) => String(course.id) === saved)?.id) ??
    state.courses.find((course) => course.current)?.id ??
    state.courses[0]?.id ??
    null;
  if (!state.courseId) state.courseId = preferred;
  if (!state.courses.some((course) => String(course.id) === String(state.courseId))) {
    state.courseId = preferred;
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
  const course = overview.course ?? state.courses.find((entry) => String(entry.id) === String(state.courseId));
  if (els.courseTitle) els.courseTitle.textContent = course?.title ?? `课程 ${state.courseId}`;
  if (els.courseSubtitle) {
    els.courseSubtitle.textContent = [
      `课程 ID ${course?.id ?? state.courseId}`,
      overview.semester ? `数据目录 ${overview.semester}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  els.statTotal.textContent = summary.total ?? 0;
  els.statCompleted.textContent = summary.completed ?? 0;
  els.statPending.textContent = summary.pending ?? 0;
  els.statFailed.textContent = summary.failed ?? 0;
  els.progressText.textContent = `${summary.progressPercent ?? 0}%`;
  els.progressBar.style.width = `${summary.progressPercent ?? 0}%`;
  els.pendingReview.textContent = summary.submitted ? `其中已提交待批改 ${summary.submitted} 项` : '';
  els.updatedAt.textContent = overview.updatedAt ? `更新于 ${formatTime(overview.updatedAt)}` : '';

  els.taskList.innerHTML = '';
  const tasks = overview.tasks ?? [];
  els.taskCount.textContent = `${summary.completed ?? 0}/${summary.total ?? 0} 完成`;

  if (tasks.length === 0) {
    const emptyText =
      overview.supported === false
        ? overview.message || '该课程还没有本地数据'
        : '这门课没有 H5P 题目；如果有作业（mod/assign），点上方「检查状态」读取成绩册。';
    els.taskList.appendChild(el('div', 'empty', emptyText));
    return;
  }

  for (const section of overview.sections ?? []) {
    if (!section.tasks?.length) continue;
    const block = el('div', 'section-block');
    const head = el('div', 'section-title');
    head.appendChild(
      el('span', '', `${section.number ? `${section.number}. ` : ''}${section.title}`),
    );
    head.appendChild(el('span', 'muted', `${section.tasks.length} 项`));
    block.appendChild(head);
    for (const task of section.tasks) block.appendChild(renderTask(task));
    els.taskList.appendChild(block);
  }
}

function renderTask(task) {
  const row = el('div', `task task-${task.status}`);
  const top = el('div', 'task-top');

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

  const progressRow = el('div', 'task-progress');
  const progress = document.createElement('progress');
  progress.max = 100;
  progress.value = Number(task.progressPercent ?? 0);
  progress.setAttribute('aria-label', `${task.title} 进度 ${task.progressPercent ?? 0}%`);
  progressRow.appendChild(progress);
  progressRow.appendChild(
    el('span', 'progress-text', `${task.progressPercent ?? 0}% · ${task.progressLabel ?? ''}`),
  );
  main.appendChild(progressRow);
  top.appendChild(main);

  const badges = el('div', 'badges');
  badges.appendChild(el('span', 'badge kind', KIND_LABEL[task.kind] ?? task.kind));
  badges.appendChild(el('span', `badge ${task.status}`, STATUS_LABEL[task.status] ?? task.status));
  top.appendChild(badges);
  row.appendChild(top);
  return row;
}

function eventMatchesFilter(event) {
  if (state.eventFilter === 'all') return true;
  const type = event.type ?? '';
  if (state.eventFilter === 'job') return type.startsWith('job.');
  if (state.eventFilter === 'model') return type.startsWith('model.');
  return !type.startsWith('job.') && !type.startsWith('model.');
}

function eventDetail(event) {
  const data = event.data ?? {};
  if (!data || typeof data !== 'object') return '';
  const entries = Object.entries(data).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );
  if (entries.length === 0) return '';
  return entries
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`)
    .join(' · ');
}

function renderEvents() {
  els.activityList.innerHTML = '';
  const filtered = state.events.filter(eventMatchesFilter);
  els.eventCount.textContent =
    state.eventFilter === 'all'
      ? `${state.events.length} 条`
      : `${filtered.length}/${state.events.length} 条`;
  if (filtered.length === 0) {
    els.activityList.appendChild(
      el('div', 'empty', '等待脚本/模型活动…点击上方操作或运行命令时会实时出现。'),
    );
    return;
  }
  for (const event of filtered) {
    const item = el('div', `event ${event.type ?? ''} ${event.type === 'failed' ? 'failed' : ''}`);
    const head = el('div', 'event-head');
    head.appendChild(el('span', 'event-source', event.source ?? 'app'));
    head.appendChild(
      el('span', '', EVENT_TYPE_LABEL[event.type] ?? event.type ?? 'event'),
    );
    head.appendChild(el('span', '', formatTime(event.ts)));
    item.appendChild(head);
    item.appendChild(el('div', 'event-msg', event.message ?? ''));
    const detail = eventDetail(event);
    if (detail && event.type !== 'job.output') item.appendChild(el('div', 'event-data', detail));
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

function renderJobView(data) {
  const active = data?.active ?? null;
  const last = data?.last ?? null;
  state.activeJob = active;
  for (const button of els.actionButtons) button.disabled = Boolean(active);

  if (active) {
    els.jobBar.classList.remove('hidden');
    els.jobLabel.textContent = `${active.label}（课程 ${active.courseId}）`;
    els.jobDetail.textContent = JOB_STATUS_LABEL[active.status] ?? active.status;
    els.jobCancel.classList.remove('hidden');
    els.jobState.textContent = `${active.label} · 运行中`;
    return;
  }

  if (last) {
    els.jobBar.classList.remove('hidden');
    els.jobLabel.textContent = `${last.label}（课程 ${last.courseId}）`;
    els.jobDetail.textContent = `${JOB_STATUS_LABEL[last.status] ?? last.status}${last.error ? `：${last.error}` : ''}`;
    els.jobCancel.classList.add('hidden');
    els.jobState.textContent = `上次任务：${last.label} · ${JOB_STATUS_LABEL[last.status] ?? last.status}`;
  } else {
    els.jobBar.classList.add('hidden');
    els.jobState.textContent = '未运行任务';
  }
}

function showJobError(message) {
  els.jobBar.classList.remove('hidden');
  els.jobLabel.textContent = '无法启动任务';
  els.jobDetail.textContent = message;
  els.jobCancel.classList.add('hidden');
}

async function startAction(action, extras = {}) {
  try {
    const body = {
      action,
      courseId: state.courseId,
      semester: state.overview?.semester,
      ...extras,
    };
    const data = await postJson('/api/jobs', body);
    renderJobView(data);
    if (action === 'login') {
      showNote('浏览器已打开，请在打开的窗口完成 Okta 登录；完成后观察台会自动刷新。');
    }
    return data;
  } catch (error) {
    showJobError(error.message);
    return null;
  }
}

function openConfirmModal(action) {
  state.pendingAction = action;
  els.modalConfirmCheck.checked = false;
  els.modalStatementCheck.checked = false;
  els.modalStatementRow.classList.toggle('hidden', action !== 'assign-submit');
  els.modalTitle.textContent = action === 'assign-submit' ? '确认提交作业' : '确认提交 H5P';

  const course = state.courses.find((entry) => String(entry.id) === String(state.courseId));
  const summary = state.overview?.summary ?? {};
  const base = `${course?.title ?? state.courseId}（课程 ${state.courseId}）`;
  els.modalDetail.textContent =
    action === 'assign-submit'
      ? `${base}：将提交所有未提交的作业（遇到 submission statement 会按你的确认勾选）。当前统计：${summary.total ?? 0} 项任务。`
      : `${base}：将提交所有未完成/待提交的 H5P 活动。当前统计：已完成 ${summary.completed ?? 0}，待完成 ${summary.pending ?? 0}。建议先运行 dry-run。`;
  updateModalOk();
  els.modal.classList.remove('hidden');
}

function closeConfirmModal() {
  els.modal.classList.add('hidden');
  state.pendingAction = null;
}

function updateModalOk() {
  const ok =
    els.modalConfirmCheck.checked &&
    (state.pendingAction !== 'assign-submit' || els.modalStatementCheck.checked);
  els.modalOk.disabled = !ok;
}

async function pollJobs() {
  try {
    const response = await fetch('/api/jobs/current');
    const data = await response.json();
    renderJobView(data);
    const last = data.last;
    if (last && last.id !== state.lastHandledJobId) {
      state.lastHandledJobId = last.id;
      if (last.action === 'login') await loadCourses(true);
      await loadOverview();
    }
  } catch {
    // ignore transient polling errors
  }
}

els.actionButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    const action = button.dataset.action;
    if (action === 'run-submit' || action === 'assign-submit') {
      openConfirmModal(action);
      return;
    }
    await startAction(action);
  });
});

els.filterChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    state.eventFilter = chip.dataset.filter;
    for (const other of els.filterChips) other.classList.toggle('active', other === chip);
    renderEvents();
  });
});

els.modalConfirmCheck.addEventListener('change', updateModalOk);
els.modalStatementCheck.addEventListener('change', updateModalOk);
els.modalCancel.addEventListener('click', closeConfirmModal);
els.modalOk.addEventListener('click', async () => {
  const action = state.pendingAction;
  if (!action) return;
  closeConfirmModal();
  await startAction(action, {
    confirm: true,
    acceptStatement: action === 'assign-submit' ? true : undefined,
  });
});

els.jobCancel.addEventListener('click', async () => {
  try {
    const data = await postJson('/api/jobs/cancel');
    renderJobView(data);
  } catch (error) {
    showJobError(error.message);
  }
});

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
  await pollJobs();
  setInterval(() => {
    if (state.overview?.supported !== false) loadOverview().catch(() => {});
  }, 5000);
  setInterval(pollJobs, 1500);
}

boot().catch((error) => showNote(`页面加载失败：${error.message}`));
