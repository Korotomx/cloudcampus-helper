function parseContent(entry) {
  if (!entry || typeof entry !== 'object') return null;

  if (typeof entry.jsonContent === 'string') {
    try {
      return JSON.parse(entry.jsonContent);
    } catch {
      return null;
    }
  }
  if (entry.jsonContent && typeof entry.jsonContent === 'object') {
    return entry.jsonContent;
  }
  if (entry.content && typeof entry.content === 'object') {
    return entry.content;
  }
  return null;
}

export function extractH5PContent(integration) {
  if (!integration?.contents || typeof integration.contents !== 'object') {
    return [];
  }

  return Object.entries(integration.contents).map(([id, entry]) => ({
    id,
    url: entry?.url ?? null,
    library: entry?.library ?? null,
    title: entry?.title ?? null,
    content: parseContent(entry),
  }));
}
