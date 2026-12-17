# chart-gl

a webGL based React Chart Library

This repository is a pnpm workspace with two projects:

| Folder | What it is |
|---|---|
| `chart-gl/` | The `chart-gl` npm package: ESM only, with type declarations and source maps |
| `chart-gl-doc/` | The documentation site: Next.js App Router with Nextra, exported as static files and hosted on Vercel |

Other folders: `lint/` holds the shared ESLint config and its rule tests, `docs/` holds the architecture and feature specs, and `time-chart/` is legacy source kept for extraction. No tool builds, lints or tests `time-chart/`.

## Requirements

- Node.js 24 (see `.nvmrc`)
- pnpm 10. The exact version is pinned in `package.json` (`packageManager`), so `corepack enable` selects it.

## Commands

Run these from the repository root.

| Command | What it does |
|---|---|
| `pnpm install` | Installs both projects. CI runs `pnpm install --frozen-lockfile`. |
| `pnpm dev` | Builds the package once, then watches it and runs the docs site at http://localhost:3000. Edits under `chart-gl/src` show up in the docs without publishing. |
| `pnpm build` | Builds the package, then the docs site. |
| `pnpm build:lib` | Builds the package into `chart-gl/dist` and checks the output (ESM only, root-only `exports`, `sideEffects: false`, peers, `'use client'` kept). |
| `pnpm build:docs` | Builds the package, regenerates the API reference with TypeDoc, then exports the docs site to `chart-gl-doc/out` and checks it (no source maps, the CSP in `vercel.json`, every section present). |
| `pnpm test` | Runs the package's Vitest unit tests and type tests. |
| `pnpm typecheck` | Builds the package (the docs check against its declarations), then typechecks both projects. |
| `pnpm lint` | Runs ESLint on both projects, then the tests that prove each lint rule rejects what it should. |

## Chosen versions

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24 | |
| pnpm | 10.22.0 | |
| TypeScript | 5.9 | TypeScript 7 exists, but typescript-eslint supports only versions below 6.1. |
| Vite | 8.4 | Library mode with Rolldown. |
| Vitest | 5.1 | Uses happy-dom for the DOM tests, because jsdom 31 needs Node.js 24.15 or later. |
| React (dev and docs) | 19.3 | The package accepts React `^18 \|\| ^19` as a peer. |
| Next.js | 16.5.2 | Nextra 4.6.1 requires `next >=14`. |
| Nextra, nextra-theme-docs | 4.6.1 | |
| Tailwind CSS | 4.3 | |
| TypeDoc | 0.28 | With typedoc-plugin-markdown 4.14, which writes MDX pages for the API reference. |
| ESLint | 10.17 | With typescript-eslint 8.76, eslint-plugin-boundaries 7.4 and eslint-plugin-check-file 3.3. |

`pnpm-workspace.yaml` pins `zod` to `~4.3.6` for Nextra and its theme. Newer zod releases (4.4.3 and later were tested) make the theme's layout reject its own props, which breaks every docs page at build time. Remove the override once a Nextra release fixes this.

## Working in the package

- Module folders and what each may import are listed in Architecture §7 and enforced by `lint/config.js`. A boundary violation fails lint with a message naming the rule.
- Relative imports end in `.js`, even from `.ts` files (`import { x } from './x.js'`). The package compiles with `moduleResolution: NodeNext`, so its declarations resolve for every consumer.
- The package never writes to the console unconditionally. Wrap development diagnostics in `if (process.env.NODE_ENV !== 'production') { … }`, and lint accepts them.

## Writing docs

- Pages are MDX files under `chart-gl-doc/content/`. Each section's `_meta.ts` sets the sidebar order.
- Import the package by name only: `import { ChartGL } from 'chart-gl'`.
- The API reference under `content/api/` is generated on every docs build. Don't edit it, and don't commit it.
- `chart-gl-doc/public/llms.txt` is served at `/llms.txt`. It's a single-file guide for AI coding agents that use chart-gl. Update it when the public API changes.
- To add a live example, add a client component to `chart-gl-doc/src/examples/<name>.tsx`, register it in `src/examples/example-registry.ts` under the same name, and use `<LiveExample name="<name>" />` on a page. The page shows that file as the example's source, and the docs build fails if a registry name doesn't match the file its component comes from.

## Release performance check

Before each release, the maintainer runs the docs site's performance benchmark page (`/benchmark/`) on reference-class hardware. The procedure is on that page, under **Release check**, and is written in `chart-gl-doc/content/benchmark.mdx`. Results are recorded in [`docs/performance/release-checks.md`](docs/performance/release-checks.md).

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. Each of these jobs is a separate check: `typecheck`, `lint`, `test`, `build-lib` and `build-docs`.

To make them block merging, add all five as required status checks in the branch protection rule for `main`.

## Docs hosting on Vercel

The docs site is hosted on Vercel, which isn't connected yet. `chart-gl-doc/vercel.json` holds the settings that belong in the repository:
- build the package, then the docs
- serve `out/` as plain static files (`"framework": null`)
- add a trailing slash to page paths
- send the team CSP and security headers on every response. The docs' `script-src` also allows `'unsafe-inline'`, because Next.js's static export uses inline scripts and pages don't hydrate without them
- turn off Vercel's deployments of `main`, so connecting the project never publishes production docs. Production docs deploy only on a release, through the release pipeline (FEAT-036).

Once the project is connected, Vercel's GitHub integration deploys a preview of every pull request and comments its URL on the pull request. A pull request from a fork waits until a team member authorizes its deployment. The repository holds no deploy credentials.

To connect the project, a maintainer must set these in the Vercel project settings, because `vercel.json` can't hold them:

1. **Root Directory:** `chart-gl-doc`. Keep "Include files outside the root directory" on, because the build needs the `chart-gl` package.
2. **Node.js Version:** `24.x`, to match `.nvmrc` and CI. Vercel defaults to a newer major.
3. **Environment variable:** `ENABLE_EXPERIMENTAL_COREPACK=1`, so Vercel installs the pnpm version pinned in `packageManager` instead of picking one from the lockfile.
4. **Vercel Toolbar:** off for preview deployments. The toolbar loads scripts from `vercel.live`, which the team CSP blocks.
5. **Deployment Protection:** decide whether preview URLs require sign-in (Standard Protection) or are public.

Check the first preview against `docs/features/things-to-flag.md` (FEAT-001), which lists what hasn't been verified on Vercel yet.

## License

MIT, see `LICENSE`. Parts of the code derive from TimeChart. Its MIT notice is reproduced in `NOTICE`.
