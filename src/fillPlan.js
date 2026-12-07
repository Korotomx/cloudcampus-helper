export function buildFillPlan(questions, answers) {
  const questionsById = new Map(questions.map((question) => [question.id, question]));
  const plans = new Map();

  for (const answer of answers) {
    const question = questionsById.get(answer.questionId);
    if (!question) continue;

    const activityId = question.activityId ?? question.id.split(':')[0];
    if (!plans.has(activityId)) {
      plans.set(activityId, {
        activityId,
        activityTitle: question.activityTitle ?? '',
        questions: [],
      });
    }
    plans.get(activityId).questions.push({ question, answer });
  }

  return [...plans.values()];
}

export function shouldSkipActivity(completionInfo, force = false) {
  return !force && completionInfo?.complete === true;
}

export function detectCompletion(text = '') {
  const normalized = String(text).toLowerCase();
  if (!normalized.trim()) return null;
  if (/not completed|not complete|incomplete/.test(normalized)) return false;
  if (/\bdone\b|completed|\bcomplete\b/.test(normalized)) return true;
  return null;
}
