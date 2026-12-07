import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeCourseMap } from './activity.js';
import { extractH5PContent } from './h5p.js';

const SECTION_SELECTOR = 'li.section, .course-section, .section.main';

function flattenActivities(weeks) {
  return weeks.flatMap((week) =>
    week.activities.map((activity) => ({ ...activity, weekTitle: week.title })),
  );
}

export async function captureCourse(page) {
  await page
    .waitForSelector('#course-index .courseindex-section, .courseindex .courseindex-section', {
      timeout: 15000,
    })
    .catch(() => {});

  const rawSections = await page.evaluate((sectionSelector) => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const indexSections = Array.from(
      document.querySelectorAll('#course-index .courseindex-section, .courseindex .courseindex-section'),
    );

    if (indexSections.length > 0) {
      return indexSections.map((section) => {
        const titleElement = section.querySelector('.courseindex-section-title a.courseindex-link');
        const items = Array.from(section.querySelectorAll('li.courseindex-item[data-for="cm"]'));

        return {
          id: section.getAttribute('data-id') ?? '',
          number: section.getAttribute('data-number') ?? '',
          title: clean(titleElement?.textContent),
          activities: items.map((item) => {
            const link =
              item.querySelector('a.courseindex-link[data-for="cm_name"]') ??
              item.querySelector('a[href*="/mod/"]');
            return {
              id: item.getAttribute('data-id') ?? '',
              title: clean(link?.textContent),
              href: link?.href ?? '',
              classes: item.className ?? '',
              completion: item.querySelector('.completioninfo')?.getAttribute('data-value') ?? null,
            };
          }),
        };
      });
    }

    return Array.from(document.querySelectorAll(sectionSelector)).map((section) => {
      const titleElement = section.querySelector('.sectionname, .course-section-title, h3');
      const activityElements = Array.from(section.querySelectorAll('li.activity, .activity'));

      return {
        id: section.id || '',
        title: clean(titleElement?.textContent),
        activities: activityElements.map((activity) => {
          const link = activity.querySelector('a[href*="/mod/"]') ?? activity.querySelector('a[href]');
          const nameElement = activity.querySelector('.instancename, .activityname, .activitytitle');
          return {
            title: clean(nameElement?.textContent ?? link?.textContent),
            text: clean(activity.textContent).slice(0, 300),
            href: link?.href ?? '',
            classes: activity.className || '',
          };
        }),
      };
    });
  }, SECTION_SELECTOR);

  return normalizeCourseMap(rawSections);
}

async function readIntegrations(page) {
  const results = [];
  for (const frame of page.frames()) {
    try {
      const value = await frame.evaluate(() => globalThis.H5PIntegration ?? null);
      if (value) results.push({ frameUrl: frame.url(), value });
    } catch {
      // Cross-origin or detached frames are skipped; the caller still gets diagnostics.
    }
  }
  return results;
}

async function captureFrames(page) {
  const frames = [];
  for (const frame of page.frames()) {
    frames.push({
      url: frame.url(),
      name: frame.name(),
      html: await frame.content().catch(() => null),
    });
  }
  return frames;
}

export async function captureH5P(page, config, outDir, activity) {
  const requests = [];
  const onRequest = (request) => {
    const url = request.url();
    if (/h5p|xapi|mod_h5pactivity/i.test(url)) {
      requests.push({
        method: request.method(),
        url,
        resourceType: request.resourceType(),
        postData: request.postData()?.slice(0, 20000) ?? null,
        at: new Date().toISOString(),
      });
    }
  };
  page.on('request', onRequest);

  try {
    await page.goto(activity.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(config.probeWaitMs ?? 8000);

    const integrations = await readIntegrations(page);
    const contents = integrations.flatMap((integration) =>
      extractH5PContent(integration.value).map((entry) => ({
        ...entry,
        frameUrl: integration.frameUrl,
      })),
    );
    const frames = await captureFrames(page);

    await fs.writeFile(path.join(outDir, 'h5p-integration.json'), JSON.stringify(integrations, null, 2));
    await fs.writeFile(path.join(outDir, 'h5p-content.json'), JSON.stringify(contents, null, 2));
    await fs.writeFile(path.join(outDir, 'h5p-frames.json'), JSON.stringify(frames, null, 2));
    await fs.writeFile(path.join(outDir, 'h5p-network.json'), JSON.stringify(requests, null, 2));
    await fs.writeFile(path.join(outDir, 'h5p.html'), await page.content());
    await page.screenshot({ path: path.join(outDir, 'h5p.png'), fullPage: true });

    return { integrations: integrations.length, contents, frames: frames.length, requests: requests.length };
  } finally {
    page.off('request', onRequest);
  }
}

export async function runProbe(page, config, flags = {}) {
  if (!(await page.locator(SECTION_SELECTOR).count().catch(() => 0))) {
    throw new Error('course page has no sections; log in first with `npm run login`');
  }

  const weeks = await captureCourse(page);
  const activities = flattenActivities(weeks);
  const h5pActivities = activities.filter((activity) => activity.type === 'h5p');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(config.fixturesDir, `probe-${stamp}`);
  await fs.mkdir(outDir, { recursive: true });

  await fs.writeFile(path.join(outDir, 'course-map.json'), JSON.stringify(weeks, null, 2));
  await fs.writeFile(path.join(outDir, 'course.html'), await page.content());
  await page.screenshot({ path: path.join(outDir, 'course.png'), fullPage: true });

  let selected = null;
  if (flags.activity !== undefined) {
    if (/^https?:\/\//.test(String(flags.activity))) {
      selected = { title: 'manual activity', href: String(flags.activity), weekTitle: '' };
    } else {
      selected = h5pActivities[Number(flags.activity)] ?? null;
    }
  } else {
    selected = h5pActivities[0] ?? null;
  }

  let h5p = null;
  if (selected) {
    h5p = await captureH5P(page, config, outDir, selected);
  }

  const counts = activities.reduce((acc, activity) => {
    acc[activity.type] = (acc[activity.type] ?? 0) + 1;
    return acc;
  }, {});

  return { outDir, weeks, counts, h5pActivities, selected, h5p };
}
