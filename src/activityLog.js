import fs from 'node:fs';
import path from 'node:path';

let configuredPath = null;

export function configureActivityLog(filePath) {
  configuredPath = filePath || null;
}

export function getActivityLogPath() {
  return configuredPath;
}

export function activityLogPath(config) {
  return path.join(config.runsDir, config.semester ?? 'unknown-semester', 'activity.jsonl');
}

export function createActivityEvent({ type = 'event', source = 'app', message = '', data = {} } = {}) {
  return {
    ts: new Date().toISOString(),
    type,
    source,
    message,
    data,
  };
}

export function emitActivity(event) {
  if (!configuredPath) return;
  try {
    fs.mkdirSync(path.dirname(configuredPath), { recursive: true });
    fs.appendFileSync(configuredPath, `${JSON.stringify(createActivityEvent(event))}\n`);
  } catch {
    // Activity logging must never break the main workflow.
  }
}

export function parseActivityLines(text = '') {
  return String(text)
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}
