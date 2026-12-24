export function buildPrompt(question, context = '') {
  const lines = [
    'Answer the course exercise using only the lesson context and the question constraints.',
    'Return a JSON object: {"values": ["..."], "rationale": "...", "confidence": 0.0-1.0}.',
    'For multiple-choice questions, return the full text of each correct option in values.',
    'For fill-in-the-blank questions, return one value per blank in order.',
  ];

  if (context) lines.push(`Lesson context:\n${context}`);
  lines.push(`Question type: ${question.type}`);
  lines.push(`Question: ${question.prompt}`);
  if (question.text) lines.push(`Text with blanks (___):\n${question.text}`);
  if (question.blanks?.length) lines.push(`Blank count: ${question.blanks.length}`);
  if (question.options?.length) {
    lines.push(`Options:\n${question.options.map((option, index) => `${index}. ${option.text}`).join('\n')}`);
  }
  if (question.wordBank?.length) lines.push(`Word bank: ${question.wordBank.join(', ')}`);

  return lines.join('\n\n');
}

function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function validateAnswer(question, answer) {
  const errors = [];
  const values = answer.values ?? [];

  if (question.blanks?.length) {
    if (values.length !== question.blanks.length) {
      errors.push(`expected ${question.blanks.length} values, got ${values.length}`);
    }

    const wordBank = question.wordBank?.length
      ? question.wordBank
      : question.blanks.map((blank) => blank.answer).filter(Boolean);
    if (wordBank.length > 0) {
      for (const value of values) {
        if (!wordBank.some((candidate) => normalizeText(candidate) === normalizeText(value))) {
          errors.push(`"${value}" is not in the word bank`);
        }
      }
    }

    for (const value of values) {
      const text = String(value ?? '').trim();
      if (!text) errors.push('blank value is empty');
      else if (text.length > 120) errors.push(`"${text.slice(0, 30)}..." is too long for a blank`);
    }
  }

  if (question.options?.length) {
    const optionTexts = question.options.map((option) => normalizeText(option.text));
    if (values.length === 0) errors.push('no option selected');
    for (const value of values) {
      if (!optionTexts.includes(normalizeText(value))) {
        errors.push(`"${value}" is not one of the options`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function answerFromKey(question) {
  if (question.items?.length) {
    return {
      questionId: question.id,
      type: question.type,
      values: question.items,
      source: 'answer-key',
      confidence: 1,
      rationale: 'H5P content exposes the correct order or word list',
      validation: { status: 'unchecked' },
    };
  }

  if (question.blanks?.length) {
    return {
      questionId: question.id,
      type: question.type,
      values: question.blanks.map((blank) => blank.answer),
      source: 'answer-key',
      confidence: 1,
      rationale: 'H5P content exposes the answer key',
      validation: { status: 'unchecked' },
    };
  }

  const correctOptions = (question.options ?? []).filter((option) => option.correct);
  if (correctOptions.length > 0) {
    return {
      questionId: question.id,
      type: question.type,
      values: correctOptions.map((option) => option.text),
      source: 'answer-key',
      confidence: 1,
      rationale: 'H5P content exposes the correct options',
      validation: { status: 'unchecked' },
    };
  }

  return null;
}

function normalizeValues(value) {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (value === undefined || value === null) return [];
  return [String(value)];
}

export function questionFingerprint(question) {
  return JSON.stringify({
    library: question.library ?? '',
    type: question.type ?? '',
    prompt: question.prompt ?? '',
    text: question.text ?? '',
    options: (question.options ?? []).map((option) => ({
      text: option.text,
      correct: Boolean(option.correct),
    })),
    blanks: (question.blanks ?? []).map((blank) => blank.answer ?? null),
  });
}

export class AnswerCache {
  constructor(entries = {}) {
    this.entries = { ...entries };
  }

  get(question) {
    return this.entries[questionFingerprint(question)] ?? null;
  }

  set(question, answer) {
    this.entries[questionFingerprint(question)] = answer;
    return this;
  }

  toJSON() {
    return this.entries;
  }
}

function isShortAnswer(question) {
  return question.type === 'short-answer' || question.type === 'essay';
}

function primaryAnswer(question, response) {
  return {
    questionId: question.id,
    type: question.type,
    values: normalizeValues(response.values ?? response.answer),
    source: 'primary',
    confidence: response.confidence ?? 0.5,
    rationale: response.rationale ?? '',
    validation: { status: 'unchecked' },
  };
}

export async function buildAnswers(
  questions,
  { primaryModel = null, context = '', cache = null } = {},
) {
  const answers = [];

  for (const question of questions) {
    if (question.answerKey) {
      const answer = answerFromKey(question);
      if (answer) {
        const validation = validateAnswer(question, answer);
        answer.validation = {
          ...validation,
          status: validation.valid ? 'key' : 'invalid-key',
        };
        if (!validation.valid) {
          answer.flagged = true;
          answer.flag = 'invalid-key';
        }
        answers.push(answer);
        continue;
      }
    }

    const cached = cache?.get(question);
    if (cached) {
      answers.push({ ...cached, questionId: question.id, cached: true });
      continue;
    }

    if (!primaryModel) {
      throw new Error(`question ${question.id} has no answer key and no primary model`);
    }

    let answer = primaryAnswer(question, await primaryModel({ question, context }));
    let validation = validateAnswer(question, answer);

    if (!validation.valid && !isShortAnswer(question)) {
      const retry = await primaryModel({
        question,
        context,
        attempt: 2,
        validationErrors: validation.errors,
      });
      answer = primaryAnswer(question, retry);
      const retryValidation = validateAnswer(question, answer);
      answer.validation = {
        ...retryValidation,
        status: retryValidation.valid ? 'repaired' : 'invalid',
        firstErrors: validation.errors,
      };
      if (!retryValidation.valid) {
        answer.flagged = true;
        answer.flag = 'invalid-answer';
      }
    } else {
      answer.validation = {
        ...validation,
        status: validation.valid ? 'valid' : 'invalid',
      };
      if (!validation.valid) {
        answer.flagged = true;
        answer.flag = 'invalid-answer';
      }
    }

    if (isShortAnswer(question)) {
      answer.lowConfidence = true;
      answer.flag = 'low-confidence-short-answer';
      answer.confidence = Math.min(answer.confidence ?? 0.5, 0.4);
    }

    if (!answer.flagged) cache?.set(question, answer);
    answers.push(answer);
  }

  return answers;
}
