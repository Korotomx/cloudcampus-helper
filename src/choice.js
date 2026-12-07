export function normalizePrompt(value = '') {
  return String(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function matchQuestionByPrompt(questions, prompt, usedIds = new Set()) {
  const needle = normalizePrompt(prompt);
  if (!needle) return null;

  return (
    questions.find((question) => {
      if (usedIds.has(question.id)) return false;
      const candidate = normalizePrompt(question.prompt);
      return (
        candidate === needle ||
        candidate.startsWith(needle.slice(0, 60)) ||
        needle.startsWith(candidate.slice(0, 60))
      );
    }) ?? null
  );
}

export function matchOptionIndices(values = [], optionTexts = []) {
  const wanted = new Set(values.map((value) => normalizePrompt(value)));
  return optionTexts
    .map((text, index) => (wanted.has(normalizePrompt(text)) ? index : -1))
    .filter((index) => index >= 0);
}
