import { isAssignment, isEmptyGrade } from './assign.js';

const COURSE_LINK = /\/course\/view\.php\?id=(\d+)/i;

export function parseCourseLinks(links = []) {
  const seen = new Map();
  for (const link of links) {
    const href = String(link?.href ?? '');
    const match = href.match(COURSE_LINK);
    if (!match) continue;
    const id = match[1];
    if (seen.has(id)) continue;
    const title = String(link?.title ?? '').replace(/\s+/g, ' ').trim() || `Course ${id}`;
    seen.set(id, { id, title, url: href.split('&')[0] });
  }
  return [...seen.values()];
}

export function findSemesterForCourse({
  courseId,
  metas = [],
  defaultCourseId,
  defaultSemester,
}) {
  const id = String(courseId);
  const match = metas.find((meta) => String(meta?.courseId) === id && meta?.semester);
  if (match) return match.semester;
  if (id === String(defaultCourseId)) return defaultSemester ?? null;
  return null;
}

function scoreText(result) {
  if (!result) return '';
  const text = [result.check?.text, result.fill?.finalText].filter(Boolean).join('\n');
  const matches = text.match(/You got \d+ out of \d+ points/gi);
  if (matches?.length) return matches[matches.length - 1];
  const final = text.match(/Your result:\s*\d+\/\d+/i);
  return final ? final[0] : '';
}

function activityStatus(result, manifest) {
  if (!result) return 'pending';
  if (result.status === 'failed') return 'failed';
  if (result.status === 'skipped') return 'completed';
  if (result.status === 'ok' || result.status === 'incomplete') {
    if (manifest?.mode === 'submit' || result.completion === true) {
      return result.completion === false ? 'incomplete' : 'completed';
    }
    return 'dry-run';
  }
  return 'pending';
}

export function summarizeActivityTask({ activity, questions = [], answers = [], manifest = null, gradebookItem = null }) {
  const answersById = new Map(answers.map((answer) => [answer.questionId, answer]));
  const activityQuestions = questions.filter(
    (question) => String(question.activityId) === String(activity.id),
  );
  const answered = activityQuestions.filter((question) => answersById.has(question.id)).length;
  const invalid = activityQuestions.filter((question) => {
    const answer = answersById.get(question.id);
    return Boolean(answer?.flagged || answer?.flag === 'invalid-answer' || answer?.flag === 'invalid-key');
  }).length;
  const lowConfidence = activityQuestions.filter(
    (question) => answersById.get(question.id)?.flag === 'low-confidence-short-answer',
  ).length;
  const divergent = activityQuestions.filter(
    (question) => answersById.get(question.id)?.flag === 'divergent-review',
  ).length;

  const result = (manifest?.results ?? []).find(
    (entry) => String(entry.activityId) === String(activity.id),
  );
  const grade = gradebookItem && !isEmptyGrade(gradebookItem.grade) ? gradebookItem.grade : '';
  let status = activityStatus(result, manifest);
  if (status === 'pending' && grade) status = 'completed';
  const progressPercent =
    status === 'completed'
      ? 100
      : activityQuestions.length > 0
        ? Math.round((answered / activityQuestions.length) * 100)
        : 0;
  const progressLabel =
    activityQuestions.length > 0
      ? `已作答 ${answered}/${activityQuestions.length}`
      : status === 'completed'
        ? '已完成'
        : '无题目';

  return {
    progressPercent,
    progressLabel,
    id: `h5p:${activity.id}`,
    kind: 'h5p',
    activityId: String(activity.id),
    title: activity.title || `Activity ${activity.id}`,
    href: activity.href ?? '',
    libraries: activity.libraries ?? [],
    questions: activityQuestions.length,
    answered,
    invalid,
    lowConfidence,
    divergent,
    status,
    grade,
    score: scoreText(result),
    lastRun: manifest?.generatedAt ?? null,
    runMode: manifest?.mode ?? null,
    note: result?.reason ?? '',
  };
}

export function buildAssignmentTasks({ gradebookItems = [], resultsByCmid = {}, assignmentAnswers = {} }) {
  return gradebookItems
    .filter(isAssignment)
    .map((item) => {
      const cmid = String(item.cmid);
      const result = resultsByCmid[cmid] ?? null;
      const hasContent = Boolean(assignmentAnswers[cmid]);
      const hasGrade = !isEmptyGrade(item.grade);
      let status = 'pending';
      if (result) {
        if (result.status === 'submitted' || result.status === 'already-submitted') {
          status = hasGrade ? 'graded' : 'submitted';
        } else if (result.status === 'failed') status = 'failed';
        else if (result.status === 'dry-run') status = 'dry-run';
        else if (result.status === 'needs-statement') status = 'pending';
        else if (result.status === 'no-content') status = 'pending';
      } else if (hasGrade) {
        status = 'graded';
      }
      const progressPercent =
        status === 'graded' || status === 'submitted' || status === 'completed'
          ? 100
          : status === 'dry-run'
            ? 60
            : 0;
      const progressLabel =
        status === 'graded'
          ? '已批改'
          : status === 'submitted'
            ? '已提交待批改'
            : status === 'dry-run'
              ? '已预览，待提交'
              : status === 'failed'
                ? '失败'
                : hasContent
                  ? '已准备内容'
                  : '缺少作答内容';
      return {
        id: `assign:${cmid}`,
        kind: 'assignment',
        cmid,
        title: item.name || `Assignment ${cmid}`,
        href: item.href ?? '',
        status,
        grade: item.grade ?? '',
        hasContent,
        progressPercent,
        progressLabel,
        lastRun: result?.at ?? null,
        note: result?.reason ?? (hasContent ? '' : '缺少 data/assignments/answers.json 内容'),
      };
    });
}

export function summarizeTasks(tasks = []) {
  const counts = {};
  for (const task of tasks) counts[task.status] = (counts[task.status] ?? 0) + 1;
  const total = tasks.length;
  const submitted = counts.submitted ?? 0;
  const completed = (counts.completed ?? 0) + (counts.graded ?? 0) + submitted;
  return {
    total,
    completed,
    submitted,
    failed: counts.failed ?? 0,
    pending: (counts.pending ?? 0) + (counts['dry-run'] ?? 0) + (counts.incomplete ?? 0),
    dryRun: counts['dry-run'] ?? 0,
    incomplete: counts.incomplete ?? 0,
    progressPercent: total ? Math.round((completed / total) * 100) : 0,
  };
}

export function buildCourseOverview({
  course,
  semester,
  sections = [],
  assignment = null,
  assignmentAnswers = {},
  updatedAt = new Date().toISOString(),
}) {
  const gradebookByCmid = new Map(
    (assignment?.gradebookItems ?? []).map((item) => [String(item.cmid), item]),
  );
  const sectionViews = sections.map((entry) => {
    const payload = entry.payload ?? {};
    const questions = payload.questions ?? [];
    const activities = payload.activities ?? [];
    const answers = entry.answersPayload?.answers ?? [];
    const tasks = activities.map((activity) =>
      summarizeActivityTask({
        activity,
        questions,
        answers,
        manifest: entry.latestRun ?? null,
        gradebookItem: gradebookByCmid.get(String(activity.id)) ?? null,
      }),
    );
    return {
      slug: entry.slug,
      title: payload.section?.title ?? entry.slug,
      number: payload.section?.number ?? null,
      tasks,
    };
  });

  const assignmentTasks = assignment
    ? buildAssignmentTasks({
        gradebookItems: assignment.gradebookItems ?? [],
        resultsByCmid: assignment.resultsByCmid ?? {},
        assignmentAnswers,
      })
    : [];

  if (assignmentTasks.length > 0) {
    sectionViews.push({ slug: 'assignments', title: '作业（mod/assign）', number: null, tasks: assignmentTasks });
  }

  const tasks = sectionViews.flatMap((section) => section.tasks);
  return {
    course,
    semester,
    updatedAt,
    summary: summarizeTasks(tasks),
    sections: sectionViews,
    tasks,
  };
}
