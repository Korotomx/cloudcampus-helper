import { extractH5PContent } from './h5p.js';

function dedupeContents(contents) {
  const seen = new Set();
  return contents.filter((entry) => {
    const key = `${entry.id}|${entry.library}|${JSON.stringify(entry.content)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function captureH5PContents(page, url, waitMs = 8000) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(waitMs);

  const integrations = [];
  for (const frame of page.frames()) {
    try {
      const value = await frame.evaluate(() => globalThis.H5PIntegration ?? null);
      if (value) integrations.push(value);
    } catch {
      // Cross-origin or detached frames are skipped.
    }
  }

  const contents = dedupeContents(integrations.flatMap((value) => extractH5PContent(value)));
  return { integrations, contents };
}
