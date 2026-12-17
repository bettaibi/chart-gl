// Shared ESLint configuration for the workspace (FEAT-001 FR 19–25).
//
// `createConfig` takes the project roots as options so the lint tests in lint/tests/ can run
// the exact same rules against fixture copies of the two projects.
import { resolve } from 'node:path';

import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import checkFile from 'eslint-plugin-check-file';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

import { mdxEsm } from './processors/mdx-esm.js';
import { noUnguardedConsole } from './rules/no-unguarded-console.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CODE_FILES = '**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}';

const localPlugin = {
  rules: { 'no-unguarded-console': noUnguardedConsole },
  processors: { 'mdx-esm': mdxEsm },
};

// --- chart-gl module boundaries (Architecture §7, import rules) -----------------------------

const element = (type) => ({ element: { type } });
const PLUGIN_API = { element: { type: 'core' }, file: { categories: 'plugin-api' } };

// What each module of chart-gl/src may import from inside the package. Anything else local is
// a lint error carrying `message`. External packages are governed separately: React by
// `no-restricted-imports` below, runtime dependencies by package.json (D3 submodules only).
const MODULE_BOUNDARIES = [
  {
    from: 'data',
    allow: [element('data'), element('transforms')],
    message: 'data/ may import only data/ and transforms/ (Architecture §7).',
  },
  {
    from: 'transforms',
    allow: [element('transforms'), element('data')],
    message: 'transforms/ may import only transforms/ and data/ (Architecture §7).',
  },
  {
    from: 'gl',
    allow: [element('gl'), element('data')],
    message: 'gl/ may import only gl/ and data/ (Architecture §7).',
  },
  {
    from: 'core',
    allow: [element('core'), element('data'), element('gl')],
    message: 'core/ may import only core/, data/ and gl/; never renderers/, charts/, plugins/ or react/ (Architecture §7).',
  },
  {
    from: 'renderers',
    allow: [element('renderers'), PLUGIN_API, element('gl'), element('data')],
    message: 'renderers/ may import only core/plugin-api, gl/ and data/ (Architecture §7).',
  },
  {
    from: 'chart',
    allow: [PLUGIN_API, element('renderers'), element('transforms'), element('data')],
    message:
      'charts/<name>/ may import only its own folder, core/plugin-api, renderers/, transforms/ and data/; never another chart, a plugin or core internals (Architecture §7, AD-004).',
  },
  {
    from: 'plugin',
    allow: [PLUGIN_API, element('data')],
    message:
      'plugins/<name>/ may import only its own folder, core/plugin-api and data/; never another plugin, a chart, renderers/ or core internals (Architecture §7, AD-004).',
  },
  {
    from: 'react',
    allow: [element('react'), element('core')],
    message: 'react/ may import only react/ and the core; never charts/, plugins/ or renderers/ (Architecture §7).',
  },
];

// The last matching policy decides: each module first disallows every local import with its
// message, then allows its permitted targets.
const boundaryPolicies = [
  ...MODULE_BOUNDARIES.flatMap(({ from, allow, message }) => [
    { from: element(from), disallow: { to: { module: { origin: 'local' } } }, message },
    { from: element(from), allow: { to: allow } },
  ]),
  // index.ts is the public surface: it re-exports from any module.
  { from: { file: { categories: 'entry' } }, allow: { to: { module: { origin: 'local' } } } },
  // Tests may also go through the public entry point, as consumers do.
  { from: { file: { categories: 'test' } }, allow: { to: { file: { categories: 'entry' } } } },
];

// Browser-only globals (DOM, WebGL, rendering) that data/ and transforms/ must not touch.
const BROWSER_ONLY_GLOBALS = Object.keys(globals.browser).filter(
  (name) => !(name in globals.builtin) && !(name in globals.node),
);
const DOM_IN_DATA_MESSAGE = 'data/ and transforms/ must not use DOM or WebGL APIs (Architecture §7).';

// --- Restricted syntax -----------------------------------------------------------------------

const RAW_HTML_MESSAGE =
  'Raw HTML sink: the library never inserts strings as HTML. Use textContent, D3 .text() or DOM nodes (Architecture §11, Trust boundary).';
const RAW_HTML_SINKS = [
  { selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML)$/]', message: RAW_HTML_MESSAGE },
  { selector: 'MemberExpression[property.value=/^(innerHTML|outerHTML)$/]', message: RAW_HTML_MESSAGE },
  { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: RAW_HTML_MESSAGE },
  { selector: "CallExpression[callee.property.name='html']", message: RAW_HTML_MESSAGE },
];
const NO_DANGEROUSLY_SET_INNER_HTML = {
  selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
  message: 'dangerouslySetInnerHTML is not allowed: render content through JSX (team security baseline).',
};
const DOCS_IMPORT_RULE = [
  'error',
  {
    patterns: [
      {
        regex: '^chart-gl/|(^|/)chart-gl/(src|dist)(/|$)',
        message:
          "Import the package by name only (`from 'chart-gl'`), exactly as a consumer does (Architecture §7, §13).",
      },
    ],
  },
];
const NO_JSX_OUTSIDE_REACT = {
  selector: 'JSXElement, JSXFragment',
  message: 'JSX belongs in chart-gl/src/react/ only: React is not used anywhere else in the library (Architecture §7).',
};

// --- Configuration ---------------------------------------------------------------------------

/**
 * @param {object} [options]
 * @param {string} [options.libRoot] Path of the chart-gl package, relative to the repository root.
 * @param {string} [options.docsRoot] Path of the chart-gl-doc site, relative to the repository root.
 * @param {string[]} [options.ignores] Extra paths to ignore.
 */
export function createConfig({ libRoot = 'chart-gl', docsRoot = 'chart-gl-doc', ignores = [] } = {}) {
  const src = `${libRoot}/src`;

  return defineConfig(
    {
      ignores: [
        '**/node_modules/',
        '**/dist/',
        '**/.next/',
        '**/out/',
        '**/next-env.d.ts',
        'time-chart/',
        '.claude/',
        `${docsRoot}/content/api/`,
        ...ignores,
      ],
    },

    // Baseline for every linted file.
    {
      files: [CODE_FILES],
      extends: [js.configs.recommended, ...tseslint.configs.recommended],
      plugins: { 'check-file': checkFile },
      languageOptions: { globals: { ...globals.node } },
      rules: {
        // Named exports only (Architecture §7, Code conventions). Framework-mandated default
        // exports are re-allowed further down.
        'no-restricted-exports': [
          'error',
          {
            restrictDefaultExports: {
              direct: true,
              named: true,
              defaultFrom: true,
              namedFrom: true,
              namespaceFrom: true,
            },
          },
        ],
        '@typescript-eslint/naming-convention': [
          'error',
          { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
          { selector: 'import', format: null },
          { selector: 'variable', format: ['camelCase', 'PascalCase', 'UPPER_CASE'] },
          { selector: 'function', format: ['camelCase', 'PascalCase'] },
          { selector: 'parameter', format: ['camelCase', 'PascalCase'], leadingUnderscore: 'allow' },
          { selector: 'typeLike', format: ['PascalCase'] },
          { selector: 'enumMember', format: ['PascalCase', 'UPPER_CASE'] },
          { selector: ['property', 'method', 'accessor'], format: null },
        ],
        'check-file/folder-naming-convention': [
          'error',
          {
            [`${libRoot}/**/`]: 'KEBAB_CASE',
            [`${docsRoot}/!(app)/**/`]: 'KEBAB_CASE',
            [`${docsRoot}/app/**/`]: 'NEXT_JS_APP_ROUTER_CASE',
            'lint/**/': 'KEBAB_CASE',
          },
        ],
      },
    },
    {
      files: [CODE_FILES],
      ignores: ['**/_meta.{js,jsx,ts,tsx}'],
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          { [CODE_FILES]: 'KEBAB_CASE' },
          { ignoreMiddleExtensions: true },
        ],
      },
    },

    // chart-gl/src: the library.
    {
      files: [`${src}/**/*.{ts,tsx}`],
      plugins: { boundaries, local: localPlugin },
      languageOptions: { globals: { ...globals.browser } },
      settings: {
        'boundaries/root-path': REPO_ROOT,
        'boundaries/elements': [
          { type: 'data', pattern: `${src}/data`, partialMatch: false },
          { type: 'transforms', pattern: `${src}/transforms`, partialMatch: false },
          { type: 'gl', pattern: `${src}/gl`, partialMatch: false },
          { type: 'core', pattern: `${src}/core`, partialMatch: false },
          { type: 'renderers', pattern: `${src}/renderers`, partialMatch: false },
          { type: 'chart', pattern: `${src}/charts/*`, partialMatch: false, capture: ['name'] },
          { type: 'plugin', pattern: `${src}/plugins/*`, partialMatch: false, capture: ['name'] },
          { type: 'react', pattern: `${src}/react`, partialMatch: false },
        ],
        'boundaries/files': [
          { category: 'entry', pattern: `${src}/index.ts` },
          { category: 'plugin-api', pattern: [`${src}/core/plugin-api.ts`, `${src}/core/plugin-api/**`] },
          { category: 'test', pattern: [`${src}/**/*.test.{ts,tsx}`, `${src}/**/*.test-d.ts`] },
        ],
        'import/resolver': { typescript: { project: `${libRoot}/tsconfig.json` } },
      },
      rules: {
        'boundaries/dependencies': [
          'error',
          { default: 'disallow', checkUnknownLocals: true, policies: boundaryPolicies },
        ],
        // Every file belongs to a module of Architecture §7.
        'boundaries/no-unknown-files': 'error',
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^react(-dom)?(/|$)',
                message: 'React may be imported only in chart-gl/src/react/ (Architecture §7).',
              },
            ],
          },
        ],
        'no-restricted-syntax': ['error', ...RAW_HTML_SINKS, NO_DANGEROUSLY_SET_INNER_HTML, NO_JSX_OUTSIDE_REACT],
        'local/no-unguarded-console': 'error',
      },
    },
    {
      files: [`${src}/react/**/*.{ts,tsx}`],
      rules: {
        'no-restricted-imports': 'off',
        'no-restricted-syntax': ['error', ...RAW_HTML_SINKS, NO_DANGEROUSLY_SET_INNER_HTML],
      },
    },
    {
      files: [`${src}/data/**/*.{ts,tsx}`, `${src}/transforms/**/*.{ts,tsx}`],
      rules: {
        // Values (`document`, `window`, …) and types (`WebGL2RenderingContext`, `HTMLElement`, …).
        'no-restricted-globals': [
          'error',
          ...BROWSER_ONLY_GLOBALS.map((name) => ({ name, message: DOM_IN_DATA_MESSAGE })),
        ],
        '@typescript-eslint/no-restricted-types': [
          'error',
          { types: Object.fromEntries(BROWSER_ONLY_GLOBALS.map((name) => [name, DOM_IN_DATA_MESSAGE])) },
        ],
      },
    },

    // chart-gl-doc: the documentation site.
    {
      files: [`${docsRoot}/**/*.{ts,tsx,js,mjs}`],
      languageOptions: { globals: { ...globals.browser, ...globals.node } },
      rules: {
        'no-restricted-imports': DOCS_IMPORT_RULE,
        'no-restricted-syntax': ['error', NO_DANGEROUSLY_SET_INNER_HTML],
      },
    },
    // MDX pages: their import/export statements and any body line setting dangerouslySetInnerHTML
    // are linted (lint/processors/mdx-esm.js).
    {
      files: [`${docsRoot}/**/*.mdx`],
      plugins: { local: localPlugin },
      processor: 'local/mdx-esm',
    },
    {
      files: [`${docsRoot}/**/*.mdx/*.mdxesm`],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: {
        'no-restricted-imports': DOCS_IMPORT_RULE,
        'no-restricted-syntax': ['error', NO_DANGEROUSLY_SET_INNER_HTML],
      },
    },

    // Default exports that frameworks and tools require.
    {
      files: [
        `${docsRoot}/app/**/{page,layout,not-found,error,global-error,loading,template,default}.{ts,tsx}`,
        `${docsRoot}/**/_meta.{js,jsx,ts,tsx}`,
        '**/{eslint,vite,vitest,next,postcss,tailwind}.config.{js,mjs,cjs,ts,mts}',
      ],
      rules: { 'no-restricted-exports': 'off' },
    },
  );
}
