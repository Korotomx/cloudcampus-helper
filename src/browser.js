import fs from 'node:fs';
import { chromium } from 'playwright';

export async function openBrowserSession(config) {
  fs.mkdirSync(config.profileDir, { recursive: true });

  const browser = await chromium.launch({
    headless: config.headless,
    args: config.headless ? [] : ['--ozone-platform=wayland'],
  });
  const context = await browser.newContext({
    storageState: fs.existsSync(config.storageStatePath) ? config.storageStatePath : undefined,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
  });
  const page = await context.newPage();

  return { browser, context, page };
}

export function isCourseUrl(url, config) {
  return url.includes(`/course/view.php?id=${config.courseId}`);
}

export function isLoginUrl(url) {
  return /\/login\/|auth\/saml2|okta\.com/i.test(url);
}

export async function saveStorageState(context, config) {
  fs.mkdirSync(config.profileDir, { recursive: true });
  await context.storageState({ path: config.storageStatePath });
}

export async function waitForCourse(page, config, timeoutMs = config.loginTimeoutMs ?? 600000) {
  const pollMs = 2000;
  const deadline = Date.now() + timeoutMs;
  const sectionSelector = 'li.section, .course-section, .section.main';
  let lastUrl = '';

  while (Date.now() < deadline) {
    const url = page.url();
    if (url !== lastUrl) {
      console.log(`[session] url: ${url}`);
      lastUrl = url;
    }
    if (isCourseUrl(url, config)) {
      const count = await page.locator(sectionSelector).count().catch(() => 0);
      if (count > 0) return true;
    }
    await page.waitForTimeout(pollMs);
  }
  return false;
}
