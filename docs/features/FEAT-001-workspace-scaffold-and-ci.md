---
id: FEAT-001
title: Workspace scaffold and CI quality gates
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-001 — Workspace scaffold and CI quality gates

## 1. Summary

This feature creates the two projects every other feature lands in: the `chart-gl` npm package and the `chart-gl-doc` documentation site, linked in one pnpm workspace. It also sets up the quality gates every pull request must pass: typecheck, lint with module-boundary and raw-HTML-sink rules, unit and type tests, the library build, the docs static build, and a docs preview deploy. Nothing renders a chart yet. What this feature delivers is a repository where the architecture's rules are enforced by CI from the first commit, plus the docs plumbing (generated API reference, live-example harness) that later features fill in.

## 2. User story

> As a **maintainer**, I want a workspace where the package, the docs site and the architecture's module rules are built and checked on every pull request, so that every later feature lands into a structure that can't quietly drift from `Architecture.md`.

## 3. Context

- The repository has no `chart-gl/` or `chart-gl-doc/` yet. It contains only `time-chart/` (legacy source being extracted, Architecture §7), `docs/`, `LICENSE` (MIT, the repository owner's copyright), `README.md` and `prompt.md`.
- Governing sections:
  - Architecture §6 — technology stack.
  - Architecture §7 — repository structure, import rules and enforcement.
  - Architecture §11 — CSP, raw-HTML sinks, supply chain, build hygiene, licensing.
  - Architecture §13 — documentation rules.
  - Architecture §14 — the test layers that gate merge.
  - Architecture §16 — environments, package output, docs headers.
  - AD-010 (ESM-only output, D3 as dependencies), AD-011 (tests opted in for the library), AD-012 (static Nextra export on Vercel, TypeDoc API reference).
- The upstream TimeChart MIT notice must be kept in the repository (Architecture §11 Licensing). No notice is in the repository today: `time-chart/` has no license file, and the root `LICENSE` names only the current owner.
- The team frontend conventions (`.claude/skills/frontend-conventions`) apply to both projects: kebab-case files, named exports only, components as function declarations with `interface` props, the docs-site security baseline (no `dangerouslySetInnerHTML`, no source maps or console output in production).
- Publishing to npm, Changesets and the production docs deploy belong to FEAT-036, not to this feature.
- Docs hosting changed from Cloudflare Pages to Vercel on 2026-12-15 (user requirement; AD-012 revised). Requirements 12 and 29 and the preview criteria below reflect the change.

## 5. Functional requirements

**Workspace**

1. The repository root is a pnpm 10 workspace containing two projects, `chart-gl/` and `chart-gl-doc/`, laid out as in Architecture §7. Tooling targets Node.js 24 LTS. The lockfile is committed.
2. `chart-gl-doc` depends on `chart-gl` through `workspace:*`. A local development command runs the docs site against the live-linked package source, so edits to the package show up in the docs without a publish (Architecture §16, Local).

**Package (`chart-gl/`)**

3. `chart-gl/src/` has the module folders of Architecture §7: `data/`, `transforms/`, `gl/`, `core/`, `renderers/`, `charts/`, `plugins/`, `react/`, plus `index.ts` as the single entry point. Empty folders may hold a placeholder until their features land.
4. The package builds with Vite in library mode to ESM-only JavaScript with `.d.ts` type declarations and source maps (AD-010, Architecture §16). Shipping source maps is a deliberate exception to the team rule (Architecture §11, Build hygiene).
5. The package `exports` map exposes only the root entry. Importing any other path from outside the package fails to resolve (Architecture §7, Enforcement).
6. The package declares `sideEffects: false` (Architecture §12, Bundle).
7. `react` and `react-dom` are peer dependencies with range `^18 || ^19`. The only allowed runtime dependencies are D3 submodules, each added by the feature that first uses it. Adding any other runtime dependency is an architecture change (Architecture §11, Supply chain).
8. TypeScript 5 runs in `strict` mode for both projects.
9. The build keeps a `'use client'` directive at the top of the module that will hold `ChartGL`. A placeholder export under `react/` proves this until FEAT-009 replaces it (Architecture §16, Package output).

**Docs site (`chart-gl-doc/`)**

10. The docs site is Next.js (App Router) with Nextra's docs theme, configured for static export (`output: 'export'`, AD-012).
11. Navigation has the content sections of Architecture §13: Getting started, Concepts, Charts, Plugins, Guides and API reference. Sections may hold a stub page until their owning features fill them.
12. `chart-gl-doc/vercel.json` sends the team CSP and security headers on every path (Architecture §16, Docs headers). The policy includes `script-src 'self' 'unsafe-inline'` (the docs-only exception, Architecture §11), `style-src 'self' 'unsafe-inline'` and `worker-src 'self' blob:` (Architecture §4).
13. Production docs builds emit no source maps and strip `console` output (Architecture §11, Build hygiene).
14. Custom example controls use Tailwind and dandy-ui. *Assumption (Architecture §19):* if dandy-ui's CSS conflicts with the Nextra theme, plain Tailwind is used instead; the impact stays inside the docs.
15. The docs site imports the package only by name (`chart-gl`), never by a path inside `chart-gl/src` (Architecture §7, §13).

**API reference**

16. The docs build generates the API reference from the package's TSDoc with TypeDoc (Markdown output) and publishes it in the API reference section. It regenerates on every docs build, so the reference can't drift from the types (Architecture §13, AD-012).

**Live-example harness**

17. A docs page can include a live example: a single client-component file that renders on the page and whose exact source is shown beside it. There's one copy of the code, so the shown code is the running code (Architecture §13, Rules).
18. The harness is demonstrated with one trivial example that doesn't use a chart. Chart examples arrive with their features.

**Lint and typecheck**

19. ESLint enforces the import rules in the Architecture §7 table as boundary zones. Any import the table forbids fails lint. The rule doing the most work: `charts/` and `plugins/` may reach the core only through `core/plugin-api` (AD-004).
20. Lint fails if React is imported anywhere in `chart-gl/src` outside `react/`.
21. Lint fails if code in `data/` or `transforms/` references DOM or WebGL globals such as `window`, `document` or `WebGL2RenderingContext` (Architecture §7: these modules must not use DOM APIs or WebGL). The mechanism is the implementer's call.
22. Lint fails on raw-HTML sinks in `chart-gl/src`: `innerHTML`, `outerHTML`, `insertAdjacentHTML` and D3 `.html()` (Architecture §11, Trust boundary).
23. Lint fails on default exports and enforces the team naming conventions in both projects (Architecture §7, Code conventions).
24. Lint fails on direct `console` use in `chart-gl/src` that isn't confined to development-only diagnostics, because the library never writes to the console unconditionally (Architecture §11). The mechanism is the implementer's call, for example one designated dev-diagnostics module.
25. Lint fails on `dangerouslySetInnerHTML` in `chart-gl-doc` (team security baseline).

**Tests**

26. Vitest runs unit tests and type tests (`expectTypeOf`) for `chart-gl` (AD-011, Architecture §14). A DOM-capable test environment is available for the `core/` and `react/` tests later features write.
27. At least one sample unit test and one sample type test run in CI, proving the wiring. Later features replace them.

**Continuous integration**

28. Every pull request runs, and must pass before merge: typecheck, lint, unit and type tests, the library build, and the docs static build (Architecture §14 "Gates merge", §16 Flow step 1). The docs build compiles every example, so a broken public import fails CI.
29. Every pull request gets a docs preview deployment on Vercel, through Vercel's GitHub integration, and its URL is posted to the pull request (Architecture §16, Preview). Connecting Vercel must not deploy `main` to production: production docs deploy only on release (FEAT-036).

**Licensing**

30. The upstream huww98/TimeChart MIT license text, with its copyright notice reproduced verbatim from upstream, is added to the repository (for example a `NOTICE` file or a section of `LICENSE`). It's referenced as the origin of the `time-chart/`-derived code (Architecture §11, Licensing). Putting the notice in the published package is FEAT-036's job.

## 6. Acceptance criteria

**Happy path**
- **Given** a fresh clone with Node.js 24 and pnpm 10 **When** the maintainer installs dependencies and runs the local docs command **Then** the docs site serves locally with all six top-level sections in its navigation.
- **Given** the workspace **When** the library build runs **Then** `chart-gl` outputs ESM JavaScript, `.d.ts` files and source maps, and no CommonJS output.
- **Given** the built package **When** its `package.json` is inspected **Then** `exports` has only the root entry, `sideEffects` is `false`, and `react`/`react-dom` are peer dependencies with range `^18 || ^19`.
- **Given** the built package **When** the output module holding the placeholder `ChartGL` export is inspected **Then** its first statement is the `'use client'` directive.
- **Given** the docs static build **When** it finishes **Then** the export contains an API reference section generated from the package's TSDoc, including the placeholder export's TSDoc text.
- **Given** the docs page that hosts the trivial live example **When** it's opened **Then** the example renders, and the source shown beside it is character-for-character the file that rendered it.
- **Given** a pull request **When** CI runs **Then** typecheck, lint, unit and type tests, library build and docs build each run as a merge-gating check, and Vercel posts a docs preview URL to the pull request.

**Validation (lint gates)**
- **Given** a file in `chart-gl/src/plugins/` that imports from `chart-gl/src/core/` other than `core/plugin-api` **When** lint runs **Then** it fails and names the boundary violated.
- **Given** a file in `chart-gl/src/charts/` that imports from another chart folder **When** lint runs **Then** it fails.
- **Given** a file in `chart-gl/src/core/` that imports `react` **When** lint runs **Then** it fails.
- **Given** a file in `chart-gl/src/data/` that references `document` **When** lint runs **Then** it fails.
- **Given** any file in `chart-gl/src` that assigns `element.innerHTML` or calls `selection.html(...)` **When** lint runs **Then** it fails.
- **Given** a module with a default export in either project **When** lint runs **Then** it fails.
- **Given** a direct `console.log` call in `chart-gl/src` outside development-only diagnostics **When** lint runs **Then** it fails.
- **Given** a docs page that imports from `chart-gl/src/...` instead of `chart-gl` **When** the docs build or lint runs **Then** it fails.

**Docs hardening**
- **Given** the docs production build **When** the output is inspected **Then** it contains no `.map` files, and no `console.*` calls remain in the emitted application scripts.
- **Given** the deployed docs preview **When** its response headers are inspected **Then** the `Content-Security-Policy` header matches the team policy in `vercel.json`.
- **Given** the deployed docs preview **When** every page is loaded in a browser with the console open **Then** there are no CSP violation reports (see open question on Next.js inline scripts).

**Errors**
- **Given** a pull request with a failing unit test **When** CI runs **Then** the test check fails and the pull request can't be merged.
- **Given** a pull request from a fork **When** CI runs **Then** the gates run and report, and Vercel deploys a preview only after a team member authorizes it.
- **Given** a push to `main` **When** Vercel is connected **Then** no production docs deployment starts.

## 7. Developer and reader experience

- A contributor gets the full local loop with one install and one dev command: docs site plus live-linked package.
- Lint messages for boundary violations name the rule (for example "plugins may only import core/plugin-api"), so a contributor knows what to change without reading Architecture §7.
- A docs reader sees the six sections in the sidebar, even where a section only has a stub page.

## 8. Frontend scope

All of this feature is client-side library and docs-site tooling, implemented by the Frontend Expert.

- Workspace root: pnpm workspace definition, shared TypeScript base config, shared ESLint config, Node and pnpm version pinning, committed lockfile.
- `chart-gl/`: Vite library-mode config (ESM-only, declarations, source maps, `'use client'` preserved), `package.json` (`exports`, `sideEffects`, peers), `src/` folder skeleton, `index.ts`, placeholder `react/` export, Vitest config with a DOM-capable environment, sample unit and type tests.
- `chart-gl-doc/`: Next.js App Router with Nextra docs theme, static export, section skeleton, Tailwind and dandy-ui, `vercel.json` (headers and build settings), production build without source maps or console output.
- TypeDoc (Markdown) generation wired into the docs build.
- The live-example harness and one non-chart example.
- ESLint rules for requirements 19–25.
- GitHub Actions workflow for pull requests: the merge gates. Previews come from Vercel's GitHub integration.
- The upstream TimeChart license notice in the repository.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely at build and CI time.

## 10. Public API contract

This feature fixes the package-level contract later features build on. It adds no functional exports.

| Aspect | Contract |
|---|---|
| Package name | `chart-gl`, pending the open question below |
| Module format | ESM only, with `.d.ts` and source maps |
| Entry points | Root only (`exports["."]`). Deep imports fail to resolve |
| Side effects | `sideEffects: false` |
| Peer dependencies | `react`, `react-dom` at `^18 \|\| ^19` |
| Runtime dependencies | D3 submodules only, each added by the feature that uses it |
| Client boundary | The module that will hold `ChartGL` keeps `'use client'` in its built output |

## 12. Security requirements

- The docs site ships the team CSP and security headers unchanged, so every live example doubles as a CSP compatibility check (Architecture §11, CSP).
- Raw-HTML sinks are rejected by lint in `chart-gl/src` (Architecture §11). `dangerouslySetInnerHTML` is rejected in the docs (team baseline).
- Production docs builds emit no source maps and no console output. The package ships source maps on purpose (Architecture §11, Build hygiene).
- No deploy credentials are stored in the repository or in GitHub Actions secrets: Vercel's GitHub integration deploys the previews.
- Runtime dependencies are limited to D3 submodules, and the lockfile is committed (Architecture §11, Supply chain).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Boundary or sink violation | Lint check fails with the rule's message, and the pull request is blocked |
| Type error in either project | Typecheck fails, and the pull request is blocked |
| Docs example imports something the package doesn't export | Docs build fails, and the pull request is blocked |
| Vercel unavailable during a preview deploy | Vercel's status on the pull request fails visibly. The CI gates still report their own results |
| Fork pull request | Vercel waits for a team member to authorize the preview. The CI gates run as usual |
| Vercel project not connected | No preview is deployed. The CI gates run as usual |

## 15. Edge cases

- **The `time-chart/` folder stays in the repository.** It must not be picked up by the workspace, the lint boundaries, typecheck or the tests. It's legacy source and is removed later as housekeeping (Architecture §21, step 7).
- **Empty module folders.** Lint zones must still apply when the first file lands. A placeholder file must not trip the boundary rules.
- **Docs build with almost no exports.** TypeDoc generation must succeed while the package exports only the placeholder.

## 16. Dependencies

- **None** on other features. This is the root of the dependency graph.
- **External — Vercel:** a Vercel project connected to the repository through Vercel's GitHub integration, with the project settings listed in the README, configured by the maintainer. The preview deploy can't be verified without it.
- **External — GitHub:** repository settings that make the CI checks required for merge, configured by the maintainer.
- **External — npm registry:** confirming the package name is available (open question). This is a read-only check, and nothing is published by this feature.

## 17. Out of scope

- Changesets, the "Version packages" PR, npm publishing, production docs deploy, and the license notice inside the published package (FEAT-036).
- Any chart, core, data or plugin behaviour (FEAT-002 onward).
- Concepts pages, guides and Getting started content (FEAT-015). This feature only creates the section skeleton.
- The performance page (FEAT-016).
- Browser-based rendering tests, visual regression and e2e (Architecture §14, "Not in v1").
- Deleting `time-chart/`. That's housekeeping after the extraction features land.

## 18. Test scenarios

- Install, build the library, build the docs: all succeed from a clean clone.
- Inspect built package metadata and output (format, `exports`, `sideEffects`, peers, `'use client'`, source maps).
- Try to import `chart-gl/src/core` from a consumer fixture and from a docs page: resolution fails.
- One deliberate violation per lint rule (requirements 19–25), each checked to fail lint with a clear message.
- Break a sample unit test and a sample type test: CI fails.
- Open the preview deployment: check the headers, check the console for CSP violations on every stub page and on the live-example page.
- Live-example page: change the example file and confirm the rendered output and the displayed source change together.
- Docs production build: confirm no `.map` files and no console calls in the output.

## 19. Definition of done

- [ ] Functional requirements 1–30 implemented
- [ ] Acceptance criteria satisfied, including one negative check per lint rule
- [ ] CI checks configured as required for merge on `main`
- [ ] Docs preview deploys on pull requests and serves the team CSP with no violations, or the open question below is resolved and recorded
- [ ] Sample unit and type tests running in CI (AD-011)
- [ ] Upstream TimeChart license notice present in the repository
- [ ] The commands for local development, build, test and lint are documented in the repository README
- [ ] No functional code written beyond placeholders

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Is the npm name `chart-gl` available, or is a scope (`@<scope>/chart-gl`) needed? (Architecture §20) | No for starting; **yes before merge**, because the name is written into `package.json` and every docs import | Maintainer runs `npm view chart-gl` |
| Which Next.js major does the current Nextra release support? (Architecture §20) | No. It's a lookup at scaffold time | Implementer checks Nextra's peer dependencies and records the chosen versions in the README |
| Next.js App Router pages usually include inline bootstrap scripts. Under the team's `script-src 'self'`, with no nonce (a static export has no server to issue one), those scripts may be blocked, breaking every docs page. Does the static export run under the unchanged team CSP? | No for starting; **yes for the CSP acceptance criteria**. If it fails, the CSP or the docs framework approach must change, which is an architecture decision (Architecture §11, AD-012) | Implementer verifies on the first preview deploy. If it fails, raise it to the Architect, possibly with a Researcher question on CSP hashes for static Next.js exports |
| Do dandy-ui's styles conflict with the Nextra theme? | No. Fallback to plain Tailwind is already decided (Architecture §19) | Implementer, at scaffold time |
| The upstream copyright line to reproduce in the notice | No. Copy it verbatim from huww98/TimeChart's LICENSE | Implementer. The broader clearance question in Architecture §20 belongs to FEAT-036 |
| Vercel preview deployments are publicly reachable unless the project's Deployment Protection requires sign-in. Architecture §20 blocks a "public docs deploy" until the time-chart provenance/licensing question is cleared. Should previews require Vercel sign-in (Standard Protection) until then? Also recorded in FEAT-036 §20. | No for building the pipeline. Yes for exposing preview URLs before clearance | Repository owner |
