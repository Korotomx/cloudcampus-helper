import { isLoginUrl } from './browser.js';
import { SessionExpiredError } from './errors.js';
import { parseCourseLinks } from './dashboardModel.js';

export async function fetchEnrolledCourses(page, config) {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/my/courses.php`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForTimeout(800);

  const raw = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('a[href*="/course/view.php"]')].map((anchor) => {
      const title =
        clean(anchor.querySelector('.coursename')?.textContent) ||
        clean(anchor.closest('.course-info-container, .card, .coursebox')?.querySelector('h3, h4, .coursename')?.textContent) ||
        clean(anchor.textContent);
      return { href: anchor.href, title };
    });
  });

  return parseCourseLinks(raw);
}
