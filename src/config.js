import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveConfig(raw, root = defaultRoot) {
  if (!raw.baseUrl || typeof raw.baseUrl !== 'string') {
    throw new Error('config.baseUrl is required');
  }
  let baseUrl;
  try {
    baseUrl = new URL(raw.baseUrl);
  } catch {
    throw new Error('config.baseUrl must be an http(s) URL');
  }
  if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
    throw new Error('config.baseUrl must be an http(s) URL');
  }

  const rawCourseId = raw.courseId;
  const validCourseIdType =
    typeof rawCourseId === 'number' ||
    (typeof rawCourseId === 'string' && /^[1-9]\d*$/.test(rawCourseId));
  const courseId = validCourseIdType ? Number(rawCourseId) : NaN;
  if (!Number.isInteger(courseId) || courseId <= 0) {
    throw new Error('config.courseId must be a positive integer');
  }
  if (raw.semester !== undefined) {
    if (typeof raw.semester !== 'string' || !/^[A-Za-z0-9._-]+$/.test(raw.semester)) {
      throw new Error('config.semester must be a simple directory name');
    }
  }

  const profileDir = path.resolve(root, raw.profileDir ?? 'profile');
  return {
    ...raw,
    courseId,
    rootDir: root,
    profileDir,
    storageStatePath: path.join(profileDir, 'storage-state.json'),
    fixturesDir: path.resolve(root, raw.fixturesDir ?? 'fixtures'),
    runsDir: path.resolve(root, raw.runsDir ?? 'runs'),
    courseUrl: `${raw.baseUrl.replace(/\/+$/, '')}/course/view.php?id=${courseId}`,
  };
}

export async function loadConfig(overrides = {}) {
  const raw = JSON.parse(await readFile(path.join(defaultRoot, 'config.json'), 'utf8'));
  return resolveConfig({ ...raw, ...overrides }, defaultRoot);
}
