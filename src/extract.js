export function stripHtml(value = '') {
  return String(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function questionBase(entry, meta, path) {
  return {
    id: `${meta.activityId ?? 'activity'}:${path}`,
    sectionTitle: meta.sectionTitle ?? '',
    activityId: meta.activityId ?? null,
    activityTitle: meta.activityTitle ?? '',
    library: entry.library ?? '',
    path,
  };
}

function fromDragText(content, entry, meta, path) {
  const parsed = parseMarkedText(content.textField ?? '');
  return {
    ...questionBase(entry, meta, path),
    type: 'drag-text',
    taskDescription: stripHtml(content.taskDescription ?? ''),
    prompt: stripHtml(content.taskDescription ?? ''),
    rawPrompt: content.textField ?? '',
    text: parsed.text,
    blanks: parsed.blanks,
    wordBank: parsed.blanks.map((blank) => blank.answer),
    answerKey: parsed.blanks.length > 0,
  };
}

function fromBlanks(content, entry, meta, path) {
  return (content.questions ?? []).map((question, index) => {
    const parsed = parseMarkedText(question);
    return {
      ...questionBase(entry, meta, `${path}:q${index}`),
      type: 'blanks',
      taskDescription: stripHtml(content.text ?? ''),
      prompt: stripHtml(parsed.text),
      rawPrompt: question,
      text: parsed.text,
      blanks: parsed.blanks,
      wordBank: parsed.blanks.map((blank) => blank.answer),
      answerKey: parsed.blanks.length > 0,
    };
  });
}

function fromTrueFalse(content, entry, meta, path) {
  const correctTrue = content.correct === true || String(content.correct).toLowerCase() === 'true';
  const correctFalse = content.correct === false || String(content.correct).toLowerCase() === 'false';
  return {
    ...questionBase(entry, meta, path),
    type: 'true-false',
    prompt: stripHtml(content.question ?? ''),
    rawPrompt: content.question ?? '',
    options: [
      { text: 'True', correct: correctTrue },
      { text: 'False', correct: correctFalse },
    ],
    answerKey: correctTrue || correctFalse,
  };
}

function fromMultiChoice(content, entry, meta, path) {
  const options = (content.answers ?? []).map((answer) => ({
    text: stripHtml(answer.text ?? ''),
    correct: Boolean(answer.correct),
  }));
  return {
    ...questionBase(entry, meta, path),
    type: 'multi-choice',
    prompt: stripHtml(content.question ?? ''),
    rawPrompt: content.question ?? '',
    options,
    multiple: content.behaviour?.type === 'multi',
    answerKey: options.some((option) => option.correct),
  };
}

function fromSingleChoiceSet(content, entry, meta, path) {
  return (content.choices ?? []).map((choice, index) => {
    const options = (choice.answers ?? []).map((answer, answerIndex) => ({
      text: stripHtml(answer),
      correct: answerIndex === 0,
    }));
    return {
      ...questionBase(entry, meta, `${path}:q${index}`),
      type: 'single-choice',
      prompt: stripHtml(choice.question ?? ''),
      rawPrompt: choice.question ?? '',
      options,
      multiple: false,
      answerKey: options.length > 0,
    };
  });
}

function fromAccordion(content, meta, path) {
  return (content.panels ?? []).flatMap((panel, index) => {
    const child = panel.content;
    if (!child) return [];
    return extractQuestions(
      { library: child.library, content: child.params ?? {} },
      meta,
      `${path}:p${index}`,
    );
  });
}

function fromColumn(content, meta, path) {
  return (content.content ?? []).flatMap((item, index) => {
    const child = item.content;
    if (!child) return [];
    return extractQuestions(
      { library: child.library, content: child.params ?? {} },
      meta,
      `${path}:i${index}`,
    );
  });
}

function fromInteractiveBook(content, meta, path) {
  return (content.chapters ?? []).flatMap((chapter, index) =>
    extractQuestions(
      { library: chapter.library, content: chapter.params ?? {} },
      meta,
      `${path}:ch${index}`,
    ),
  );
}

function fromQuestionSet(content, meta, path) {
  return (content.questions ?? []).flatMap((question, index) =>
    extractQuestions(
      { library: question.library, content: question.params ?? {} },
      meta,
      `${path}:q${index}`,
    ),
  );
}

function fromSortParagraphs(content, entry, meta, path) {
  const items = (content.paragraphs ?? []).map((paragraph) => stripHtml(paragraph));
  return [
    {
      ...questionBase(entry, meta, path),
      type: 'sort-paragraphs',
      prompt: stripHtml(content.taskDescription ?? ''),
      rawPrompt: content.taskDescription ?? '',
      items,
      answerKey: items.length > 0,
    },
  ];
}

function fromFlashcards(content, entry, meta, path) {
  return (content.cards ?? []).map((card, index) => ({
    ...questionBase(entry, meta, `${path}:card${index}`),
    type: 'flashcards',
    prompt: stripHtml(card.text ?? ''),
    rawPrompt: card.text ?? '',
    blanks: [{ index: 0, answer: String(card.answer ?? '').trim() }],
    wordBank: [],
    answerKey: Boolean(card.answer),
  }));
}

function fromEssay(content, entry, meta, path) {
  return [
    {
      ...questionBase(entry, meta, path),
      type: 'essay',
      prompt: stripHtml(content.taskDescription ?? ''),
      rawPrompt: content.taskDescription ?? '',
      answerKey: false,
    },
  ];
}

function fromFindTheWords(content, entry, meta, path) {
  const items = String(content.wordList ?? '')
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean);
  return [
    {
      ...questionBase(entry, meta, path),
      type: 'find-the-words',
      prompt: stripHtml(content.taskDescription ?? ''),
      rawPrompt: content.taskDescription ?? '',
      items,
      answerKey: items.length > 0,
    },
  ];
}

export function extractQuestions(entry, meta = {}, path = 'root') {
  const library = entry?.library ?? '';
  const content = entry?.content ?? {};

  if (library.startsWith('H5P.DragText')) {
    return [fromDragText(content, entry, meta, path)];
  }
  if (library.startsWith('H5P.Blanks')) {
    return fromBlanks(content, entry, meta, path);
  }
  if (library.startsWith('H5P.TrueFalse')) {
    return [fromTrueFalse(content, entry, meta, path)];
  }
  if (library.startsWith('H5P.MultiChoice')) {
    return [fromMultiChoice(content, entry, meta, path)];
  }
  if (library.startsWith('H5P.QuestionSet')) {
    return fromQuestionSet(content, meta, path);
  }
  if (library.startsWith('H5P.InteractiveBook')) {
    return fromInteractiveBook(content, meta, path);
  }
  if (library.startsWith('H5P.Column')) {
    return fromColumn(content, meta, path);
  }
  if (library.startsWith('H5P.Accordion')) {
    return fromAccordion(content, meta, path);
  }
  if (library.startsWith('H5P.SingleChoiceSet')) {
    return fromSingleChoiceSet(content, entry, meta, path);
  }
  if (library.startsWith('H5P.SortParagraphs')) {
    return fromSortParagraphs(content, entry, meta, path);
  }
  if (library.startsWith('H5P.Flashcards')) {
    return fromFlashcards(content, entry, meta, path);
  }
  if (library.startsWith('H5P.Essay')) {
    return fromEssay(content, entry, meta, path);
  }
  if (library.startsWith('H5P.FindTheWords')) {
    return fromFindTheWords(content, entry, meta, path);
  }
  return [];
}

function pushText(out, value) {
  const text = stripHtml(value ?? '');
  if (text) out.push(text);
}

function walkText(library, content, out) {
  if (!content || typeof content !== 'object') return;

  if (library.startsWith('H5P.InteractiveBook')) {
    for (const chapter of content.chapters ?? []) {
      walkText(chapter.library ?? '', chapter.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.Column')) {
    for (const item of content.content ?? []) {
      if (item.content) walkText(item.content.library ?? '', item.content.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.QuestionSet')) {
    for (const question of content.questions ?? []) {
      walkText(question.library ?? '', question.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.Accordion')) {
    for (const panel of content.panels ?? []) {
      pushText(out, panel.title);
      if (panel.content) walkText(panel.content.library ?? '', panel.content.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.SingleChoiceSet')) {
    for (const choice of content.choices ?? []) {
      pushText(out, choice.question);
      for (const answer of choice.answers ?? []) pushText(out, answer);
    }
    return;
  }
  if (library.startsWith('H5P.DragText')) {
    pushText(out, content.taskDescription);
    pushText(out, content.textField);
    return;
  }
  if (library.startsWith('H5P.Blanks')) {
    pushText(out, content.text);
    for (const question of content.questions ?? []) pushText(out, question);
    return;
  }
  if (library.startsWith('H5P.TrueFalse') || library.startsWith('H5P.MultiChoice')) {
    pushText(out, content.question);
    for (const answer of content.answers ?? []) pushText(out, answer.text);
    return;
  }
  if (library.startsWith('H5P.AdvancedText')) {
    pushText(out, content.text);
    return;
  }
  if (library.startsWith('H5P.SortParagraphs')) {
    pushText(out, content.taskDescription);
    for (const paragraph of content.paragraphs ?? []) pushText(out, paragraph);
    return;
  }
  if (library.startsWith('H5P.Flashcards')) {
    for (const card of content.cards ?? []) {
      pushText(out, card.text);
      pushText(out, card.answer);
    }
    return;
  }
  if (library.startsWith('H5P.Essay')) {
    pushText(out, content.taskDescription);
    return;
  }
  if (library.startsWith('H5P.FindTheWords')) {
    pushText(out, content.taskDescription);
    pushText(out, content.wordList);
    return;
  }
  if (typeof content.text === 'string') pushText(out, content.text);
}

const QUESTION_LIBRARIES = [
  'H5P.DragText',
  'H5P.Blanks',
  'H5P.TrueFalse',
  'H5P.MultiChoice',
  'H5P.SingleChoiceSet',
  'H5P.SortParagraphs',
  'H5P.Flashcards',
  'H5P.Essay',
  'H5P.FindTheWords',
];
const CONTAINER_LIBRARIES = [
  'H5P.QuestionSet',
  'H5P.InteractiveBook',
  'H5P.Column',
  'H5P.Accordion',
];
const PASSIVE_LIBRARIES = [
  'H5P.AdvancedText',
  'H5P.Image',
  'H5P.Video',
  'H5P.Audio',
  'H5P.Text',
  'H5P.Table',
  'H5P.Link',
];
const KNOWN_LIBRARIES = [...QUESTION_LIBRARIES, ...CONTAINER_LIBRARIES, ...PASSIVE_LIBRARIES];

function walkLibraries(library, content, out) {
  if (library) out.add(library);
  if (!content || typeof content !== 'object') return;

  if (library.startsWith('H5P.InteractiveBook')) {
    for (const chapter of content.chapters ?? []) {
      walkLibraries(chapter.library ?? '', chapter.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.Column')) {
    for (const item of content.content ?? []) {
      if (item.content) walkLibraries(item.content.library ?? '', item.content.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.QuestionSet')) {
    for (const question of content.questions ?? []) {
      walkLibraries(question.library ?? '', question.params ?? {}, out);
    }
    return;
  }
  if (library.startsWith('H5P.Accordion')) {
    for (const panel of content.panels ?? []) {
      if (panel.content) walkLibraries(panel.content.library ?? '', panel.content.params ?? {}, out);
    }
  }
}

export function collectLibraries(entry) {
  const out = new Set();
  walkLibraries(entry?.library ?? '', entry?.content ?? {}, out);
  return [...out];
}

export function isKnownLibrary(library) {
  return KNOWN_LIBRARIES.some((prefix) => library.startsWith(prefix));
}

export function unsupportedLibraries(entry) {
  return collectLibraries(entry).filter((library) => !isKnownLibrary(library));
}

export function selectSection(weeks, selector) {
  if (selector === undefined || selector === null || selector === '') return null;
  const value = String(selector).trim();

  if (/^\d+$/.test(value)) {
    return weeks.find((week) => String(week.number ?? week.index) === value) ?? null;
  }

  const needle = value.toLowerCase();
  return weeks.find((week) => (week.title ?? '').toLowerCase().includes(needle)) ?? null;
}

export function sectionSlug(section) {
  const number = String(section.number ?? section.index ?? 0).padStart(2, '0');
  const slug = String(section.title ?? 'section')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${number}-${slug}`;
}

export function collectText(entry) {
  const out = [];
  walkText(entry?.library ?? '', entry?.content ?? {}, out);
  return [...new Set(out)];
}

export function parseMarkedText(value = '') {
  const text = String(value);
  const blanks = [];
  const output = text.replace(/\*([^*]+)\*/g, (match, answer) => {
    blanks.push({ index: blanks.length, answer: stripHtml(answer).trim() });
    return '___';
  });

  return { text: stripHtml(output), blanks };
}
