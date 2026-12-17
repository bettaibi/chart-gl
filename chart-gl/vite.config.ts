import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

import packageJson from './package.json' with { type: 'json' };

// Peers and runtime dependencies (React, D3 submodules) stay external: consumers install them.
const EXTERNAL_PACKAGES = Object.keys({
  ...packageJson.peerDependencies,
  ...('dependencies' in packageJson ? (packageJson.dependencies as Record<string, string>) : {}),
});

const isExternal = (id: string) =>
  EXTERNAL_PACKAGES.some((name) => id === name || id.startsWith(`${name}/`));

// React 18 for the react-18 test project, installed by the private workspace package in
// test/react-18 so that react-dom 18 gets React 18 as its peer (FEAT-009).
const REACT_18_MODULES = fileURLToPath(new URL('./test/react-18/node_modules/', import.meta.url)).replaceAll('\\', '/');

export default defineConfig({
  build: {
    target: 'es2022',
    // The package ships source maps on purpose (Architecture §11, Build hygiene).
    sourcemap: true,
    // Consumers minify; readable output keeps the shipped source maps useful.
    minify: false,
    // In watch mode (pnpm dev) keep the declarations that tsc --watch writes into dist/.
    emptyOutDir: !process.argv.includes('--watch'),
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
    },
    rolldownOptions: {
      external: isExternal,
      // Rolldown keeps 'use client' under preserveModules but warns that it might not.
      // scripts/verify-package-output.js checks the built output instead.
      checks: { moduleLevelDirective: false },
      output: {
        // One output file per source module: keeps `'use client'` scoped to the ChartGL
        // module (Architecture §16) and lets consumers tree-shake per module.
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
      },
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['src/core/**', 'src/react/**'],
          typecheck: {
            enabled: true,
            include: ['src/**/*.test-d.ts'],
            tsconfig: './tsconfig.json',
          },
        },
      },
      {
        extends: true,
        test: {
          // The core's tests, and the React tests against React 19 (the package's dev dependency).
          name: 'dom',
          environment: 'happy-dom',
          include: ['src/core/**/*.test.{ts,tsx}', 'src/react/**/*.test.{ts,tsx}'],
          env: { EXPECTED_REACT_MAJOR: '19' },
        },
      },
      {
        extends: true,
        resolve: {
          alias: [
            { find: /^react-dom(\/.*)?$/, replacement: `${REACT_18_MODULES}react-dom$1` },
            { find: /^react(\/.*)?$/, replacement: `${REACT_18_MODULES}react$1` },
          ],
        },
        test: {
          // The React tests again, against React 18: the peer range is ^18 || ^19 (Architecture §4).
          name: 'react-18',
          environment: 'happy-dom',
          include: ['src/react/**/*.test.{ts,tsx}'],
          setupFiles: ['src/react/react-18-setup.test-helpers.ts'],
          env: { EXPECTED_REACT_MAJOR: '18' },
        },
      },
    ],
  },
});
