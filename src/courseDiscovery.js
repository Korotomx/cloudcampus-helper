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
    const scrub = (value) => clean(value)
      .replace(/^Course is starred\s*/i, '')
      .replace(/^Course name\s*/i, '')
      .replace(/&amp;/gi, '&')
      .replace(/&#0?39;|&apos;/gi, "'")
      .replace(/&quot;/gi, '"')
      .trim();
    return [...document.querySelectorAll('a[href*="/course/view.php"]')].map((anchor) => {
      const direct = scrub(anchor.textContent);
      const card = anchor.closest('.course-info-container, .card, .coursebox');
      const cardTitle = scrub(card?.querySelector('.coursename, h3, h4')?.textContent);
      const title = direct && !/^course is starred/i.test(direct) ? direct : cardTitle || direct;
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
