import fs from 'node:fs';
import path from 'node:path';

export function courseMetaPath(config) {
  return path.join(config.rootDir, 'data', config.semester ?? 'unknown-semester', 'course.json');
}

export function writeCourseMeta(config) {
  try {
    const target = courseMetaPath(config);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const meta = {
      courseId: config.courseId,
      courseUrl: config.courseUrl,
      semester: config.semester ?? 'unknown-semester',
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(target, `${JSON.stringify(meta, null, 2)}\n`);
  } catch {
    // Metadata is best-effort and must never block a command.
  }
}

export function readCourseMeta(dirPath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dirPath, 'course.json'), 'utf8'));
  } catch {
    return null;
  }
}
