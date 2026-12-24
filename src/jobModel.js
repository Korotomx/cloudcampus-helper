export const JOB_ACTIONS = {
  login: {
    command: ['login'],
    headless: false,
    label: '登录 Moodle',
    dangerous: false,
  },
  extract: {
    command: ['extract', '--all'],
    headless: true,
    label: '抓取课程内容',
    dangerous: false,
  },
  solve: {
    command: ['solve', '--all'],
    headless: true,
    label: '生成答案',
    dangerous: false,
  },
  'run-dry': {
    command: ['run', '--all', '--only-incomplete'],
    headless: true,
    label: '预览填写（dry-run，不提交）',
    dangerous: false,
  },
  'run-submit': {
    command: ['run', '--all', '--only-incomplete', '--submit'],
    headless: true,
    label: '提交 H5P',
    dangerous: true,
  },
  'assign-verify': {
    command: ['assign', '--verify'],
    headless: true,
    label: '检查作业提交状态',
    dangerous: false,
  },
  'assign-dry': {
    command: ['assign'],
    headless: true,
    label: '作业预览（dry-run，不提交）',
    dangerous: false,
  },
  'assign-submit': {
    command: ['assign', '--submit', '--accept-statement'],
    headless: true,
    label: '提交作业',
    dangerous: true,
  },
};

export function isSimpleName(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);
}

export function resolveJobSemester({ courseId, semester, config }) {
  if (semester !== undefined && semester !== null && semester !== '') {
    if (!isSimpleName(semester)) throw new Error('semester 只能包含字母、数字、点、下划线和短横线');
    return semester;
  }
  const id = String(courseId);
  if (id === String(config.courseId)) return config.semester ?? 'unknown-semester';
  return `${config.semester ?? 'unknown-semester'}-${id}`;
}

export function buildJobRequest(input = {}, config = {}) {
  const def = JOB_ACTIONS[input.action];
  if (!def) throw new Error(`未知操作：${input.action ?? ''}`);

  const rawCourseId = input.courseId ?? config.courseId;
  const courseId = Number(rawCourseId);
  if (!Number.isInteger(courseId) || courseId <= 0) {
    throw new Error('courseId 必须是正整数');
  }

  if (def.dangerous && input.confirm !== true) {
    throw new Error('提交类操作需要显式确认');
  }
  if (input.action === 'assign-submit' && input.acceptStatement !== true) {
    throw new Error('提交作业需要明确接受提交声明');
  }

  const semester = resolveJobSemester({ courseId, semester: input.semester, config });
  const args = ['src/cli.js', ...def.command, '--course', String(courseId), '--semester', semester];
  if (def.headless) args.push('--headless');

  return {
    action: input.action,
    label: def.label,
    dangerous: def.dangerous,
    args,
    courseId: String(courseId),
    semester,
  };
}
