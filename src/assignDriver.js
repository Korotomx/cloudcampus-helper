import fs from 'node:fs/promises';
import path from 'node:path';
import { isLoginUrl } from './browser.js';
import { SessionExpiredError } from './errors.js';
import { paragraphsToHtml, statusFromText } from './assign.js';

const SUBMISSION_FORM_URL = (href) =>
  `${href}${href.includes('?') ? '&' : '?'}action=editsubmission`;

async function waitAfterNavigation(page, action, timeout = 60000) {
  await Promise.all([
    page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {}),
    action(),
  ]);
  await page.waitForTimeout(1200);
}

export async function readSubmissionStatus(page, item) {
  await page.goto(item.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForSelector('.submissionstatustable', { timeout: 15000 }).catch(() => {});

  const info = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const table = document.querySelector('.submissionstatustable');
    const rows = table ? Array.from(table.querySelectorAll('tr')) : [];
    const readRow = (needle) => {
      const row = rows.find((entry) =>
        clean(entry.querySelector('th')?.textContent).toLowerCase().includes(needle),
      );
      return clean(row?.querySelector('td')?.textContent);
    };
    return {
      title: clean(
        document.querySelector('#page-header h1, .page-header-headings h1, h1')?.textContent,
      ),
      statusText: readRow('submission status'),
      gradingText: readRow('grading status'),
      modifiedText: readRow('last modified'),
      intro: clean(
        document.querySelector('#intro, .assignintro, [data-region="assign-intro"]')?.textContent,
      ),
      locked: /not accepting submissions|submissions are closed/i.test(
        clean(document.body.innerText),
      ),
      hasAction: Boolean(
        Array.from(document.querySelectorAll('button, a')).find((element) =>
          /add submission|edit submission|submit assignment/i.test(clean(element.textContent)),
        ),
      ),
    };
  });

  info.status = statusFromText(info.statusText);
  return info;
}

export async function openSubmissionForm(page, item) {
  await page.goto(SUBMISSION_FORM_URL(item.href), {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForSelector('form', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);

  const info = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const html = document.documentElement.innerHTML;
    const accepted = [...html.matchAll(/"accepted_types":(\[[^\]]*\])/g)]
      .map((match) => {
        try {
          return JSON.parse(match[1]);
        } catch {
          return [];
        }
      })
      .flat();
    const maxFiles = [...html.matchAll(/"maxfiles":"?(-?\d+)"?/g)].map((match) =>
      Number(match[1]),
    );
    return {
      url: location.href,
      hasOnline: Boolean(
        document.querySelector('#id_onlinetext_editoreditable, textarea[name="onlinetext_editor[text]"]'),
      ),
      hasFiles: Boolean(
        document.querySelector('#id_files_filemanager, .filemanager, .ffilemanager'),
      ),
      acceptedTypes: [...new Set(accepted)],
      maxFiles: maxFiles.length ? Math.max(...maxFiles) : null,
      hasSubmitButton: Boolean(
        document.querySelector('#id_submitbutton, form button[name="submitbutton"]'),
      ),
      bodyText: clean(document.body.innerText).slice(0, 1500),
    };
  });

  if (!info.hasOnline && !info.hasFiles) {
    const offline = /does not require you to submit anything online|offline/i.test(info.bodyText);
    return { ...info, offline };
  }
  return info;
}

export async function fillOnlineText(page, text) {
  const html = paragraphsToHtml(text);
  const result = await page.evaluate((markup) => {
    const editor = document.querySelector('#id_onlinetext_editoreditable');
    if (!editor) return { filled: false, reason: 'editor missing' };
    editor.innerHTML = markup;
    editor.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }),
    );
    editor.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    const textarea = document.querySelector('#id_onlinetext_editor');
    return {
      filled: true,
      length: (textarea?.value ?? editor.textContent ?? '').length,
      preview: (textarea?.value ?? editor.textContent ?? '').slice(0, 120),
    };
  }, html);

  if (!result.filled) throw new Error(result.reason ?? 'online text editor not found');

  await page.waitForTimeout(400);
  const textareaValue = await page
    .locator('#id_onlinetext_editor')
    .inputValue()
    .catch(() => '');
  if (!textareaValue.trim()) {
    const editor = page.locator('#id_onlinetext_editoreditable');
    await editor.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText(text);
    await page.waitForTimeout(500);
    const fallbackValue = await page
      .locator('#id_onlinetext_editor')
      .inputValue()
      .catch(() => '');
    if (!fallbackValue.trim()) throw new Error('online text did not sync to the hidden textarea');
    return { filled: true, length: fallbackValue.length, preview: fallbackValue.slice(0, 120), fallback: true };
  }

  return { ...result, length: textareaValue.length, preview: textareaValue.slice(0, 120) };
}

async function waitForPicker(page) {
  await page
    .waitForSelector('input[name="repo_upload_file"], .fp-upload-btn', { timeout: 10000 })
    .catch(() => {});
}

export async function uploadFiles(page, filePaths = []) {
  const uploaded = [];
  for (const filePath of filePaths) {
    const baseName = path.basename(filePath);
    const existingNames = await page
      .locator('.filemanager .fp-file .fp-filename')
      .allTextContents()
      .catch(() => []);
    if (existingNames.some((name) => name.trim() === baseName)) {
      uploaded.push(baseName);
      continue;
    }

    await page.locator('.fp-btn-add a').first().click();
    await page.waitForTimeout(900);

    const uploadRepo = page.getByText('Upload a file', { exact: true }).first();
    if (await uploadRepo.count().catch(() => 0)) {
      await uploadRepo.click();
      await page.waitForTimeout(900);
    }

    await waitForPicker(page);
    const input = page.locator('input[name="repo_upload_file"]').first();
    if (!(await input.count().catch(() => 0))) {
      throw new Error('file picker upload input not found');
    }
    await input.setInputFiles(filePath);
    await page.waitForTimeout(400);

    const uploadButton = page
      .locator('button:has-text("Upload this file"), .fp-upload-btn')
      .first();
    if (await uploadButton.count().catch(() => 0)) {
      await uploadButton.click();
      await page.waitForTimeout(1500);
    }

    // Some themes close the picker automatically after upload; only click
    // "Select this file" when it is actually visible, otherwise the hidden
    // dialog can be re-opened and block the Save changes button.
    const selectButton = page
      .locator('button:has-text("Select this file"):visible, .fp-select-confirm:visible')
      .first();
    if (await selectButton.count().catch(() => 0)) {
      await selectButton.click().catch(() => {});
      await page.waitForTimeout(800);
    }

    await waitForDialogsToClose(page);
    uploaded.push(path.basename(filePath));
  }

  const count = await page.locator('.filemanager .fp-file').count().catch(() => 0);
  return { uploaded, count };
}

async function waitForDialogsToClose(page, attempts = 20) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const open = await page
      .locator('.moodle-dialogue-base[aria-hidden="false"]')
      .count()
      .catch(() => 0);
    if (open === 0) return;
    if (attempt === 5) await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);
  }
}

export async function saveSubmission(page) {
  await waitForDialogsToClose(page);
  const button = page.locator('#id_submitbutton, form button[name="submitbutton"]').first();
  if (!(await button.count().catch(() => 0))) throw new Error('Save changes button not found');
  await waitAfterNavigation(page, () => button.click());
  await page
    .waitForSelector('.submissionstatustable, .invalid-feedback, .form-error', {
      timeout: 15000,
    })
    .catch(() => {});
  await page.waitForTimeout(1000);

  const info = await readStatusFromCurrentPage(page);
  return info;
}

async function readStatusFromCurrentPage(page) {
  const info = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const table = document.querySelector('.submissionstatustable');
    const rows = table ? Array.from(table.querySelectorAll('tr')) : [];
    const readRow = (needle) => {
      const row = rows.find((entry) =>
        clean(entry.querySelector('th')?.textContent).toLowerCase().includes(needle),
      );
      return clean(row?.querySelector('td')?.textContent);
    };
    return {
      url: location.href,
      statusText: readRow('submission status'),
      gradingText: readRow('grading status'),
      hasSubmitAction: Boolean(
        Array.from(document.querySelectorAll('button, a')).find((element) =>
          /submit assignment/i.test(clean(element.textContent)),
        ),
      ),
      formErrors: Array.from(document.querySelectorAll('.invalid-feedback, .form-error, .error'))
        .map((element) => clean(element.textContent))
        .filter(Boolean)
        .slice(0, 8),
      bodyText: clean(document.body.innerText).slice(0, 4000),
    };
  });
  info.status = statusFromText(info.statusText);
  return info;
}

export async function submitForGrading(page, item, { acceptStatement = false } = {}) {
  await page.goto(
    `${item.href}${item.href.includes('?') ? '&' : '?'}action=submit`,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  if (isLoginUrl(page.url())) throw new SessionExpiredError();
  await page.waitForTimeout(1200);

  const confirm = await page.evaluate(() => {
    const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
    const checkbox = document.querySelector('input[type="checkbox"][name="submissionstatement"]');
    return {
      bodyText: clean(document.body.innerText).slice(0, 2500),
      hasConfirm: /confirm submission|submit your work for grading/i.test(
        clean(document.body.innerText),
      ),
      statement: checkbox
        ? clean(checkbox.closest('label, .form-check')?.textContent ?? checkbox.parentElement?.textContent)
        : '',
      hasStatement: Boolean(checkbox),
    };
  });

  if (confirm.hasStatement && !acceptStatement) {
    return {
      status: 'needs-statement',
      statement: confirm.statement,
      bodyText: confirm.bodyText,
    };
  }

  if (confirm.hasStatement) {
    await page.locator('input[name="submissionstatement"]').check({ force: true });
    await page.waitForTimeout(300);
  }

  const button = page.locator('#id_submitbutton, form button[name="submitbutton"]').first();
  if (!(await button.count().catch(() => 0))) {
    return { status: 'unknown', bodyText: confirm.bodyText };
  }
  await waitAfterNavigation(page, () => button.click());
  await page.waitForTimeout(1500);
  return readStatusFromCurrentPage(page);
}

export async function screenshot(page, dir, name) {
  if (!dir) return null;
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, name);
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}

export async function runAssignmentSubmission(
  page,
  config,
  item,
  content,
  { filePaths = [], submit = false, dryRun = true, acceptStatement = false, screenshotDir = null } = {},
) {
  const before = await readSubmissionStatus(page, item);
  if (before.status === 'submitted' && !content.force) {
    return { status: 'already-submitted', before };
  }
  if (before.locked) {
    return { status: 'locked', before, reason: 'submissions are closed' };
  }

  const form = await openSubmissionForm(page, item);
  if (form.offline) {
    return { status: 'offline', before, reason: 'offline assignment; nothing to submit' };
  }
  if (!form.hasOnline && !form.hasFiles) {
    return { status: 'unsupported', before, reason: 'no online text or file submission field' };
  }

  let online = null;
  let upload = null;
  if (form.hasOnline && content.text) {
    online = await fillOnlineText(page, content.text);
  }
  if (form.hasFiles && filePaths.length) {
    upload = await uploadFiles(page, filePaths);
  }

  if (dryRun) {
    const beforeShot = await screenshot(page, screenshotDir, 'before.png');
    return {
      status: 'dry-run',
      before,
      form,
      online,
      upload,
      screenshots: beforeShot ? { before: beforeShot } : null,
    };
  }

  const saved = await saveSubmission(page);
  let final = saved;
  if (saved.status === 'draft' || saved.hasSubmitAction) {
    final = await submitForGrading(page, item, { acceptStatement });
    if (final.status === 'needs-statement') {
      return { status: 'needs-statement', before, form, online, upload, statement: final.statement };
    }
  }

  const afterShot = await screenshot(page, screenshotDir, 'after.png');
  return {
    status: final.status === 'submitted' ? 'submitted' : final.status,
    before,
    form,
    online,
    upload,
    final,
    screenshots: afterShot ? { after: afterShot } : null,
  };
}
