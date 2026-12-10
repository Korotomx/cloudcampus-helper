import { isLoginUrl } from './browser.js';
import { SessionExpiredError } from './errors.js';

export function gradeReportUrl(config) {
  return `${config.baseUrl.replace(/\/+$/, '')}/grade/report/user/index.php?id=${config.courseId}`;
}

export async function readGradeReport(page, config) {
  const url = gradeReportUrl(config);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForSelector('table.user-grade, table.generaltable', { timeout: 20000 }).catch(() => {});

  const items = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const table = document.querySelector('table.user-grade') ?? document.querySelector('table.generaltable');
    if (!table) return [];

    const out = [];
    for (const row of table.querySelectorAll('tbody tr')) {
      const header = row.querySelector('th[id^="row_"]');
      if (!header) continue;
      const link = header.querySelector('a.gradeitemheader[href*="/mod/"]');
      if (!link) continue;

      const match = link.href.match(/\/mod\/([a-z0-9_]+)\/view\.php\?id=(\d+)/i);
      if (!match) continue;

      const typeLabel = clean(header.querySelector('.text-uppercase.small')?.textContent);
      const name = clean(header.querySelector('.rowtitle')?.textContent) || clean(link.textContent);
      const values = {
        grade: '',
        percentage: '',
        range: '',
        weight: '',
        feedback: '',
        contribution: '',
      };
      for (const cell of row.querySelectorAll('td')) {
        const column = [...cell.classList].find((value) => value.startsWith('column-'));
        if (!column) continue;
        let key = column.slice('column-'.length);
        if (key === 'contributiontocoursetotal') key = 'contribution';
        if (key in values) values[key] = clean(cell.textContent);
      }
      values.grade = values.grade.replace(/\s*Grade analysis\s*/gi, '').trim();

      out.push({
        cmid: match[2],
        mod: match[1].toLowerCase(),
        href: link.href,
        name,
        typeLabel,
        ...values,
      });
    }
    return out;
  });

  return { url, items };
}

export function summarizeGradeItems(items = []) {
  const byMod = {};
  for (const item of items) byMod[item.mod] = (byMod[item.mod] ?? 0) + 1;
  return { total: items.length, byMod };
}

export function findGradeItem(items, cmid) {
  return items.find((item) => item.cmid === String(cmid)) ?? null;
}
