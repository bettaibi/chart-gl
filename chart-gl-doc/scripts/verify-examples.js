// Checks the live-example registry (FEAT-001 FR 17). The harness shows src/examples/<name>.tsx
// as the source of EXAMPLES[name], so each entry must hold the component imported from the file
// it is named after; otherwise a page would show one file and run another. Runs before
// `next build`; exits non-zero on any mismatch.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXAMPLES_DIR = join(import.meta.dirname, '..', 'src', 'examples');
const registry = readFileSync(join(EXAMPLES_DIR, 'example-registry.ts'), 'utf8');

const importedFrom = new Map();
for (const [, names, file] of registry.matchAll(/^import\s*\{([^}]+)\}\s*from\s*'\.\/([\w-]+)';/gm)) {
  for (const name of names.split(',').map((part) => part.trim()).filter(Boolean)) importedFrom.set(name, file);
}

const body = /export const EXAMPLES = \{([^}]*)\}/.exec(registry)?.[1] ?? '';
const entries = [...body.matchAll(/'([\w-]+)':\s*(\w+)/g)].map(([, key, component]) => ({ key, component }));
const problems = [];

if (entries.length === 0) problems.push('found no entries in EXAMPLES: update this check if the registry format changed');
for (const { key, component } of entries) {
  if (!existsSync(join(EXAMPLES_DIR, `${key}.tsx`))) problems.push(`'${key}' has no file src/examples/${key}.tsx`);
  const file = importedFrom.get(component);
  if (file !== key) {
    problems.push(`'${key}' holds ${component}, imported from ${file ? `./${file}` : 'nowhere'} instead of ./${key}`);
  }
}

if (problems.length > 0) {
  console.error(`Example registry check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`Example registry check passed (${entries.length} example(s)).`);
