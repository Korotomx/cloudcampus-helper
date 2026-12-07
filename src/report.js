export function summarizeAnswers(answers = []) {
  return {
    total: answers.length,
    key: answers.filter((answer) => answer.source === 'answer-key').length,
    primary: answers.filter((answer) => answer.source === 'primary').length,
    cached: answers.filter((answer) => answer.cached).length,
    divergent: answers.filter((answer) => answer.flag === 'divergent-review').length,
    lowConfidence: answers.filter((answer) => answer.flag === 'low-confidence-short-answer').length,
    invalid: answers.filter(
      (answer) => answer.flag === 'invalid-answer' || answer.flag === 'invalid-key',
    ).length,
  };
}

export function formatDuration(ms = 0) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function fillSummary(fill = {}) {
  if (fill.type === 'blanks') return `blanks ${fill.filled}/${fill.expected}`;
  if (fill.type === 'drag-text') return `drag ${fill.filled}/${fill.expected}`;
  if (fill.type === 'interactive-book') return `sets ${fill.completedSets ?? 0}`;
  if (fill.type === 'question-set') {
    const answered = fill.answered ?? [];
    return `questions ${answered.filter((entry) => entry.filled).length}/${answered.length}`;
  }
  if (fill.type === 'choice') {
    const answered = fill.answered ?? [];
    return `choices ${answered.filter((entry) => entry.filled).length}/${answered.length}`;
  }
  if (fill.type === 'single-choice-set') return `sets ${fill.completed}/${fill.sets}`;
  return fill.type ?? 'n/a';
}

function scoreText(result) {
  const text = [result.check?.text, result.fill?.finalText].filter(Boolean).join('\n');
  const matches = text.match(/You got \d+ out of \d+ points/gi);
  if (matches?.length) return matches[matches.length - 1];
  const final = text.match(/Your result:\s*\d+\/\d+/i);
  return final ? final[0] : '';
}

export function buildReportMarkdown({
  section,
  mode,
  startedAt,
  elapsedMs,
  results = [],
  answerSummary = {},
}) {
  const lines = [];
  lines.push(`# Run report — ${section?.title ?? 'Section'}`, '');
  lines.push(`- Mode: ${mode}`);
  lines.push(`- Started: ${startedAt}`);
  lines.push(`- Duration: ${formatDuration(elapsedMs)}`);
  const counts = results.reduce((accumulator, result) => {
    accumulator[result.status] = (accumulator[result.status] ?? 0) + 1;
    return accumulator;
  }, {});
  lines.push(
    `- Activities: ${results.length} (${Object.entries(counts).map(([key, value]) => `${key} ${value}`).join(', ')})`,
  );
  lines.push(
    `- Answers: ${answerSummary.total ?? 0} (key ${answerSummary.key ?? 0}, primary ${answerSummary.primary ?? 0}, cached ${answerSummary.cached ?? 0})`,
  );
  lines.push(
    `- Model calls: primary ${answerSummary.primary ?? 0}, cached ${answerSummary.cached ?? 0} (token usage not tracked)`,
  );

  lines.push('', '## Activities', '', '| Activity | Status | Completion | Fill | Notes |', '|---|---|---|---|---|');
  for (const result of results) {
    const completion =
      result.completion === true
        ? 'complete'
        : result.completion === false
          ? 'incomplete'
          : result.completionInfo?.tracked === false
            ? 'untracked'
            : 'unknown';
    const notes = [
      scoreText(result),
      result.status === 'failed' ? result.reason : '',
      result.status === 'skipped' ? result.reason : '',
    ]
      .filter(Boolean)
      .join('; ')
      .replace(/\|/g, '/');
    lines.push(
      `| ${result.activityTitle ?? result.activityId ?? ''} | ${result.status} | ${completion} | ${fillSummary(result.fill)} | ${notes} |`,
    );
  }

  lines.push('', '## Flags', '');
  lines.push(`- Divergent reviews: ${answerSummary.divergent ?? 0}`);
  lines.push(`- Low-confidence short answers: ${answerSummary.lowConfidence ?? 0}`);
  lines.push(`- Invalid answers: ${answerSummary.invalid ?? 0}`);

  const screenshots = results
    .flatMap((result) => (result.screenshots ? [result.screenshots.before, result.screenshots.after] : []))
    .filter(Boolean);
  lines.push('', '## Screenshots', '');
  if (screenshots.length === 0) lines.push('_None._');
  else for (const screenshot of screenshots) lines.push(`- ${screenshot}`);

  return lines.join('\n');
}
