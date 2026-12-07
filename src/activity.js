const ACTIVITY_PATTERNS = [
  ['h5p', [/\/mod\/h5pactivity\//i, /mod_h5pactivity/i, /\/mod\/hvp\//i, /mod_hvp/i]],
  ['quiz', [/\/mod\/quiz\//i, /mod_quiz/i]],
  ['forum', [/\/mod\/forum\//i, /mod_forum/i]],
  ['assignment', [/\/mod\/assign\//i, /mod_assign/i]],
  ['resource', [/\/mod\/resource\//i, /mod_resource/i]],
  ['url', [/\/mod\/url\//i, /mod_url/i]],
  ['page', [/\/mod\/page\//i, /mod_page/i]],
  ['folder', [/\/mod\/folder\//i, /mod_folder/i]],
  ['feedback', [/\/mod\/feedback\//i, /mod_feedback/i]],
  ['book', [/\/mod\/book\//i, /mod_book/i]],
  ['label', [/#module-/i]],
];

export const SUPPORTED_TYPES = new Set(['h5p', 'quiz']);

export function classifyActivity(href = '', classes = '') {
  const haystack = `${href} ${classes}`;
  for (const [type, patterns] of ACTIVITY_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(haystack))) {
      return type;
    }
  }
  return 'unknown';
}

export function normalizeCourseMap(rawSections = []) {
  return rawSections.map((section, sectionIndex) => {
    const title = section.title?.trim() || `Section ${sectionIndex + 1}`;
    const activities = (section.activities ?? []).map((activity, activityIndex) => {
      const type = classifyActivity(activity.href, activity.classes);
      return {
        index: activityIndex,
        id: activity.id ?? null,
        title: activity.title?.trim() || activity.text?.trim() || `Activity ${activityIndex + 1}`,
        href: activity.href ?? '',
        type,
        supported: SUPPORTED_TYPES.has(type),
        completion: activity.completion ?? null,
      };
    });

    return {
      index: sectionIndex,
      id: section.id ?? null,
      number: section.number ?? null,
      title,
      activities,
    };
  });
}
