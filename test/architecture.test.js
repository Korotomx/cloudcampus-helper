import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = fs.readdirSync(srcDir).filter((file) => file.endsWith('.js'));

const DOMAIN = new Set([
  'activity.js',
  'activityLog.js',
  'answer.js',
  'assign.js',
  'assignFiles.js',
  'choice.js',
  'config.js',
  'dashboardModel.js',
  'dataMeta.js',
  'deepseek.js',
  'errors.js',
  'extract.js',
  'fillPlan.js',
  'gemini.js',
  'grid.js',
  'h5p.js',
  'jobModel.js',
  'report.js',
  'review.js',
]);

const DRIVERS = new Set([
  'assignDriver.js',
  'browser.js',
  'capture.js',
  'courseDiscovery.js',
  'gradebook.js',
  'h5pDriver.js',
]);

const ORCHESTRATION = new Set([
  'assignRun.js',
  'dashboardServer.js',
  'extractRun.js',
  'jobRunner.js',
  'probe.js',
  'runRun.js',
  'solveRun.js',
]);

function importsOf(file) {
  const text = fs.readFileSync(path.join(srcDir, file), 'utf8');
  return [...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
}

function localDependencies(file) {
  return importsOf(file)
    .filter((specifier) => specifier.startsWith('./'))
    .map((specifier) => specifier.slice(2));
}

function assertNoImports(sourceFiles, forbidden, label) {
  for (const file of sourceFiles) {
    for (const dependency of localDependencies(file)) {
      assert.ok(
        !forbidden.has(dependency),
        `${file} must not import ${dependency} (${label})`,
      );
    }
  }
}

test('every src module belongs to a declared layer', () => {
  const classified = new Set([...DOMAIN, ...DRIVERS, ...ORCHESTRATION, 'cli.js']);
  for (const file of files) {
    assert.ok(classified.has(file), `${file} is not assigned to DOMAIN, DRIVERS, ORCHESTRATION, or cli.js`);
  }
});

test('domain modules do not depend on browser, drivers, or orchestration', () => {
  assertNoImports(
    [...DOMAIN].filter((file) => files.includes(file)),
    new Set([...DRIVERS, ...ORCHESTRATION, 'cli.js']),
    'domain stays below drivers',
  );
});

test('only browser.js imports playwright', () => {
  for (const file of files) {
    if (file === 'browser.js') continue;
    assert.ok(
      !importsOf(file).includes('playwright'),
      `${file} must not import playwright directly`,
    );
  }
});

test('drivers do not import CLI or orchestration modules', () => {
  assertNoImports(
    [...DRIVERS].filter((file) => files.includes(file)),
    new Set([...ORCHESTRATION, 'cli.js']),
    'drivers stay below orchestration',
  );
});

test('cli.js is entry-only; no module imports it', () => {
  for (const file of files) {
    if (file === 'cli.js') continue;
    assert.ok(
      !localDependencies(file).includes('cli.js'),
      `${file} must not import cli.js`,
    );
  }
});
