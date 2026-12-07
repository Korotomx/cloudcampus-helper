import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectText,
  extractQuestions,
  parseMarkedText,
  selectSection,
  sectionSlug,
  unsupportedLibraries,
} from '../src/extract.js';

test('parseMarkedText replaces star-marked words with blanks and keeps answers', () => {
  const parsed = parseMarkedText('A *layer* is a sheet.\nAn *element* is basic.');

  assert.equal(parsed.text, 'A ___ is a sheet.\nAn ___ is basic.');
  assert.deepEqual(
    parsed.blanks.map((blank) => blank.answer),
    ['layer', 'element'],
  );
});

test('parseMarkedText strips markup inside answer markers', () => {
  const parsed = parseMarkedText(
    'A * <strong>layer</strong> * is thin. A * <strong>withstand*</strong> strong.',
  );

  assert.equal(parsed.text, 'A ___ is thin. A ___ strong.');
  assert.deepEqual(
    parsed.blanks.map((blank) => blank.answer),
    ['layer', 'withstand'],
  );
});

test('extractQuestions turns a DragText activity into one question with blanks', () => {
  const entry = {
    library: 'H5P.DragText 1.10',
    content: {
      taskDescription: '<p>Match the word with its meaning</p>',
      textField: 'A thin sheet is a *layer*.\nA basic substance is an *element*.',
    },
  };

  const questions = extractQuestions(entry, {
    activityId: 'activity-1',
    activityTitle: 'Vocabulary',
    sectionTitle: 'Week 1',
  });

  assert.equal(questions.length, 1);
  assert.equal(questions[0].type, 'drag-text');
  assert.equal(questions[0].prompt, 'Match the word with its meaning');
  assert.equal(questions[0].text, 'A thin sheet is a ___.\nA basic substance is an ___.');
  assert.deepEqual(
    questions[0].blanks.map((blank) => blank.answer),
    ['layer', 'element'],
  );
  assert.deepEqual(questions[0].wordBank, ['layer', 'element']);
  assert.equal(questions[0].answerKey, true);
});

test('extractQuestions turns a Blanks activity into one question per item', () => {
  const entry = {
    library: 'H5P.Blanks 1.14',
    content: {
      text: 'Fill in the missing words',
      questions: [
        '<p>We did an *analysis* of sources.</p>',
        '<p>The teacher asked for an *evaluation*.</p>',
      ],
    },
  };

  const questions = extractQuestions(entry, {
    activityId: 'activity-2',
    activityTitle: 'Fill in',
    sectionTitle: 'Week 1',
  });

  assert.equal(questions.length, 2);
  assert.equal(questions[0].type, 'blanks');
  assert.equal(questions[0].taskDescription, 'Fill in the missing words');
  assert.equal(questions[0].prompt, 'We did an ___ of sources.');
  assert.equal(questions[0].blanks[0].answer, 'analysis');
  assert.equal(questions[1].blanks[0].answer, 'evaluation');
});

test('extractQuestions turns TrueFalse into options with the correct flag', () => {
  const entry = {
    library: 'H5P.TrueFalse 1.8',
    content: { question: '<p>Referencing is optional.</p>', correct: 'false' },
  };

  const [question] = extractQuestions(entry, { activityId: 'activity-3' });

  assert.equal(question.type, 'true-false');
  assert.equal(question.prompt, 'Referencing is optional.');
  assert.deepEqual(
    question.options.map((option) => [option.text, option.correct]),
    [
      ['True', false],
      ['False', true],
    ],
  );
  assert.equal(question.answerKey, true);
});

test('extractQuestions turns MultiChoice answers into options', () => {
  const entry = {
    library: 'H5P.MultiChoice 1.16',
    content: {
      question: '<p>Why cite sources?</p>',
      behaviour: { type: 'single' },
      answers: [
        { text: '<div>To show where ideas come from</div>', correct: true },
        { text: '<div>To pad the word count</div>', correct: false },
      ],
    },
  };

  const [question] = extractQuestions(entry, { activityId: 'activity-4' });

  assert.equal(question.type, 'multi-choice');
  assert.equal(question.multiple, false);
  assert.deepEqual(
    question.options.map((option) => [option.text, option.correct]),
    [
      ['To show where ideas come from', true],
      ['To pad the word count', false],
    ],
  );
  assert.equal(question.answerKey, true);
});

test('extractQuestions recurses through a QuestionSet', () => {
  const entry = {
    library: 'H5P.QuestionSet 1.20',
    content: {
      questions: [
        { library: 'H5P.TrueFalse 1.8', params: { question: '<p>Statement A</p>', correct: 'true' } },
        {
          library: 'H5P.MultiChoice 1.16',
          params: {
            question: '<p>Question B</p>',
            behaviour: { type: 'single' },
            answers: [
              { text: '<div>Right</div>', correct: true },
              { text: '<div>Wrong</div>', correct: false },
            ],
          },
        },
      ],
    },
  };

  const questions = extractQuestions(entry, { activityId: 'activity-5' });

  assert.equal(questions.length, 2);
  assert.deepEqual(
    questions.map((question) => question.type),
    ['true-false', 'multi-choice'],
  );
  assert.notEqual(questions[0].id, questions[1].id);
});

test('extractQuestions recurses through InteractiveBook chapters and Columns', () => {
  const entry = {
    library: 'H5P.InteractiveBook 1.9',
    content: {
      chapters: [
        {
          library: 'H5P.Column 1.17',
          params: {
            content: [
              {
                content: { library: 'H5P.AdvancedText 1.1', params: { text: '<p>Lesson text</p>' } },
                useSeparator: 'auto',
              },
              {
                content: {
                  library: 'H5P.DragText 1.10',
                  params: { taskDescription: '<p>Match</p>', textField: 'A *layer* is thin.' },
                },
              },
            ],
          },
        },
        {
          library: 'H5P.Column 1.17',
          params: {
            content: [
              {
                content: {
                  library: 'H5P.Blanks 1.14',
                  params: { text: 'Fill in', questions: ['An *element* is basic.'] },
                },
              },
            ],
          },
        },
      ],
    },
  };

  const questions = extractQuestions(entry, { activityId: 'activity-6' });

  assert.equal(questions.length, 2);
  assert.deepEqual(
    questions.map((question) => question.type),
    ['drag-text', 'blanks'],
  );
  assert.match(questions[0].id, /ch0/);
  assert.match(questions[1].id, /ch1/);
});

test('collectText gathers lesson text and vocabulary from nested content', () => {
  const entry = {
    library: 'H5P.InteractiveBook 1.9',
    content: {
      chapters: [
        {
          library: 'H5P.Column 1.17',
          params: {
            content: [
              {
                content: {
                  library: 'H5P.AdvancedText 1.1',
                  params: { text: '<p>Gathering ideas helps.</p>' },
                },
              },
              {
                content: {
                  library: 'H5P.DragText 1.10',
                  params: { taskDescription: '<p>Match</p>', textField: 'A *layer* is thin.' },
                },
              },
            ],
          },
        },
      ],
    },
  };

  const texts = collectText(entry);

  assert.ok(texts.some((text) => text.includes('Gathering ideas')));
  assert.ok(texts.some((text) => text.includes('layer')));
});

test('selectSection matches by section number and title, and sectionSlug is filesystem-safe', () => {
  const weeks = [
    { index: 0, number: '0', title: 'Introduction Lesson' },
    { index: 1, number: '1', title: 'RW: Understanding Academic Paragraphs' },
  ];

  assert.equal(selectSection(weeks, '1').title, 'RW: Understanding Academic Paragraphs');
  assert.equal(selectSection(weeks, 'understanding').title, 'RW: Understanding Academic Paragraphs');
  assert.equal(selectSection(weeks, '9'), null);
  assert.equal(sectionSlug(weeks[1]), '01-rw-understanding-academic-paragraphs');
});

test('unsupportedLibraries reports unknown question content but ignores passive content', () => {
  const entry = {
    library: 'H5P.InteractiveBook 1.9',
    content: {
      chapters: [
        {
          library: 'H5P.Column 1.17',
          params: {
            content: [
              {
                content: {
                  library: 'H5P.AdvancedText 1.1',
                  params: { text: '<p>Lesson text</p>' },
                },
              },
              {
                content: {
                  library: 'H5P.CoursePresentation 1.25',
                  params: {},
                },
              },
            ],
          },
        },
      ],
    },
  };

  assert.deepEqual(unsupportedLibraries(entry), ['H5P.CoursePresentation 1.25']);
});

test('extractQuestions handles SortParagraphs, Flashcards, Essay, and FindTheWords', () => {
  const sort = extractQuestions(
    {
      library: 'H5P.SortParagraphs 0.11',
      content: { taskDescription: '<p>Sort</p>', paragraphs: ['<p>First</p>', '<p>Second</p>'] },
    },
    { activityId: 'sort' },
  );
  assert.equal(sort[0].type, 'sort-paragraphs');
  assert.deepEqual(sort[0].items, ['First', 'Second']);
  assert.equal(sort[0].answerKey, true);

  const cards = extractQuestions(
    {
      library: 'H5P.Flashcards 1.7',
      content: { cards: [{ text: 'A clue', answer: 'An answer' }] },
    },
    { activityId: 'cards' },
  );
  assert.equal(cards[0].type, 'flashcards');
  assert.equal(cards[0].prompt, 'A clue');
  assert.equal(cards[0].blanks[0].answer, 'An answer');

  const essay = extractQuestions(
    {
      library: 'H5P.Essay 1.5',
      content: { taskDescription: '<p>Rewrite this sentence.</p>' },
    },
    { activityId: 'essay' },
  );
  assert.equal(essay[0].type, 'essay');
  assert.equal(essay[0].answerKey, false);

  const words = extractQuestions(
    {
      library: 'H5P.FindTheWords 1.4',
      content: { taskDescription: 'Find the words', wordList: 'layer,element' },
    },
    { activityId: 'words' },
  );
  assert.equal(words[0].type, 'find-the-words');
  assert.deepEqual(words[0].items, ['layer', 'element']);
  assert.equal(words[0].answerKey, true);
});

test('extractQuestions turns SingleChoiceSet choices into single-choice questions', () => {
  const entry = {
    library: 'H5P.SingleChoiceSet 1.11',
    content: {
      choices: [
        {
          question: '<p>Summer is great.</p>',
          answers: ['<p>Poor sentence</p>', '<p>Good</p>'],
        },
        {
          question: '<p>Dogs are loyal animals.</p>',
          answers: ['<p>Good</p>', '<p>Poor</p>'],
        },
      ],
    },
  };

  const questions = extractQuestions(entry, { activityId: 'activity-7' });

  assert.equal(questions.length, 2);
  assert.equal(questions[0].type, 'single-choice');
  assert.equal(questions[0].prompt, 'Summer is great.');
  assert.deepEqual(
    questions[0].options.map((option) => [option.text, option.correct]),
    [
      ['Poor sentence', true],
      ['Good', false],
    ],
  );
  assert.equal(questions[0].answerKey, true);
});

test('extractQuestions recurses through Accordion panels', () => {
  const entry = {
    library: 'H5P.Accordion 1.0',
    content: {
      panels: [
        {
          title: 'Why it matters',
          content: {
            library: 'H5P.AdvancedText 1.1',
            params: { text: '<p>Gives the paragraph focus.</p>' },
          },
        },
        {
          title: 'Check',
          content: {
            library: 'H5P.Blanks 1.14',
            params: { text: 'Fill in', questions: ['An *element* is basic.'] },
          },
        },
      ],
    },
  };

  const questions = extractQuestions(entry, { activityId: 'activity-8' });

  assert.equal(questions.length, 1);
  assert.equal(questions[0].type, 'blanks');
  assert.equal(questions[0].blanks[0].answer, 'element');
});
