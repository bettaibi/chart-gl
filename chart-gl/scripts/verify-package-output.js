// Checks the built package against its public contract (FEAT-001 §10, Architecture §16).
// Runs after `vite build` and the declaration build; exits non-zero on any violation.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const PACKAGE_ROOT = join(import.meta.dirname, '..');
const SRC_DIR = join(PACKAGE_ROOT, 'src');
const DIST_DIR = join(PACKAGE_ROOT, 'dist');
const PEER_RANGE = '^18 || ^19';
const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*(['"])use client\1;?/;

const listFiles = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

const problems = [];
const packageJson = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8'));

const exportKeys = Object.keys(packageJson.exports ?? {});
if (exportKeys.length !== 1 || exportKeys[0] !== '.') {
  problems.push(`"exports" must expose only the root entry ".", found: ${exportKeys.join(', ')}`);
}
if (packageJson.sideEffects !== false) problems.push('"sideEffects" must be false');
if (packageJson.type !== 'module') problems.push('"type" must be "module" (ESM-only package)');
for (const peer of ['react', 'react-dom']) {
  if (packageJson.peerDependencies?.[peer] !== PEER_RANGE) {
    problems.push(`peer dependency "${peer}" must be "${PEER_RANGE}"`);
  }
}
// `@types/d3-*` packages ship no runtime code. They are dependencies because the public types
// reference D3 types, such as the viewport's d3-scale scales (FEAT-006).
for (const dependency of Object.keys(packageJson.dependencies ?? {})) {
  if (!dependency.startsWith('d3-') && !dependency.startsWith('@types/d3-')) {
    problems.push(`runtime dependency "${dependency}" is not a D3 submodule (Architecture §11, Supply chain)`);
  }
}

const distFiles = existsSync(DIST_DIR) ? listFiles(DIST_DIR) : [];
for (const required of ['index.js', 'index.d.ts']) {
  if (!existsSync(join(DIST_DIR, required))) problems.push(`dist/${required} is missing`);
}
if (!distFiles.some((file) => file.endsWith('.js.map'))) problems.push('dist contains no source maps');
for (const file of distFiles.filter((file) => /\.(cjs|cts)$|\.umd\.|\.iife\./.test(file))) {
  problems.push(`non-ESM output found: ${relative(PACKAGE_ROOT, file)}`);
}

const clientModules = listFiles(SRC_DIR)
  .filter((file) => /\.tsx?$/.test(file) && !/\.test(-d)?\.tsx?$/.test(file))
  .filter((file) => USE_CLIENT.test(readFileSync(file, 'utf8')));
for (const source of clientModules) {
  const output = join(DIST_DIR, relative(SRC_DIR, source).replace(/\.tsx?$/, '.js'));
  if (!existsSync(output)) {
    problems.push(`${relative(PACKAGE_ROOT, output)} is missing (built from a 'use client' module)`);
  } else if (!USE_CLIENT.test(readFileSync(output, 'utf8'))) {
    problems.push(`${relative(PACKAGE_ROOT, output)} lost its 'use client' directive`);
  }
}

if (problems.length > 0) {
  console.error(`Package output check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  process.exit(1);
}
console.log(`Package output check passed (${clientModules.length} 'use client' module(s) verified).`);
