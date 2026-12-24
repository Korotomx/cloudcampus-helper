import { isLoginUrl } from './browser.js';
import { SessionExpiredError } from './errors.js';
import { parseCourseLinks } from './dashboardModel.js';

const CANDIDATE_PATHS = ['/my/courses.php', '/local/myCourseView.php'];

async function pageLooksLoggedOut(page) {
  const info = await page.evaluate(() => ({
    hasLoginForm: Boolean(document.querySelector('#loginbtn, input[name="username"], form#login')),
    title: document.title || '',
  }));
  return info.hasLoginForm || /guest/i.test(info.title);
}

async function collectCourseLinks(page) {
  return page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('a[href*="/course/view.php"]')].map((anchor) => {
      const title =
        clean(anchor.querySelector('.coursename')?.textContent) ||
        clean(anchor.closest('.course-info-container, .card, .coursebox')?.querySelector('h3, h4, .coursename')?.textContent) ||
        clean(anchor.textContent);
      return { href: anchor.href, title };
    });
  });
}

export async function fetchEnrolledCourses(page, config) {
  const base = config.baseUrl.replace(/\/+$/, '');
  for (const pathname of CANDIDATE_PATHS) {
    await page.goto(`${base}${pathname}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (isLoginUrl(page.url()) || (await pageLooksLoggedOut(page))) {
      throw new SessionExpiredError();
    }
    await page.waitForSelector('a[href*="/course/view.php"]', { timeout: 4000 }).catch(() => {});
    const raw = await collectCourseLinks(page);
    const courses = parseCourseLinks(raw);
    if (courses.length > 0) return courses;
  }
  return [];
}
