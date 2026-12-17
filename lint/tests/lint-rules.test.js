// Proves every lint gate of FEAT-001 (FR 19–25) fails on a deliberate violation and stays quiet
// on valid code. Each fixture declares its expected outcome in its first lines:
//
//   // expect: <rule id>[, <rule id>]   or   // expect: none
//   // message: <text the report must contain>   (optional)
//
// The fixtures mirror the layout of chart-gl/ and chart-gl-doc/, and are linted with the real
// configuration pointed at them.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';

import { ESLint } from 'eslint';

import { createConfig } from '../config.js';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const FIXTURES = 'lint/tests/fixtures';
const CODE_FILE = /\.(ts|tsx|js|mdx)$/;

const fixtureFiles = readdirSync(join(REPO_ROOT, FIXTURES), { recursive: true })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => CODE_FILE.test(file));

const eslint = new ESLint({
  cwd: REPO_ROOT,
  overrideConfigFile: true,
  overrideConfig: createConfig({
    libRoot: `${FIXTURES}/chart-gl`,
    docsRoot: `${FIXTURES}/chart-gl-doc`,
  }),
});
const results = await eslint.lintFiles([FIXTURES]);

test('every fixture is linted', () => {
  const linted = results.map((result) => relative(join(REPO_ROOT, FIXTURES), result.filePath).replaceAll('\\', '/'));
  assert.deepEqual(linted.sort(), [...fixtureFiles].sort());
});

for (const result of results) {
  const name = relative(REPO_ROOT, result.filePath).replaceAll('\\', '/');

  test(name, () => {
    const source = readFileSync(result.filePath, 'utf8');
    const expectation = /^\/\/ expect: (.+)$/m.exec(source)?.[1];
    assert.ok(expectation, 'the fixture must start with an `// expect:` line');

    const expectedRules = expectation === 'none' ? [] : expectation.split(',').map((rule) => rule.trim());
    const report = result.messages.map((message) => `${message.line}:${message.column} ${message.ruleId} — ${message.message}`);
    const actualRules = [...new Set(result.messages.map((message) => message.ruleId ?? 'fatal'))];
    assert.deepEqual(actualRules.sort(), expectedRules.sort(), report.join('\n'));

    const expectedMessage = /^\/\/ message: (.+)$/m.exec(source)?.[1];
    if (expectedMessage) {
      assert.ok(
        result.messages.some((message) => message.message.includes(expectedMessage)),
        `expected a report containing "${expectedMessage}", got:\n${report.join('\n')}`,
      );
    }
  });
}
