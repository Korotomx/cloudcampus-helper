import { validateAnswer } from './answer.js';

function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function sameValues(question, left, right) {
  const first = (left ?? []).map(normalizeText);
  const second = (right ?? []).map(normalizeText);
  if (first.length !== second.length) return false;

  if (question.options?.length) {
    const firstSet = new Set(first);
    const secondSet = new Set(second);
    return firstSet.size === secondSet.size && [...firstSet].every((value) => secondSet.has(value));
  }

  return first.every((value, index) => value === second[index]);
}

function isShortAnswer(question) {
  return question.type === 'short-answer' || question.type === 'essay';
}

function normalizeValues(value) {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (value === undefined || value === null) return [];
  return [String(value)];
}

async function fallbackReview(question, answer, { primaryModel, context }) {
  try {
    const fallback = await primaryModel({
      question,
      context,
      mode: 'review-fallback',
      primaryAnswer: answer,
    });
    const agrees = sameValues(question, answer.values, fallback.values);
    answer.review = {
      agrees,
      independentValues: fallback.values ?? [],
      rationale: fallback.rationale ?? '',
      independent: false,
      status: agrees ? 'fallback-agreed' : 'fallback-divergent',
      note: 'no independent opinion',
    };
    if (!agrees) {
      answer.flagged = true;
      answer.flag = 'divergent-review';
    }
  } catch {
    answer.review = {
      independent: false,
      status: 'unavailable',
      note: 'no independent opinion',
    };
  }
  return answer;
}

function writeBackReview(cache, question, answer) {
  if (!cache) return;
  const entry = { ...answer };
  delete entry.cached;
  cache.set(question, entry);
}

export async function reviewAnswers(
  questions,
  answers,
  { reviewer, primaryModel, context = '', cache = null } = {},
) {
  const answersById = new Map(answers.map((answer) => [answer.questionId, answer]));
  const results = [];

  for (const question of questions) {
    const answer = answersById.get(question.id);
    if (!answer) continue;

    if (answer.source === 'answer-key' || isShortAnswer(question)) {
      results.push(answer);
      continue;
    }

    if (answer.cached && answer.review) {
      results.push(answer);
      continue;
    }

    const writeBack = cache && answer.cached && !answer.review;

    let independent;
    try {
      independent = await reviewer({ question, primaryAnswer: answer });
    } catch {
      const fallback = await fallbackReview(question, answer, { primaryModel, context });
      if (writeBack) writeBackReview(cache, question, fallback);
      results.push(fallback);
      continue;
    }

    const agrees = sameValues(question, answer.values, independent.values);
    answer.review = {
      agrees,
      independentValues: independent.values ?? [],
      rationale: independent.rationale ?? '',
      independent: true,
      status: agrees ? 'agreed' : 'divergent',
    };

    if (!agrees) {
      const reconciled = await primaryModel({
        question,
        context,
        reviewerAnswer: independent,
        primaryAnswer: answer,
        attempt: 'reconcile',
      });
      const values = normalizeValues(reconciled.values ?? reconciled.answer);
      const validation = validateAnswer(question, { values });
      answer.values = values;
      answer.rationale = reconciled.rationale ?? answer.rationale;
      answer.validation = {
        ...validation,
        status: validation.valid ? 'reconciled' : 'invalid',
      };
      const reconciledAgrees = sameValues(question, values, independent.values);
      answer.review = {
        ...answer.review,
        status: reconciledAgrees ? 'reconciled' : 'divergent',
      };
      if (!reconciledAgrees || !validation.valid) {
        answer.flagged = true;
        answer.flag = 'divergent-review';
      }
    }

    if (writeBack) writeBackReview(cache, question, answer);
    results.push(answer);
  }

  return results;
}

export function buildReviewPrompt(question, primaryAnswer) {
  const lines = [
    'You are an independent reviewer. Answer the exercise yourself, then compare with the primary answer.',
    'Return a JSON object: {"values": ["..."], "rationale": "...", "confidence": 0.0-1.0}.',
    'For multiple-choice questions, return the full text of each correct option.',
    'For fill-in-the-blank questions, return one value per blank in order.',
    `Question type: ${question.type}`,
    `Question: ${question.prompt}`,
  ];

  if (question.text) lines.push(`Text with blanks (___):\n${question.text}`);
  if (question.blanks?.length) lines.push(`Blank count: ${question.blanks.length}`);
  if (question.options?.length) {
    lines.push(`Options:\n${question.options.map((option, index) => `${index}. ${option.text}`).join('\n')}`);
  }
  if (question.wordBank?.length) lines.push(`Word bank: ${question.wordBank.join(', ')}`);
  lines.push(`Primary answer: ${JSON.stringify(primaryAnswer.values ?? [])}`);

  return lines.join('\n\n');
}
