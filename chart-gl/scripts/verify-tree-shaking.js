// Checks that the built package tree-shakes (Architecture §3, Bundle): a consumer bundles only the
// modules behind the exports it imports. Runs after `vite build`; exits non-zero on any violation.
//
// It bundles the package as a production app would: `process.env.NODE_ENV` set to "production",
// React external, `"sideEffects": false` honoured. One build, with an entry per public value
// export, then checks each entry's modules:
//   - a chart type or plugin is bundled only by an export from its own folder;
//   - React code is bundled only by `ChartGL`;
//   - a public renderer is bundled only by its own exports and by chart types.
// It then prints the size of a few typical imports. Pass --verbose for every export's size.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { build } from 'vite';

const PACKAGE_ROOT = join(import.meta.dirname, '..');
const DIST_INDEX = join(PACKAGE_ROOT, 'dist', 'index.js');
const VERBOSE = process.argv.includes('--verbose');

if (!existsSync(DIST_INDEX)) {
  console.error('Tree-shaking check failed: dist/index.js is missing. Run `vite build` first.');
  process.exit(1);
}

// Each public value export and the dist module it comes from, from the root entry's imports.
const homeOf = new Map(
  [...readFileSync(DIST_INDEX, 'utf8').matchAll(/^import \{([^}]+)\} from "\.\/([^"]+)";$/gm)].flatMap(
    ([, names, module]) => names.split(',').map((name) => [name.trim(), module]),
  ),
);
if (homeOf.size === 0) {
  console.error('Tree-shaking check failed: no exports found in dist/index.js.');
  process.exit(1);
}

/** The folder that owns a dist module: `charts/line-chart`, `plugins/chart-ticks`, `react`, … */
const folderOf = (module) => {
  const parts = module.split('/');
  return ['charts', 'plugins', 'renderers'].includes(parts[0]) ? parts.slice(0, 2).join('/') : parts[0];
};
const PUBLIC_RENDERERS = new Set([...homeOf.values()].map(folderOf).filter((folder) => folder.startsWith('renderers/')));

/** Why `module` must not be in the bundle of an export from `home`, or `undefined` if it may. */
function violation(home, module) {
  const owner = folderOf(module);
  if (owner === home) return undefined;
  if (owner.startsWith('charts/') || owner.startsWith('plugins/')) return `pulls in ${owner}`;
  if (owner === 'react') return 'pulls in the React component';
  if (PUBLIC_RENDERERS.has(owner) && !home.startsWith('charts/')) return `pulls in ${owner}`;
  return undefined;
}

// Typical imports whose sizes are reported, beyond each export on its own.
const SCENARIOS = {
  'line chart (typical)': [
    'ChartGL',
    'lineChart',
    'createColumnsStore',
    'chartTicks',
    'chartGrid',
    'chartTooltip',
    'chartLegend',
    'chartZoom',
    'chartPan',
  ],
  'everything': [...homeOf.keys()],
};

const entries = {};
for (const name of homeOf.keys()) entries[`export-${name}`] = [name];
for (const [label, names] of Object.entries(SCENARIOS)) entries[`scenario-${label}`] = names;

const importPath = JSON.stringify(DIST_INDEX.replaceAll('\\', '/'));
const entryDir = mkdtempSync(join(tmpdir(), 'chart-gl-tree-shaking-'));
let output;
try {
  const input = {};
  for (const [entry, names] of Object.entries(entries)) {
    const file = join(entryDir, `${Object.keys(input).length}.js`);
    writeFileSync(file, `export { ${names.join(', ')} } from ${importPath};\n`);
    input[entry] = file;
  }
  const result = await build({
    root: PACKAGE_ROOT,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false,
      minify: true,
      target: 'es2022',
      modulePreload: false,
      rolldownOptions: {
        input,
        preserveEntrySignatures: 'strict',
        external: (id) => /^react(-dom)?(\/|$)/.test(id),
      },
    },
  });
  output = (Array.isArray(result) ? result[0] : result).output;
} finally {
  rmSync(entryDir, { recursive: true, force: true });
}

const chunks = new Map(output.filter((item) => item.type === 'chunk').map((chunk) => [chunk.fileName, chunk]));

/** The chunks an entry loads: its own and every chunk it statically imports, transitively. */
function closure(chunk, seen = new Set()) {
  if (seen.has(chunk.fileName)) return seen;
  seen.add(chunk.fileName);
  for (const imported of chunk.imports) if (chunks.has(imported)) closure(chunks.get(imported), seen);
  return seen;
}

const DIST_MODULE = /\/chart-gl\/dist\/(.+)$/;
const problems = [];
const sizes = new Map();
for (const chunk of chunks.values()) {
  if (!chunk.isEntry) continue;
  const loaded = [...closure(chunk)].map((fileName) => chunks.get(fileName));
  const modules = loaded.flatMap((item) =>
    Object.entries(item.modules)
      .filter(([, info]) => info.renderedLength > 0)
      .map(([id]) => id.replaceAll('\\', '/').match(DIST_MODULE)?.[1])
      .filter(Boolean),
  );
  const code = loaded.map((item) => item.code).join('\n');
  sizes.set(chunk.name, { minified: code.length, gzipped: gzipSync(code).length, modules: modules.length });

  if (!chunk.name.startsWith('export-')) continue;
  const name = chunk.name.slice('export-'.length);
  const home = folderOf(homeOf.get(name));
  for (const module of modules) {
    const reason = violation(home, module);
    if (reason !== undefined) problems.push(`${name} ${reason} (${module})`);
  }
}

if (problems.length > 0) {
  console.error(`Tree-shaking check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  process.exit(1);
}

const kB = (bytes) => `${(bytes / 1024).toFixed(1)} kB`.padStart(9);
const row = (label, size) => `  ${label.padEnd(30)}${kB(size.minified)} min${kB(size.gzipped)} gzip  ${size.modules} modules`;
const rows = Object.keys(SCENARIOS).map((label) => row(label, sizes.get(`scenario-${label}`)));
if (VERBOSE) for (const name of homeOf.keys()) rows.push(row(name, sizes.get(`export-${name}`)));
console.log(
  `Tree-shaking check passed (${homeOf.size} exports, each bundling only its own modules). ` +
    `Production bundle sizes, D3 included, React excluded:\n${rows.join('\n')}`,
);
