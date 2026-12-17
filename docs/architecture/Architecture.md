# Architecture — chart-gl

| | |
|---|---|
| **Status** | Draft |
| **Last updated** | 2026-12-17 |
| **Applies to** | This repository: `chart-gl/` (npm package), `chart-gl-doc/` (documentation site), and the extraction of `time-chart/` |
| **Related** | `prompt.md` (product brief); team frontend conventions (`.claude/skills/frontend-conventions`); upstream [huww98/TimeChart](https://github.com/huww98/TimeChart) (MIT), from which `time-chart/` derives |
| **Diagrams** | [diagrams.md](diagrams.md) — drawn from §5 and §8 of this document |

---

## 1. Overview

chart-gl is a React charting library that renders high-cardinality data — millions of points — on the GPU through WebGL2, so pan, zoom and hover stay smooth where CPU-bound canvas and SVG libraries stall. It is published to npm as a single package whose only React export is one component, `ChartGL`. Everything a chart does — what it draws, how it zooms, whether it has a tooltip — is contributed by **plugins** passed in a `plugins` array. Chart types (line, bar, heatmap, …) are plugins too.

Internally the package is a framework-free **chart core** extracted and refactored from the `time-chart/` codebase (itself a fork of huww98/TimeChart). The core owns a host element with a shadow root holding three stacked surfaces — a WebGL2 canvas, an SVG overlay and an event surface — plus a viewport with d3-scale instances, a frame-coalesced render loop, typed data stores, and a plugin host. A thin React layer mounts the core once and from then on talks to it only through its imperative API; React never re-creates or re-renders the chart.

The repository is a pnpm workspace with two top-level projects: `chart-gl/` (TypeScript, Vite library mode) and `chart-gl-doc/` (Next.js + Nextra, statically exported), where every component and plugin is documented with live examples.

## 2. Product goals

- **Render millions of data points smoothly** by delegating rendering of high-cardinality marks to the GPU.
- **Be easy to use:** one component, `ChartGL`, configured by props and a `plugins` array.
- **"Everything is a plugin":** chart types, interactions (zoom, pan, tooltip) and decorations (grid, ticks, labels, legend) are all plugins, and built-in plugins have no privileges custom ones lack.
- **Be D3-compatible:** the library uses D3 modules (d3-scale, d3-axis, d3-shape, …) and exposes D3 objects — scales, a D3-selectable SVG layer — so plugin authors can build with D3 utilities and components.
- **Be extensible:** application developers can write their own plugins and their own chart types from the same building blocks the built-ins use.
- **Keep React out of the hot path:** after mount, all updates and interaction go through the chart's native imperative API (`chart.update()` and friends), which is exposed and documented.
- **Ship the chart types the product needs:** line, area, stacked area, bar, stacked bar, histogram, accuracy curve, design-space scatter, t-SNE plot, PCA visualization, attention heatmap, pie, radar, nucleotide logo.
- **Document everything:** every exported component, plugin, chart type, option and imperative API is documented with a runnable example.

Core journeys:

1. An application developer installs `chart-gl`, renders `<ChartGL plugins={[lineChart(), chartZoom(), chartTooltip()]} series={…} />`, and gets an interactive chart over a million points.
2. The developer streams new data into a live chart through the ref handle (`append`, then `update()`), with no React render per update.
3. The developer writes a custom plugin (an overlay drawn with d3-selection, or a new chart type reusing a built-in GPU renderer) and passes it in the same `plugins` array.
4. The developer finds every option and API in the documentation site, alongside a live example whose shown code is the code that runs.

## 3. Non-goals

- **Computing projections or models.** t-SNE, PCA and design-space charts visualize coordinates the caller has already computed; the library does not run t-SNE, PCA, clustering or training. (AD-013)
- **3D charts.** All charts are 2D.
- **Non-React usage as a supported product.** The core is kept framework-free (an internal boundary, §7), but only the React entry point is published and documented.
- **WebGL1 or Canvas2D fallback.** WebGL2 is required for GPU-rendered charts; the component reports a typed error instead of degrading. (§19)
- **Server-side rendering of charts.** `ChartGL` is safe to *import* on the server, but renders only in the browser.
- **Data fetching, persistence or telemetry.** The library makes no network requests of any kind.
- **Shipping UI-kit widgets** (toolbar buttons, series pickers, fullscreen toggles). time-chart's `@shared/ui`-based buttons are dropped; the imperative API exposes the behaviour, and the docs show how to build such controls in the host app.
- **Implicit default plugins.** Unlike time-chart, nothing is installed that the developer did not list.

## 4. Requirements

**Functional**

- One React component, `ChartGL`, exported from the package root, configured by props and a `plugins` array.
- A public plugin contract used identically by built-in and third-party plugins; plugins may create GPU renderers, SVG/HTML overlays, interactions, and expose a runtime API.
- Built-in interaction and decoration plugins: `chartZoom`, `chartPan`, `chartGrid`, `chartTooltip`, `chartLegend`, `chartTicks`, `chartLabel`, plus the ones salvaged from time-chart (crosshair, range selector, range handle, group labels, event markers, select-zoom).
- Built-in chart-type plugins: line, area, stacked area, bar, stacked bar, histogram, accuracy curve, design-space, t-SNE, PCA, attention heatmap, pie, radar, nucleotide logo.
- Reusable rendering building blocks (GPU line, area, rect, point and heatmap renderers; SVG arc, radial and glyph renderers) available to custom chart types.
- Imperative API through a React ref: append/replace data, `update()`, read and set the viewport, access plugin state by name, subscribe to typed events, resize.
- Live streaming: appending or prepending data to a series uploads only the new data.
- Two coordinate systems: Cartesian (x/y) and polar (angle/radius).
- Theming through CSS custom properties.

**Non-functional**

| Area | Target |
|---|---|
| Throughput — line, area, scatter | Up to **10M points per chart** with pan/zoom at **60 fps** (≤ 16.7 ms frame) on an integrated-GPU laptop (Intel Iris Xe / Apple M1 class) in current Chrome |
| Throughput — bars, histogram bins | Up to **1M bars** per chart on the GPU at the same frame target |
| Throughput — heatmap | Matrices up to **4096 × 4096** cells per chart (assumption, §19) |
| Streaming | Appending *k* points costs O(*k*) CPU work and GPU upload — never a full re-upload, never a React render |
| React isolation | A parent re-render with unchanged props performs **no chart work**: no GL calls, no plugin reinstall, no redraw. A changed prop performs only the minimal native-API update; the WebGL context is never recreated during the component's lifetime |
| React compatibility | React 18 and 19 (peer dependency `^18 \|\| ^19`); correct under `StrictMode` double-mount; importable in Next.js server components without touching `window`/`document` at module load |
| Browser support | Browsers with WebGL2: current and previous major of Chrome, Edge, Firefox; Safari ≥ 15 |
| CSP compatibility | Works under the team's standard policy (`script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `worker-src 'self' blob:`): no `eval`/`new Function`, no inline scripts, no network access |
| Bundle | Tree-shakeable: a consumer importing only `lineChart` does not bundle other renderers' shaders or plugins (`sideEffects: false`, no default-plugin injection) |
| Maintainability | Module boundaries in §7 enforced by lint in CI; public API fully typed with TSDoc |

## 5. System architecture

chart-gl is a library, so "the system" is the package as it runs inside a host application, plus the documentation site and the release pipeline that build and ship it.

**At runtime**, everything runs in the host page's main thread and the browser's GPU. `ChartGL` mounts a **chart core** into a host `<div>`; the core attaches a shadow root containing:

- a **WebGL2 canvas** — created lazily, only when a plugin requests a GPU renderer (pie, radar and nucleotide-logo charts never create a GL context);
- an **SVG overlay** — axes, grid, labels, SVG-rendered charts, D3-drawn overlays;
- an **HTML overlay** — tooltip, legend;
- an **event surface** sized to the plot area — the single source of pointer events for interaction plugins.

Data lives in typed-array **data stores** on the CPU; GPU textures and buffers are caches of those stores, synced incrementally. A **viewport** is the only writer of scale domains. A **render loop** coalesces any number of `update()` calls into one draw per animation frame, during which every plugin observes the same viewport and data revision.

**Actors and external systems**

| Name | Kind | Interaction |
|---|---|---|
| Application developer | User | Installs chart-gl from npm, composes `ChartGL` with plugins, writes custom plugins; reads the docs site |
| End user | User | Pans, zooms, hovers and selects on charts inside the host application |
| Maintainer | User | Develops chart-gl and the docs in this repository; triggers releases |
| Host application | External system | A React 18/19 application that embeds `ChartGL` and supplies data — in-process ES imports and calls |
| Browser WebGL2 / GPU | External system | Executes shaders and holds GPU textures/buffers — WebGL2 API, in-process |
| D3.js modules | External system | d3-scale, d3-axis, d3-selection, d3-shape, d3-array, d3-color, d3-scale-chromatic — ES imports, bundled into the consumer |
| npm registry | External system | Distributes the package — HTTPS; publish via trusted publishing (OIDC) with provenance |
| GitHub | External system | Hosts the repository and runs the release pipeline |
| Vercel | External system | Builds pull-request previews and hosts the statically exported docs site — HTTPS |

**Containers**

| Container | Technology | Responsibility | Calls / uses |
|---|---|---|---|
| chart-gl package | TypeScript, Vite library mode, WebGL2, React (peer) | Chart core, data stores, renderers, chart-type and interaction plugins, `ChartGL` component | Browser WebGL2 / GPU — WebGL2 API, sync, in-process; D3.js modules — ES imports, in-process |
| chart-gl-doc site | Next.js (App Router), Nextra, static export | Guides, API reference, live examples for every component and plugin | chart-gl package — workspace import, rendered client-side, sync |
| Release pipeline | GitHub Actions, Changesets | Typecheck, lint, test, build; version and publish the package; deploy the production docs | chart-gl package — builds and tests; chart-gl-doc site — builds static export; npm registry — publish over HTTPS (OIDC), async; Vercel — production docs deploy over HTTPS, async |

Relationships with actors: the **host application** imports the chart-gl package (in-process ES import, sync) and is used by the **end user** over HTTPS; the **application developer** reads the docs site (HTTPS, served by Vercel) and installs the package from the **npm registry**; the **maintainer** pushes to **GitHub**, which runs the release pipeline.

**What the tables can't say**

- *Everything at runtime is synchronous and in-process.* There is no server, queue or worker in v1. Heavy CPU transforms (binning, stacking) run on the main thread; moving them to a Web Worker is the named next step (§12).
- *GPU failure is a first-class state.* WebGL2 unavailable → `ChartGL` reports `ChartGLError('WEBGL2_UNAVAILABLE')` via `onError` and renders its fallback. Context lost (driver reset, too many contexts) → the chart enters `context-lost`, and on `webglcontextrestored` every renderer rebuilds its GPU resources from the CPU data stores. This is why CPU stores remain the source of truth.
- *Trust boundary.* Data, labels and formatter output come from the host application and may contain end-user-controlled strings (series names, token labels on an attention heatmap, design IDs). They cross into the library's DOM only as text (§11).
- *Release-time only.* The release pipeline, npm and Vercel are involved in shipping, never at runtime: the published package makes no network calls.

## 6. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 5.x, `strict` | Existing time-chart code is strict TS; the public plugin API's value depends on precise types |
| Rendering — GPU | Raw WebGL2 with thin in-house helpers (from time-chart's `webGLUtils`) | Proven in time-chart (texture-backed segmented line renderer, `texelFetch`, UBOs); no abstraction layer to learn or ship (AD-001) |
| Rendering — SVG/DOM | d3-selection, d3-axis, d3-shape | Axes, grid, labels and low-cardinality charts (pie, radar, nucleotide logo); satisfies "D3-compatible" directly |
| Scales | d3-scale 4 | Scales are D3 objects end to end, so plugins can use them with any D3 module |
| Data utilities | d3-array (binning helpers), d3-color, d3-scale-chromatic (heatmap colormaps) | D3 ecosystem, ESM, small |
| UI framework | React — peer `^18 \|\| ^19` | Requirement; existing time-chart peer range |
| Library build | Vite 8, library mode, ESM-only output + `.d.ts` | Required by the brief; ESM-only keeps output simple (§19) |
| Shaders | GLSL ES 3.00 as TypeScript template strings co-located with their renderer | Existing approach; no GLSL loader in the build; unused renderers tree-shake away with their shaders |
| Docs site | Next.js (App Router) + Nextra (`nextra-theme-docs`), `output: 'export'` | Required by the brief; the static export is served by Vercel as plain static files; Nextra provides MDX, navigation and Pagefind search |
| Docs API reference | TypeDoc (Markdown output) generated from the package's TSDoc | Options tables can't drift from the types (§13) |
| Docs UI | Nextra theme for layout; Tailwind + dandy-ui for custom example controls | Team convention for React UI |
| Workspace | pnpm 10 workspaces | Links `chart-gl-doc` to the local `chart-gl` package; time-chart came from a pnpm/Turbo workspace |
| Runtime for tooling | Node.js 24 LTS | Current LTS line |
| Testing | Vitest (unit, type tests via `expectTypeOf`) | Explicitly opted in for this library (AD-011) |
| Lint | ESLint with import-boundary rules | Enforces §7 |
| Versioning / release | Changesets; npm trusted publishing with provenance | Semver changelog per release; no long-lived npm token |
| Docs hosting | Vercel | User requirement since 2026-12-15, replacing Cloudflare Pages (AD-012); `chart-gl-doc/vercel.json` carries the team CSP plus `'unsafe-inline'` in `script-src` for Next's inline scripts (§11) |

Not used, deliberately: `gl-matrix` (time-chart used it for a single `vec2.divide`), `@shared/ui` (not available; widgets are a non-goal), Tailwind or any CSS framework *inside the library* (consumers can't be required to install it, and the shadow root would isolate it anyway), runtime validation libraries in the library bundle.

Versions to confirm at scaffold time: the newest Next.js major that the current Nextra release supports (§20).

## 7. Repository structure

```
chart-gl/                    the npm package (Vite library mode)
  src/
    data/                    column / matrix / record stores, sync bookkeeping, domain search — no DOM, no WebGL, no React
    transforms/              pure data transforms: stack, bin — no DOM, no WebGL, no React
    gl/                      WebGL2 helpers: programs, textures/buffers, colormap LUTs, context-loss handling
    core/                    chart core: host + shadow root, layers, render loop, viewport, scales, plugin host,
                             events, theme, errors. core/plugin-api.ts is its public surface
    renderers/               reusable marks — gl-line, gl-area, gl-rect, gl-point, gl-heatmap, svg-arc, svg-radial, svg-glyph
    charts/<chart-name>/     one chart-type plugin per folder (line-chart, bar-chart, attention-heatmap, …)
    plugins/<plugin-name>/   one interaction/decoration plugin per folder (chart-zoom, chart-pan, chart-tooltip, chart-select, …)
    react/                   ChartGL component and its handle — the only place React is imported
    index.ts                 the package's public API — the only entry point
chart-gl-doc/                Next.js + Nextra documentation site; depends on chart-gl via workspace:*
docs/                        project documentation: architecture, research, feature specs (not the site)
time-chart/                  legacy source being extracted — deleted when extraction completes (§21)
.github/workflows/           release pipeline
.changeset/                  pending release notes
```

**Import rules**

| Module | May import | Must not import |
|---|---|---|
| `data/`, `transforms/` | each other; type-only imports | DOM APIs, WebGL, React, `core/` |
| `gl/` | `data/` | React, `core/`, `renderers/` |
| `core/` | `data/`, `gl/`, D3 modules | `renderers/`, `charts/`, `plugins/`, `react/` |
| `renderers/` | `core/plugin-api`, `gl/`, `data/`, D3 modules | `charts/`, `plugins/`, `react/` |
| `charts/<x>/` | `core/plugin-api`, `renderers/`, `transforms/`, `data/`, D3 modules | other `charts/*`, `plugins/*`, `react/`, `core/` internals |
| `plugins/<x>/` | `core/plugin-api`, `data/`, D3 modules | other `plugins/*`, `charts/*`, `renderers/`, `react/`, `core/` internals |
| `react/` | `core/` public API, React | `charts/`, `plugins/`, `renderers/` |
| `chart-gl-doc/` | the package by name (`chart-gl`) | any path inside `chart-gl/src` |

The rule doing the most work is that **charts and plugins see the core only through `core/plugin-api`** — the same surface the package exports to third-party plugin authors (AD-004). If a built-in plugin needs something that isn't there, it is added to the public API, not reached around.

Cross-plugin needs (the tooltip needs to know what is under the pointer; the legend needs the series list) go through contracts that the core defines and chart-type plugins implement (`hitTest`, `legendItems`, and the optional `hitTestRegion` and `setSelection` — §9), never through direct imports.

*Enforcement:* ESLint import-boundary zones (`import/no-restricted-paths` or equivalent) run in CI and fail the build. The package `exports` map exposes only `index.ts`, so the docs site and consumers physically cannot deep-import. `react/` being the only React importer is also covered by the lint zones.

**Code conventions.** The team frontend conventions apply to both projects: kebab-case files and folders, named exports only (time-chart's default exports are converted), components as function declarations with `interface` props. Each `charts/<x>/` and `plugins/<x>/` folder is a self-contained module whose `index.ts` is its only entry point, which is how the conventions' feature-module rule maps onto a library.

**Extraction map — `time-chart/` → `chart-gl/`**

Status key: **Keep** = moved with only mechanical changes (naming, exports, imports); **Refactor** = moved with design changes stated; **Rewrite** = replaced, reusing ideas; **Drop** = not carried over.

| time-chart source | Fate | Notes |
|---|---|---|
| `core/index.ts` (core class) | Refactor → `core/` | Plugins as an array with unique names; lazy GL layer; `ResizeObserver` on the host instead of `window` resize; resolve `devicePixelRatio` at mount, not module load; no default plugins |
| `core/renderModel.ts` | Refactor → `core/` viewport + render loop | rAF coalescing kept as-is. Auto-range, fixed range and real-time follow become **viewport modes**; the viewport is the single domain writer (AD-005) |
| `core/canvasLayer.ts` | Refactor → `core/` | Created on first GPU-renderer request; handles `webglcontextlost` / `webglcontextrestored` |
| `core/svgLayer.ts`, `core/contentBoxDetector.ts` | Keep → `core/` | Become the SVG overlay and the event surface |
| `core/nearestPoint.ts` | Rewrite → `hitTest` contract | Generalized so scatter, bars, heatmap and polar charts can answer "what is under the pointer" |
| `core/dataPointsBuffer.ts` | Rewrite → `data/` column store | Same head/tail delta bookkeeping, over typed arrays instead of `{x,y}` objects (AD-002) |
| `plugins/lineChart.ts` | Refactor → `renderers/gl-line` + `charts/line-chart` | Keep shaders, RG32F texture segments, step/native line types; read from column store; x relative to an origin for Float32 precision |
| `plugins/webGLUtils.ts` | Keep → `gl/` | |
| `chartZoom/*`, `plugins/chartZoom.ts` | Refactor → `plugins/chart-zoom` + `plugins/chart-pan` | Wheel and pinch go to zoom; drag and touch pan go to pan; both write only through the viewport (AD-005) |
| `plugins/d3Axis.ts` | Keep → `plugins/chart-ticks` | |
| `plugins/axis-labels-plugin.ts` | Keep → `plugins/chart-label` | |
| `plugins/grid-plugin.ts` | Keep → `plugins/chart-grid` | |
| `plugins/tooltip-chart-plugin.ts`, `plugins/nucleotideTooltip.ts` | Refactor → `plugins/chart-tooltip` | Driven by `hitTest`; nucleotide-specific content becomes a formatter of the nucleotide chart |
| `plugins/time-chart-legend-plugin.ts` | Refactor → `plugins/chart-legend` | Driven by `legendItems`; hard-coded colours replaced by theme variables |
| `plugins/crosshair.ts`, `plugins/nearestPoint.ts` | Keep → `plugins/chart-crosshair` (hover markers folded into it) | |
| `plugins/range-selector-plugin.ts` | Refactor → `plugins/chart-range-selector` | **Statistics panel injects `series.name` via `innerHTML`** — rebuild with `textContent` (§11). `Math.min(...values)` over the selection overflows the call stack on large selections — use loops over the store |
| `plugins/range-handle-plugin.ts`, `plugins/group-labels-plugin.ts` | Keep → `plugins/chart-range-handle`, `plugins/chart-group-labels` | |
| `plugins_extra/events.ts`, `plugins_extra/selectZoom.ts` | Keep → `plugins/chart-events`, `plugins/chart-select-zoom` | select-zoom writes through the viewport |
| `plugins/nucleotideChart.ts` | Refactor → `renderers/svg-glyph` + `charts/nucleotide-logo-chart` | SVG `<use>` glyphs with level-of-detail cut-off kept |
| `chart.tsx`, `nucleotide-chart.tsx` | Drop | Replaced by `ChartGL`; they dispose and recreate the chart on most prop changes |
| `chart-*-button.tsx`, `chart-series-selector.tsx` | Drop | Depend on `@shared/ui`; behaviour available via the handle |
| `index.ts` (default-plugin injection) | Drop | No implicit plugins |
| `options.ts` | Refactor | Split into core options, per-plugin options and series definitions |
| `utils.ts` | Keep → `data/` (`domainSearch`) and `core/` (event dispatcher) | |
| `baseTime`, `forceWebGL1` options | Drop | `baseTime` becomes the automatic x-origin; `forceWebGL1` was unused |

## 8. Domain model

There is no database. The "domain" is the set of runtime concepts that every plugin, renderer and doc page must name the same way.

**Entities**

| Entity | Meaning | Key attributes |
|---|---|---|
| ChartGL | The React component instance; owns the host `<div>` | props (plugins, series, options, callbacks) |
| Chart | The framework-free core instance behind one mounted `ChartGL`; what the ref handle exposes | id, coordinateSystem (`cartesian` \| `polar`), state (`active` \| `context-lost` \| `disposed`) |
| Viewport | The visible domain and its constraints; the only writer of scale domains | xDomain, yDomain, mode (`auto` \| `fixed` \| `follow`), constraints (min/max domain, min/max extent, aspect lock) |
| Scale | A d3-scale instance for one axis, owned by the viewport | axis (`x` \| `y` \| `angle` \| `radius`), type (`linear` \| `time` \| `index`) |
| Layer | A drawing surface in the shadow root | kind (`gl` \| `svg` \| `html` \| `events`); `gl` is created lazily |
| Plugin | A named unit installed into a chart | name (unique per chart), kind (`chart-type` \| `interaction` \| `decoration`), supportedCoordinates |
| Series | A named, styled unit of data that legend, tooltip and visibility toggles act on | id (unique per chart), name, color, visible |
| DataStore | The data held by a series | kind (`columns` \| `matrix` \| `records`), revision, pending head/tail deltas |
| Transform | A pure derivation run by a chart-type plugin (stack, bin) | kind, inputRevision |
| Renderer | A reusable mark that draws series onto a layer | kind (`line` \| `area` \| `rect` \| `point` \| `heatmap` \| `arc` \| `radial` \| `glyph`), backend (`webgl` \| `svg`) |
| GpuResource | A texture, buffer or program held on the GPU for a renderer | kind, bytes — always a cache of a DataStore, never the source of truth |
| Theme | Resolved CSS custom properties and palettes for a chart | categorical palette, colormap, text/grid colours |

Terms that need defining:

- **Series vs DataStore.** The series is the identity (what the legend lists, what `visible` toggles); the store is the bytes. Changing a series' colour, name or visibility never touches its store or GPU resources.
- **`columns` store.** One or more typed-array columns of equal length — `x` (Float64), `y` (Float32), and optional extras: `y0` baseline, `category` index, `size`, `color` value. Stacked charts use one shared `x` column with several `y` columns. `x` must be ascending for line, area and bar data; scatter data has no order requirement.
- **`matrix` store.** A row-major Float32 grid with row and column labels (attention heatmap).
- **`records` store.** A small array of `{ label, value(s) }` objects for low-cardinality charts (pie, radar). This is the only store that holds per-item JS objects.
- **`index` scale type.** Categorical axes (bar categories, heatmap tokens) are rendered in integer index space on a linear scale. Labels are mapped from the index for ticks and tooltips (AD-006).
- **Chart-type plugin.** A plugin that owns renderers and transforms and implements `hitTest` and `legendItems`. It determines the coordinate system.

**Relationships**

| From | Cardinality | To | Verb | Owns lifecycle? |
|---|---|---|---|---|
| ChartGL | 1 — 0..1 | Chart | mounts | Yes — unmount disposes the chart (0 before mount and during SSR) |
| Chart | 1 — 1 | Viewport | has | Yes |
| Viewport | 1 — 1..N | Scale | drives | Yes — two for Cartesian (x, y), two for polar (angle, radius) |
| Chart | 1 — 1..N | Layer | renders into | Yes |
| Chart | 1 — 1 | Theme | resolves | Yes |
| Chart | 1 — 0..N | Plugin | installs | Yes — plugin instances are disposed with the chart; the plugin definition object stays the caller's |
| Chart | 1 — 0..N | Series | holds | Yes |
| Series | 1 — 1 | DataStore | stores data in | Yes |
| Plugin | 0..N — 0..N | Series | reads | No — chart-type plugins draw series; legend and tooltip enumerate them |
| Plugin | 1 — 0..N | Renderer | owns | Yes — only chart-type plugins own renderers |
| Plugin | 1 — 0..N | Transform | applies | Yes |
| Transform | 1 — 1 | DataStore | derives | Yes — derived stores (stacked, binned) belong to the transform |
| Renderer | 0..N — 1 | Layer | draws on | No |
| Renderer | 1 — 0..N | GpuResource | allocates | Yes — deleted on dispose, rebuilt on context restore |

Lifecycle rules: disposing a chart disposes, in order, plugins (and through them renderers, transforms and GPU resources), then layers. Removing a series disposes its store and every GPU resource that cached it. Nothing is soft-deleted; there is no persistence.

**Chart types by building block** — which renderer, transform and coordinate system each chart-type plugin composes. This is the reuse boundary §21 sequences against.

| Chart-type plugin | Renderer(s) | Transform | Coordinates | Notes |
|---|---|---|---|---|
| `lineChart` | gl-line | — | Cartesian | Extracted from time-chart; line, step, native line/point |
| `areaChart` | gl-area | — | Cartesian | Fill between `y` and `y0` (default 0) |
| `stackedAreaChart` | gl-area | stack | Cartesian | Shared-x columns |
| `barChart` | gl-rect | — | Cartesian | Categorical x on an index scale |
| `stackedBarChart` | gl-rect | stack | Cartesian | |
| `histogram` | gl-rect | bin | Cartesian | Bins computed on data change, not on zoom |
| `accuracyCurve` | gl-line + gl-area | — | Cartesian | Metric per step/epoch for one or more runs, optional variance band (§19) |
| `designSpaceChart` | gl-point | — | Cartesian | Candidate designs; colour/size by metric; implements the region-query contract (selection through `chartSelect`, AD-014) |
| `tsnePlot` | gl-point | — | Cartesian | Precomputed 2D embedding; categorical colour; axis ticks hidden by default; implements the region-query contract |
| `pcaVisualization` | gl-point (+ SVG loading vectors) | — | Cartesian | Aspect-locked viewport; explained-variance axis labels; optional biplot vectors; implements the region-query contract |
| `attentionHeatmap` | gl-heatmap | — | Cartesian (index) | Matrix as a float texture, colormap LUT in the shader; token labels on axes |
| `pieChart` | svg-arc | pie layout (d3-shape) | Polar | |
| `radarChart` | svg-radial | — | Polar | |
| `nucleotideLogoChart` | svg-glyph | per-position stacking | Cartesian | Extracted from time-chart |

## 9. API architecture

There is no network API. "API" here means the package's public TypeScript surface, which is the product. These conventions bind every exported symbol.

**Surface.** The package root exports exactly: the `ChartGL` component; chart-type plugin factories; interaction/decoration plugin factories; renderer and transform building blocks for custom chart types; data-store constructors; the plugin-authoring types (`ChartGLPlugin`, `PluginContext`, contracts); the `ChartGLHandle` type; `ChartGLError`. No default exports. Nothing is reachable except through the root.

**Naming.**
- Each plugin lives in a kebab-case module and is exported as a camelCase factory with the same name: `plugins/chart-zoom` → `chartZoom(options?)`, `charts/line-chart` → `lineChart(options?)`.
- Factories take one options object. Every option is optional, with its default documented in TSDoc.
- A factory returns a plain plugin definition and does no work until the chart installs it.

**`ChartGL` props** fall into four groups, and each group has its own update rule:

| Group | Examples | On change |
|---|---|---|
| Plugins | `plugins` | Diffed by plugin `name` + type. Added → install; removed → dispose; same name with shallow-equal options → nothing; changed options → `plugin.update(options)`, or reinstall of that one plugin if it doesn't implement `update`. Inline arrays like `plugins={[lineChart(), chartZoom()]}` are therefore safe |
| Series | `series` | Diffed by series `id`. Style-only changes (name, colour, visible) → no data work. A new store or array reference → that series' data is replaced via the native API (full re-upload of that series only). Streaming goes through the handle, not this prop |
| Options | padding, background, pixel ratio, initial viewport | Applied through the core's setters, then one `update()` |
| Callbacks | `onReady`, `onError`, `onViewportChange`, `onHover`, `onSelect` | Held in refs; changing them never touches the chart |

The WebGL context and core instance live exactly as long as the component instance. Nothing in the props triggers a remount.

**Imperative handle** (`ref` → `ChartGLHandle`, also passed to `onReady`). The documented native API, and the only path for high-frequency work:

- `update()` — request a redraw on the next frame (coalesced)
- series and data access — append, prepend, replace data; set style
- `viewport` — read and set domain, reset, mode
- `plugin(name)` — typed access to a plugin's runtime API
- `on` / `off` — typed events
- `resize()` — force a resize; a `ResizeObserver` normally handles it

**Plugin contract.**
- A plugin is `{ name, kind, supportedCoordinates, install(ctx) }`, where `ctx` is the `PluginContext` from `core/plugin-api`.
- `install` returns an instance with optional `update(options)`, `dispose()` and a public `api`.
- Plugins subscribe to core events (`frame`, `resize`, `viewport`, `data`, `dispose`) through `ctx`. Subscriptions are released automatically on dispose through an `AbortSignal` the context provides, so a plugin cannot leak listeners by forgetting to unsubscribe.
- Plugins request GPU access through `ctx` (which lazily creates the GL layer), draw SVG through a D3-selectable group `ctx` gives them, and read scales through the viewport.
- Chart-type plugins additionally implement `hitTest(pointer) → hits` and `legendItems() → items`. These are how tooltip, crosshair and legend stay generic.
- Chart-type plugins may also implement the optional **region-query contract** (AD-014): `hitTestRegion(region) → per-series Uint32Array` returns the indices of the visible points inside a box or polygon given in data coordinates, and `setSelection(selection | null)` shows a selection by dimming the other points. `chartSelect` drives both; chart types that don't implement them are ignored by it. Point charts implement them in v1.
- Plugin array order is draw order within a layer.

**Coordinates.** The chart's coordinate system comes from its chart-type plugins. All polar → polar; all Cartesian (or none) → Cartesian; a mix → `ChartGLError('COORDINATE_CONFLICT')`. A polar chart accepts exactly one chart-type plugin. Installing a plugin whose `supportedCoordinates` excludes the chart's system (e.g. `chartZoom` on a pie chart) throws in development and is skipped with an `onError` report in production.

**Events.** A typed event map: `viewportchange`, `hover`, `select`, `datachange`, `frame` (with frame timing), `contextlost`, `contextrestored`, `error`. High-frequency events are never routed into React state by the library.

**Errors.** One error class, `ChartGLError`, with a string `code` (`WEBGL2_UNAVAILABLE`, `CONTEXT_LOST`, `DATA_TOO_LARGE`, `PLUGIN_NAME_CONFLICT`, `COORDINATE_CONFLICT`, `INVALID_DATA`, …). Misconfiguration detectable at install throws in development. Runtime failures (GPU, data size) are reported through `onError` / the `error` event and leave the chart in a defined state.

**Validation.** Options and data are validated where they enter: factory call, series set and append. Checks include ascending `x` for ordered charts, equal column lengths, and matrix size against `MAX_TEXTURE_SIZE`. Development builds run these checks with descriptive errors; per-point checks are skipped in production. No validation library is bundled.

**Versioning.** Semver via Changesets. While the major is 0, any minor release may break the plugin API, and the changelog says so. 1.0 freezes the public surface (`ChartGL` props, handle, plugin contract, stores). After 1.0, removals ship behind a development deprecation warning for at least one minor.

**Worked example** — the shape of usage these conventions produce:

```tsx
const chartRef = useRef<ChartGLHandle>(null);

<ChartGL
  ref={chartRef}
  plugins={[lineChart({ lineWidth: 1.5 }), chartTicks(), chartGrid(), chartZoom(), chartPan(), chartTooltip()]}
  series={[{ id: 'loss', name: 'Loss', color: '#e4572e', data: { x: steps, y: loss } }]}
  onViewportChange={handleViewportChange}
/>;

// streaming: no React render involved
chartRef.current?.series('loss').append({ x: newSteps, y: newLoss });
chartRef.current?.update();
```

## 10. Data architecture

All data is in-memory and owned by the chart for its lifetime. The library persists nothing.

**Authority.**

- **CPU data stores are authoritative.** GPU resources are caches of stores, rebuilt from them on context restore.
- **Derived stores** (stacked, binned) are owned by the transform that produced them and recomputed from their inputs' revision.
- **Hit-test indexes** (e.g. the spatial grid for scatter) are owned by the chart-type plugin and rebuilt or extended on data change.

**Ownership of caller arrays.**
- Typed arrays passed into a store are adopted by reference, not copied, so loading 10M points costs no second copy.
- The caller must not mutate them in place afterwards; all mutation goes through the store API. The docs and TSDoc state this.
- Plain `{x, y}[]` input is accepted through an adapter that copies into typed columns once.

**Growth and streaming.**
- Column stores grow with amortized capacity doubling.
- They support append, prepend, and trimming either end (sliding windows for live data).
- Each store tracks pending head/tail deltas, as `DataPointsBuffer` did, so each frame's sync uploads only new or removed ranges.
- Insertion or deletion in the middle of an ordered series is rejected, as in time-chart; replace the series instead.

**Precision.**
- `x` is stored as Float64 on the CPU and uploaded as Float32 relative to an origin chosen when the store is loaded. This generalizes time-chart's manual `baseTime`.
- When zooming in deep on very long time ranges, the GPU's Float32 precision runs out. The fix at that point is re-origining and re-uploading (§12).

**Per-point metadata.** The library never requires one JS object per point. Labels, IDs or sequences for tooltips and selection are looked up by point index through caller-supplied callbacks such as `getPointLabel(seriesId, index)`. Selections are returned as `Uint32Array` index sets.

**Caching and invalidation.**

| Cache | Invalidated by |
|---|---|
| GPU textures/buffers per store | Store deltas (incremental); full rebuild on replace or context restore |
| Colormap / palette LUT textures | Theme or colormap option change |
| Visibility and highlight state | Uniforms and LUT updates only — never a data re-upload. Exception: selection highlight is a per-point R8 mask texture (1 byte per point, laid out like the point segments) uploaded when the selection changes and rebuilt from the CPU selection on context restore. It is derived state, not series data (AD-014) |
| Transform outputs | Input store revision change; appends update stack and bin outputs incrementally where the transform allows |
| Resolved theme | Explicit `refreshTheme()` on the handle, or theme-related option change |

**Lifecycle.** Removing a series or unmounting `ChartGL` deletes every GPU resource it owns and releases store references. On dispose, the canvas is shrunk to 0×0 and the context released with `WEBGL_lose_context`, as time-chart already does, to free GPU memory promptly.

## 11. Security architecture

The library has no authentication, accounts, secrets or network access, so its security model is about the host page it runs inside. This is the intended model; Security Review audits the implementation.

**Trust boundary.**
- Everything the host application passes in is treated as potentially end-user-controlled: series names, labels, token strings, formatter output, colours. In practice these often originate from user uploads or model inputs.
- **The library never inserts strings as HTML.** No `innerHTML`, `outerHTML`, `insertAdjacentHTML` or D3 `.html()`. Text goes through `textContent` / D3 `.text()`, and colours through CSSOM properties, never string-built `style` attributes.
- Custom tooltip and legend content is supplied as a DOM `Node` or a string rendered as text, never as an HTML string. The time-chart range-selector panel violates this rule today and is rebuilt (§7).
- Lint rejects the raw-HTML sinks in `chart-gl/src`.

**CSP.**
- The library runs under the team's standard policy without changes. No `eval`, `new Function` or inline scripts, and shaders are strings compiled by WebGL, which CSP doesn't govern.
- Styles are injected into each shadow root, which needs the `style-src 'unsafe-inline'` the team policy already allows.
- Whether constructable stylesheets would let consumers run without `'unsafe-inline'` is an open question (§20).
- The docs site ships the team's policy through `chart-gl-doc/vercel.json` with one exception: `script-src 'self' 'unsafe-inline'`. Next.js's static export emits inline bootstrap and payload scripts that `script-src 'self'` blocks, so no page hydrated and every live example stayed blank. The exception was decided by the user on 2026-12-17, for the docs only; the team policy and the library's requirements are unchanged. `'unsafe-eval'` stays blocked, so the live examples still prove the library needs no `eval` or `new Function`, but they no longer prove it needs no inline scripts. `chart-gl-doc/scripts/verify-export.js` checks the policy on every build.

**Resource exhaustion.**
- Oversized input — a matrix beyond `MAX_TEXTURE_SIZE`, or data beyond available GPU memory — must fail with `ChartGLError('DATA_TOO_LARGE')` or a handled context loss, never a frozen tab.
- Sizes are checked before allocation.
- Code paths over per-point data use loops, not spread arguments.

**Supply chain.**
- Runtime dependencies are limited to D3 submodules; React is a peer. Adding any other runtime dependency is an architecture change and needs an entry in §17.
- The lockfile is committed.
- Publishing uses npm trusted publishing (OIDC from GitHub Actions) with provenance attestations, so there is no long-lived npm token. The npm account uses 2FA.

**Build hygiene.**
- Library diagnostics (warnings, validation) are wrapped in `process.env.NODE_ENV !== 'production'` checks, so consumer production builds remove them.
- The library never writes to the console unconditionally.
- The package ships source maps. The source is public and MIT-licensed, and maps help consumers debug. This is a deliberate exception to the team's "no source maps" rule, which targets applications. Consumer apps keep control of their own production maps.
- The docs site follows the team rule: no source maps, `console` dropped, team CSP.

**Licensing.**
- The upstream TimeChart MIT copyright notice is kept in the repository and the published package (a `NOTICE`/`LICENSE` section), as its license requires.
- The right to publish the rest of the time-chart code is an open question that blocks the first public release (§20).

## 12. Performance & scalability

Targets are in §4. These are the mechanisms that meet them and the ceilings where they stop.

**Frame pipeline.**
- `update()` only marks the chart dirty; one `requestAnimationFrame` callback per frame syncs stores to the GPU, recomputes the viewport, and runs every plugin's frame hook. This is time-chart's model, kept.
- Any number of `update()` calls within a frame cost one draw.

**GPU path.**
- Ordered marks (line, area, bar) draw only the visible index range, found by binary search on `x`.
- The line renderer keeps time-chart's texture-segment layout (RG32F, 256 × 2048 texels, 524,288 points per segment).
- Point, rect and heatmap renderers use instancing or textures so the draw call count does not grow with data size.
- Visual-only changes — colour, visibility, highlight, category toggles — update uniforms or LUT textures and never re-upload data.

**Hit-testing.** Hover must stay within the frame budget at 10M points:

| Data | Method |
|---|---|
| Ordered data (line, area, bars) | Binary search, O(log n) |
| Scatter | Uniform spatial grid built at load in O(n), extended on append |
| Heatmap | Direct index arithmetic |
| Polar and glyph charts | Geometry, since they have few items |

**Transforms.**
- Stack and bin run on the main thread in O(n) and update incrementally on append where possible.
- Histogram bins are recomputed on data change, not on zoom.

**SVG path.**
- Low-cardinality charts and decorations stay in SVG.
- The nucleotide logo keeps its level-of-detail cut-off, so letters below the pixel threshold are not created.
- Axes and grid redraw only on viewport change.

**Ceilings — where this design stops, and what changes at that point:**

| Ceiling | Approximate limit | Next step |
|---|---|---|
| GPU memory and upload time | ~10M points per chart. x/y as Float32 is ~80 MB per 10M points before extra columns; integrated GPUs share system memory | Per-pixel min/max decimation (LOD pyramid) built in a Web Worker, so draws scale with pixels, not points |
| Live WebGL contexts per page | Browsers cap active contexts; Chromium's limit is about 16, and the oldest context is lost beyond it. Polar and SVG-only charts don't count | A shared-context renderer that draws all charts from one context. Until then, context-loss recovery keeps a dashboard correct, if not all live at once |
| Main-thread transforms | Binning or stacking ~10M values blocks for a noticeable fraction of a second | Move transforms to a Web Worker (`worker-src 'self' blob:` is already allowed by the team CSP) with transferable typed arrays |
| Float32 `x` precision | Deep zoom into long, high-resolution ranges | Re-origin on zoom and re-upload the visible segment |
| Heatmap size | `MAX_TEXTURE_SIZE` per dimension (commonly 8192–16384) | Tile matrices across several textures |

**Bundle.**
- Each renderer's shaders live in its own module.
- No plugin is installed implicitly, and the package declares `sideEffects: false`.
- A line-chart-only consumer bundles only the core, the line renderer and the plugins it imports.

**Measurement.** The docs site includes a performance page with 1M and 10M point generators and a frame-time readout fed by the `frame` event. This is how the §4 throughput targets are checked before each release.

## 13. Documentation architecture

Requirement 8 makes documentation part of the product, so it gets its own section.

**Structure of `chart-gl-doc/`.** These are Nextra content sections:

- **Getting started** — install and the first chart.
- **Concepts** — plugins, viewport, series and stores, coordinates, the React/imperative contract, theming.
- **Charts** — one page per chart-type plugin.
- **Plugins** — one page per interaction or decoration plugin.
- **Guides** — streaming data, writing a custom plugin, building a custom chart type from renderers, using D3 inside plugins, performance.
- **API reference** — generated.

**Rules.**

- **Every public export has a page,** with a purpose statement, a minimal live example, an options table and its runtime API. A feature that adds or changes a public export is not done until its page is.
- **Options tables are generated** by TypeDoc from the package's TSDoc into the API reference, not hand-written, so they cannot drift from the types. Hand-written pages link to them.
- **Shown code is running code.** Each live example is a single file that both renders on the page and is displayed as source.
- **Examples generate their data client-side** (random walks, Gaussian clusters, synthetic attention matrices) rather than shipping megabytes of JSON. Small real samples, where needed, live in `public/` as binary or compact JSON.
- **Examples are client components.** Pages are statically exported, and charts mount only in the browser.
- **The docs consume the package exactly like a consumer does** — by package name, through the `exports` map (§7).

## 14. Testing strategy

The team convention is that tests are opt-in. **For this library they are opted in explicitly, and narrowly** (AD-011).

| Layer | Covers | Tooling | Gates merge |
|---|---|---|---|
| Unit | `data/` (store growth, head/tail delta bookkeeping, trimming, origin and precision handling), `transforms/` (stack, bin), `domainSearch`, viewport (modes, constraints, aspect lock), plugin host (install order, name conflicts, diffing, disposal and listener release), React prop diffing (with WebGL stubbed) | Vitest | Yes |
| Type | Public API types: plugin factory option types, `plugin(name)` return types, handle methods | Vitest `expectTypeOf` | Yes |
| Build | Library builds; docs site builds its static export (which imports every example, catching broken public imports) | Vite, Next.js | Yes |
| Lint | Import boundaries (§7), raw-HTML sinks (§11), conventions | ESLint, `tsc --noEmit` | Yes |
| Manual | Rendering correctness and §4 throughput targets, via the docs examples and the performance page | Browser | Before each release |

Not in v1: browser-based rendering tests, visual-regression screenshots, e2e. WebGL output is not unit-tested. Revisit when a rendering regression escapes to a release twice, or when a second maintainer joins: headless-browser screenshot tests of the docs examples would be the first addition.

Ownership: whoever changes a module updates its unit tests in the same change; the maintainer runs the manual release check.

## 15. Observability

The library has no telemetry and makes no network calls.

- **Development diagnostics:**
  - Descriptive `ChartGLError`s and warnings for misconfiguration, removed in production builds.
  - A `debugWebGL` option, kept from time-chart, that checks `gl.getError()` every frame and surfaces shader compile/link logs.
- **Runtime signals for consumers:**
  - The `error`, `contextlost` and `contextrestored` events, and the `onError` prop, so host apps can route failures to their own error monitoring.
  - The `frame` event carries frame timing, for consumers who want to measure.
- **Never logged or emitted:** data values or labels in error messages beyond what identifies the series or plugin, since series data can be sensitive in the host app.
- **Docs site:** Vercel Web Analytics if wanted, checked against the team CSP before it is turned on. No custom instrumentation.

## 16. Deployment architecture

**Environments.**

| Environment | What | Trigger |
|---|---|---|
| Local | `pnpm dev` runs the docs site against the live-linked package source | — |
| Preview | Docs site preview deployment on Vercel, built by Vercel's GitHub integration | Every pull request |
| Production docs | Docs site on Vercel | Each package release |
| npm | `chart-gl` package | Release PR merged |

**Flow.**

1. Pull request → CI runs typecheck, lint, unit and type tests, library build and docs build. Vercel's GitHub integration builds and deploys a docs preview and posts its URL on the pull request.
2. Changesets collect release notes per PR. Merging to `main` keeps a "Version packages" PR up to date.
3. Merging that PR publishes to npm with provenance, through trusted publishing from GitHub Actions, and deploys the production docs. Published docs therefore always describe a released version, while previews show unreleased work. `vercel.json` turns off Vercel's Git deployments of `main`, so merging never deploys production on its own; how the release triggers the production deploy is open (§20).

**Package output.**
- ESM-only JavaScript, `.d.ts` files and source maps.
- `exports` exposes only the root.
- `sideEffects: false`.
- React and react-dom are peer dependencies; D3 submodules are dependencies.
- The `'use client'` directive is preserved at the top of the `ChartGL` module so Next.js consumers can import it from server components.

**Rollback.**
- npm: deprecate the bad version and publish a fix as a patch. Unpublishing is restricted after 72 hours, so it is not a rollback plan.
- Docs: Vercel's Instant Rollback points the production domain back to a previous deployment. On the Hobby plan, only the immediately previous one is available.

**Docs headers.** `chart-gl-doc/vercel.json` carries the team CSP and security headers for every path, with `'unsafe-inline'` added to `script-src` (§11).

## 17. Architectural decisions

### AD-001 — Extract and refactor time-chart's core rather than adopt a GPU charting library or start from scratch

**Context** — The brief mandates building on `time-chart/`. It contains a working WebGL2 line renderer over segmented float textures, a frame-coalesced render model on d3 scales, a plugin contract, and domain plugins (nucleotide logo, range handle). It also contains a React layer that defeats the performance goal, and a data format that doesn't scale to the new chart types.

**Decision** — We extract the core, layers, line renderer, WebGL helpers and the decoration/interaction plugins. We refactor the core (plugin array, lazy GL, viewport) and rewrite the data layer and the React layer. GPU code stays raw WebGL2 with in-house helpers.

**Alternatives considered** —
- *Adopting deck.gl, ECharts GL or Plotly's WebGL traces:* each is large, opinionated about its own React integration and data model, and none matches "one component, everything is a plugin, D3-compatible".
- *regl or twgl as a GL abstraction:* reasonable, but adds a dependency and an API to learn for helpers time-chart already has in ~60 lines.
- *Extracting time-chart unchanged:* fails requirement 7 (React remounts) and the data-shape needs of 13 new chart types.
- *Starting from scratch:* throws away a working, tuned line renderer.

**Reasoning** — Keeps the proven GPU path and the domain plugins the team already uses, and puts redesign effort exactly where time-chart falls short.

**Consequences** — We own the WebGL code, including context loss, driver quirks and precision. Moving to a GL abstraction later would touch only `gl/` and `renderers/`, because chart and plugin code goes through `core/plugin-api`. The extraction map in §7 is the plan of record.

### AD-002 — Columnar typed-array stores replace `{x, y}[]` arrays

**Context** — time-chart stores data as arrays of `{x, y}` objects in an `Array` subclass. At 10M points, JS objects cost several times the memory of typed arrays, add GC pressure, and are converted again to Float32 on upload. The new chart types also need more than x/y: baseline, category, size, colour value, shared-x multi-series, matrices.

**Decision** — We use three store kinds:
- `columns` — typed arrays; the primary format;
- `matrix` — a row-major Float32 grid;
- `records` — small object arrays, for pie and radar only.

An adapter accepts `{x, y}[]` input. Per-point metadata is looked up by index through callbacks. *(Confirmed by the user, 2026-12-15.)*

**Alternatives considered** —
- *Keep `{x, y}[]`:* zero extraction cost, but fails the 10M-point target on memory and can't express multi-column data.
- *Apache Arrow tables:* a standard columnar format, but a heavy dependency for what amounts to a few typed arrays. An Arrow adapter can come later.

**Reasoning** — Typed arrays upload to WebGL with no conversion, are adopted by reference, and generalize to every planned chart type.

**Consequences** —
- `DataPointsBuffer` is rewritten, though its head/tail delta bookkeeping carries over.
- Callers must not mutate adopted arrays in place.
- The public data API is the most expensive thing to change after 1.0; it must settle during 0.x.

### AD-003 — `ChartGL` mounts the core once; props are diffed into native API calls; streaming goes through the handle

**Context** — Requirement 7: prevent React re-rendering from driving the chart. time-chart's wrappers list nearly every prop as an effect dependency and dispose and recreate the chart on change.

**Decision** — `ChartGL` renders one host `<div>`, creates the core in a mount-only effect and disposes it on unmount. Later prop changes are diffed by group (§9) and applied through the core's own API. Callbacks are held in refs. Data streaming and high-frequency interaction never pass through React.

**Alternatives considered** —
- *Fully controlled* (React state is truth; every change re-renders): idiomatic, but puts React on the hot path, the exact failure being fixed.
- *Fully uncontrolled* (props read once, everything else via ref): simplest, but surprising: changing a prop silently does nothing.

**Reasoning** — Declarative configuration stays natural for the 95% case, while the cost of a parent re-render is a shallow diff with no chart work. That is measurable (§4) and unit-testable (§14).

**Consequences** —
- Every built-in plugin should implement a cheap `update(options)`.
- Plugin identity is `name` + type, so two plugins of the same type need distinct names.
- Docs must teach "configuration through props, streaming through the handle" as the core idea.

### AD-004 — Everything is a plugin, and built-ins get no privileged access

**Context** — "Everything is a plugin" and "highly customizable" only hold if third-party plugins can do what built-ins do. In time-chart, plugins reach into `chart.options`, `chart.model` internals and each other.

**Decision** —
- Chart types, interactions and decorations are all plugins, passed as an array with unique names.
- Built-in charts and plugins import the core only through `core/plugin-api`, the same surface exported to users. Lint enforces this (§7).
- Cross-plugin cooperation goes through core-defined contracts (`hitTest`, `legendItems`, the optional region-query contract of AD-014, viewport requests), never imports.

**Alternatives considered** —
- *A keyed record of plugins (time-chart's shape):* gives named access for free, but the brief asks for an array, and order is useful as draw order.
- *Chart types as distinct components (`<LineChart>`):* rejected by the brief (one component).
- *Allowing built-ins internal access "for performance":* this is how extension APIs rot.

**Reasoning** — The built-ins become the test suite for the extension API. A missing capability shows up the day a built-in needs it.

**Consequences** — `core/plugin-api` must be designed with care and is semver-governed. Some built-ins will need API additions that time-chart didn't have, such as viewport requests and GL layer access.

### AD-005 — The viewport is the single writer of scale domains

**Context** — In time-chart, zoom mutates `chart.options.xRange`, `yRange` and `realTime` directly; auto-range lives in the render model; range plugins read scales directly. Splitting zoom and pan, and adding select-zoom, aspect-locked PCA, and handle-driven viewport changes, multiplies the writers.

**Decision** — A core `Viewport` owns the domains, modes (`auto`, `fixed`, `follow`) and constraints (bounds, extents, aspect lock). Zoom, pan, select-zoom, range plugins and the handle request changes from it. Everything else reads the d3 scales it maintains.

**Alternatives considered** —
- *Keep shared mutable options:* simplest to extract, but constraint logic gets duplicated per plugin and the plugins conflict.

**Reasoning** — One place applies constraints and emits `viewportchange`, so consumers and plugins see one consistent state per frame.

**Consequences** — time-chart's zoom and render-model logic is reorganized, not just moved. `chartZoom` and `chartPan` become small.

### AD-006 — GPU renderers see only affine transforms; categorical axes use index space; log scales deferred

**Context** — "D3-compatible" means the library uses D3 utilities such as d3-scale *(user clarification, 2026-12-15)*. GPU vertex shaders need the data→screen transform as uniforms. Linear and time scales are affine; log, pow and symlog are not, and band scales are discrete.

**Decision** —
- GPU renderers accept linear and time scales.
- Categorical data (bar categories, heatmap tokens) is laid out in integer index space on a linear scale, with labels mapped for ticks and tooltips.
- SVG renderers and overlays may use any d3 scale.
- Log/pow scales on GPU renderers are out of v1.

**Alternatives considered** —
- *Non-linear transforms in the shader per scale type:* doable as shader variants, but it multiplies renderer variants and precision cases for a need nobody stated.
- *Converting data on the CPU each frame:* defeats the GPU path.

**Reasoning** — Covers every v1 chart type with one transform model.

**Consequences** — Adding log scales later is a contained change: a shader variant per GPU renderer plus viewport support. Applying a log scale to a GPU renderer in v1 is a `ChartGLError`, not a silent wrong picture.

### AD-007 — Hybrid rendering: WebGL2 for high-cardinality marks, SVG for low-cardinality and text marks; GL context created lazily

**Context** — The brief's motivation is GPU rendering of millions of points. But pie, radar and nucleotide-logo charts draw tens to thousands of marks, often text, where SVG is sharper, accessible to D3 and cheaper. Each WebGL context also counts against a per-page browser limit.

**Decision** —
- Line, area, rect, point and heatmap renderers are WebGL2.
- Arc (pie), radial (radar) and glyph (nucleotide logo) renderers are SVG via D3.
- Axes, grid, labels and overlays are SVG/HTML.
- The GL canvas and context are created only when a plugin first requests GPU access.

**Alternatives considered** —
- *All-WebGL:* text and glyph rendering in WebGL means SDF font atlases and a lot of code for small data.
- *All-SVG for low-volume charts but eager GL everywhere:* wastes contexts.

**Reasoning** — Each renderer uses the backend that fits its cardinality. Lazy GL keeps SVG-only charts free of context cost.

**Consequences** — Renderers have two backends behind one `Renderer` concept. Hit-testing and theming must work for both. A nucleotide logo at genome scale stays bounded by its level-of-detail cut-off rather than by GPU throughput.

### AD-008 — One WebGL2 context per GPU chart, with context-loss recovery; shared context deferred

**Context** — Browsers cap live WebGL contexts per page (about 16 in Chromium). A dashboard with many GPU charts will lose its oldest contexts.

**Decision** — Each GPU chart owns one lazily created context. Every renderer can rebuild its GPU resources from CPU stores on `webglcontextrestored`. The limit is documented.

**Alternatives considered** — *A shared offscreen context rendering into per-chart 2D canvases (the "virtual context" approach):* removes the cap, but adds a copy per frame, cross-chart scheduling and a significant amount of core complexity before anyone has asked for 16+ charts.

**Reasoning** — Matches time-chart's model, keeps the core simple, and context-loss recovery is needed anyway for driver resets.

**Consequences** —
- CPU stores must stay authoritative (§10).
- The shared-context renderer is the named next step if dashboards with many charts become a requirement (§20). It would live in `core/` and `gl/` without changing the plugin API.

### AD-009 — Cartesian and polar coordinate systems, derived from the installed chart-type plugins

**Context** — time-chart is Cartesian-only. Pie and radar need angle/radius, and Cartesian plugins (zoom, pan, ticks, grid, crosshair, range plugins) make no sense on them.

**Decision** — The core models a coordinate system with its own scales: x/y for Cartesian, angle/radius for polar. The system is derived from the chart-type plugins (§9). Plugins declare `supportedCoordinates`, checked at install.

**Alternatives considered** —
- *An explicit `coordinates` prop:* redundant with the chart type and can contradict it.
- *Pie and radar bypass the model entirely:* tooltip and legend would then need special cases for them.

**Reasoning** — Tooltip, legend and label work across both systems through the same contracts. Misuse fails loudly instead of rendering nonsense.

**Consequences** — Polar charts get no zoom or pan in v1. A third system (e.g. parallel coordinates) would add another variant here.

### AD-010 — ESM-only package, D3 submodules as dependencies, published with Changesets and npm trusted publishing

**Context** — Consumers are modern bundlers and Next.js. CJS output mainly serves Jest-in-CJS setups, which can't render WebGL anyway.

**Decision** —
- Ship ESM only, with types and source maps, and a single root export.
- D3 submodules are regular dependencies, deduplicated by semver ranges in the consumer's install. React is a peer.
- Release with Changesets; publish from GitHub Actions via OIDC trusted publishing with provenance.

**Alternatives considered** —
- *Dual ESM+CJS:* more build config, plus dual-package hazards.
- *D3 as peer dependencies:* forces consumers to install six packages for an implementation detail.
- *Manual `npm publish` with a token:* a long-lived secret and no provenance.

**Reasoning** — The simplest output that serves the real consumers, and the release path with no stored credentials.

**Consequences** — CJS consumers must use a bundler or Node's `require(esm)` support. Adding CJS output later is a Vite config change.

### AD-011 — The library opts in to unit and type tests, an explicit exception to the team's tests-are-opt-in convention

**Context** — The team convention says no tests unless asked. This library's riskiest logic is invisible when it breaks: delta bookkeeping between CPU stores and GPU segments, viewport constraints, and prop diffing that must never remount. A silent off-by-one there corrupts charts for every consumer.

**Decision** — Vitest unit tests for non-GL logic and type tests for the public API gate merges (§14). No browser, visual or e2e tests in v1. *(Confirmed by the user, 2026-12-15.)*

**Alternatives considered** —
- *No tests (the convention default):* leaves only the manual docs check.
- *Full visual regression from day one:* a WebGL screenshot pipeline is costly and flaky for a 1–2 person team.

**Reasoning** — Tests sit where defects are both likely and silent; rendering is checked by eye on the docs examples.

**Consequences** — Implementers of `data/`, `transforms/`, `core/` and `react/` write tests as part of the feature. Other modules follow the team default.

### AD-012 — Docs are a static Nextra export on Vercel; API reference generated from TSDoc

**Revised 2026-12-15** — The user changed the docs host from Cloudflare Pages to Vercel. The static export, the team CSP and the API reference are unchanged.

**Revised 2026-12-17** — The static export's inline scripts don't run under `script-src 'self'`. The user chose to allow `'unsafe-inline'` in the docs' `script-src` rather than per-page hashes or dropping the static export (§11).

**Context** — Every component must be documented (requirement 8). The docs must be hosted on Vercel and ship the team's strict CSP. The docs have no server-side needs.

**Decision** — Next.js + Nextra with `output: 'export'`, served by Vercel as plain static files, with the team CSP and security headers in `chart-gl-doc/vercel.json`. Hand-written guides and example pages, plus a TypeDoc-generated API reference. Production docs deploy on release; previews deploy on every PR through Vercel's GitHub integration.

**Alternatives considered** —
- *Cloudflare Pages:* the team platform and the original choice; replaced by the user's hosting requirement.
- *Next.js on Vercel without the static export:* would allow server features, including per-request CSP nonces for Next's inline scripts, at the cost of rendering every page on request. Not adopted; the docs allow `'unsafe-inline'` instead (§11).
- *Per-page script hashes generated at build time:* keeps `'unsafe-inline'` out, but needs per-route headers written through Vercel's Build Output API. Not adopted for now; it remains the way to tighten the docs CSP later.
- *GitHub Pages:* can't set response headers, so no CSP.
- *Storybook alongside Nextra:* a second site to maintain for examples the docs already run.

**Reasoning** — Vercel is the required host. The static export keeps the docs free of server code, and shipping the team CSP (with inline scripts allowed) makes the docs a standing CSP compatibility test for everything but inline scripts. The docs have no sign-in and no user content, which limits what `'unsafe-inline'` exposes.

**Consequences** — No server features (ISR, API routes) in the docs. The team conventions' Cloudflare `_headers` guidance doesn't apply to the docs; the same policy lives in `vercel.json`. TSDoc quality becomes a documentation requirement, and reviewers treat missing TSDoc on exports as incomplete.

### AD-013 — t-SNE, PCA and design-space charts visualize precomputed coordinates

**Context** — These are point-cloud views of ML outputs. Computing t-SNE on millions of points in a browser is impractical, and PCA on large matrices belongs in the data pipeline that produces them.

**Decision** — The three chart types take precomputed 2D coordinates plus optional columns (category, metric, size). PCA accepts optional explained-variance values (axis labels) and loading vectors (drawn as an SVG biplot overlay). No projection or clustering runs in the library.

**Alternatives considered** — *In-browser PCA via SVD or t-SNE in a worker:* adds numerical code, dependencies and long-running main-thread work for data that is normally computed in Python.

**Reasoning** — Keeps the library a renderer, consistent with "no models" in §3.

**Consequences** — If in-browser projection is wanted later, it belongs in a separate optional module that produces a `columns` store. The chart types don't change.

### AD-014 — Point selection is a generic plugin over an optional region-query contract

**Context** — The user decided on 2026-12-15 that box/lasso selection applies to every point chart (t-SNE, design-space, PCA), not only `designSpaceChart` as §8 first said. A generic selection plugin can't reach chart internals (AD-004), and highlighting an arbitrary index set (say 3M of 10M points) can't be expressed as a uniform or a per-category LUT.

**Decision** —
- A generic interaction plugin, `chartSelect` (`plugins/chart-select`), owns the gesture (box or lasso), the SVG outline, the `select` event, and the runtime API (get, set, clear, shape).
- `core/plugin-api` gains an optional chart-type contract: `hitTestRegion(region)` returns, per series, a `Uint32Array` of visible point indices inside a box or polygon in data coordinates; `setSelection(selection | null)` asks the chart type to dim unselected points. Chart types that implement neither are ignored.
- The highlight is a per-point R8 mask texture (1 byte per point), uploaded only when the selection changes and rebuilt from the CPU-side selection on context restore. It never re-uploads positions or categories.
- Defaults (user, 2026-12-17): the selection gesture is Alt + primary-button drag; appends keep a selection, head trims drop trimmed indices and shift the rest, a replace clears it.

**Alternatives considered** —
- *Selection inside each point chart:* three copies of the gesture code, and no selection for third-party chart types.
- *A bit-packed mask (1 bit per point):* an eighth of the memory, at the cost of bit arithmetic in the shader; revisit if 10 MB per 10M points matters.
- *Drawing the selected points again over a dimmed base:* uploads 4 bytes per selected point and costs a second draw.

**Reasoning** — The gesture and the event are generic; only "which of my points are in this region" and "how do I dim" are chart-specific, so those are the contract.

**Consequences** — §10's "uniforms and LUT updates only" has one documented exception. `designSpaceChart` and `pcaVisualization` implement the contract in their own features (FEAT-025, FEAT-026).

## 18. Constraints

**Hard constraints** (from the brief or the team):

- Two top-level projects: `chart-gl/` (TypeScript, React, Vite npm package) and `chart-gl-doc/` (Next.js + Nextra).
- The package exports one React component, `ChartGL`; functionality comes from props and a `plugins` array.
- Built on the WebGL and core code extracted from `time-chart/`.
- D3-compatible in the sense of using D3 utilities and components.
- React must not drive chart updates; the native imperative API is exposed and documented.
- Every built component and plugin is documented.
- The team frontend conventions apply to all React/TypeScript code, including naming, exports, component style and the security baseline. Tests are opted in for the library only (AD-011).
- Must run under the team's standard CSP.
- MIT license, with upstream TimeChart's copyright notice retained.

**Strong preferences:**

- One or two developers, no hard deadline.
- Incremental 0.x releases: core and line chart first, then the other chart types.
- Public npm distribution.
- Vercel as the docs hosting platform (changed from Cloudflare on 2026-12-15).

## 19. Assumptions

Items the user confirmed on 2026-12-15 are marked ✓; the rest were decided here without confirmation.

| Assumption | Basis | If wrong |
|---|---|---|
| ✓ 10M points per chart (line/area/scatter), 1M bars, 60 fps on integrated-GPU laptops | Proposed default, accepted | Higher targets pull LOD decimation and Web Worker transforms (§12) into v1 |
| ✓ Columnar typed-array stores; live streaming kept | Proposed default, accepted | — (AD-002) |
| ✓ Public npm, MIT | Proposed default, accepted | Private registry changes only the publish step and docs install snippets |
| ✓ Docs on Vercel via static export | User requirement, 2026-12-15, replacing Cloudflare Pages | Dropping the static export would allow server features, including CSP nonces (§20) |
| ✓ Unit + type tests for the library | Proposed default, accepted | — (AD-011) |
| ✓ 1–2 developers, no deadline, incremental 0.x | Proposed default, accepted | A deadline would argue for shipping fewer chart types in the first release, not for changing structure |
| ✓ Design-space chart is a 2D scatter of candidate designs | User clarification | — |
| The second `stacked-area-chart` in the brief means `stacked-bar-chart` | Duplicate in the list; user did not object | If a different chart was meant, it needs mapping onto renderers (§8) |
| `accuracyCurve` is a metric-per-step/epoch line chart for one or more runs, with an optional variance band | Common ML meaning; not specified | ROC/PR curves would also be line-based; only the chart's options and defaults change |
| `attentionHeatmap` handles matrices up to 4096 × 4096; head/layer selection is driven by the host app replacing the matrix | Typical transformer sequence lengths; not specified | Larger matrices need texture tiling (§12); built-in head/layer navigation is a plugin feature, not a structural change |
| t-SNE / PCA / design-space take precomputed coordinates | Not specified; computing them in-browser is impractical at scale | In-browser projection becomes an optional separate module (AD-013) |
| WebGL2 required; no WebGL1/Canvas2D fallback | WebGL2 is universal in target browsers; time-chart already requires it | A fallback renderer per mark type — substantial work, contained to `renderers/` |
| Browser support: last two majors of Chrome/Edge/Firefox, Safari ≥ 15 | Not specified | Older Safari would rule out WebGL2 and force a fallback |
| React 18 and 19 supported | time-chart's existing peer range | Dropping 18 simplifies nothing structural |
| ESM-only output | Modern consumers; CJS rarely needed for a WebGL UI library | Adding CJS is a build-config change |
| Pie and radar have no zoom/pan | Not specified; unusual for polar charts | Polar zoom would need polar-aware zoom/pan plugins |
| No implicit default plugins | Explicit composition matches "everything is a plugin"; better tree-shaking | Adding a `defaultPlugins()` helper later is trivial |
| Theming via CSS custom properties (`--chartgl-*`) and shadow parts | Shadow DOM isolates external CSS; custom properties and `::part` are the supported way in | A JS theme object could be added alongside without structural change |
| `time-chart/` is deleted once extraction completes | Brief says "extract"; two copies would drift | Keeping it costs only confusion |
| The docs site uses Tailwind + dandy-ui for custom example controls | Team convention | If dandy-ui conflicts with Nextra's theme CSS, plain Tailwind; docs-only impact |

## 20. Open questions

| Question | Blocks | How to resolve |
|---|---|---|
| Is publishing the time-chart-derived code — including the nucleotide, range-handle and group-label plugins, which aren't in upstream TimeChart and came from a `@shared/chart` package in another monorepo — under this repo's MIT license with the current copyright holder cleared with whoever owns that code? | First public npm release; public docs deploy | Repository owner confirms with the code's original owner. Not a technical decision |
| Is the npm name `chart-gl` available, or is a scope (`@<scope>/chart-gl`) needed? | Package name in `package.json`, docs install snippets | Run `npm view chart-gl` before scaffolding |
| Can the library avoid `style-src 'unsafe-inline'` via constructable stylesheets (`adoptedStyleSheets`) across target browsers, for consumers with stricter CSPs than the team's? | Nothing in v1 (the team CSP allows inline styles); blocks claiming strict-CSP support | Researcher: CSP treatment of constructable stylesheets per browser |
| Which Next.js major does the current Nextra release support? | Docs scaffold | Check Nextra's peer dependencies at scaffold time |
| ~~Next.js's inline bootstrap and payload scripts are blocked by the team CSP in the static export~~ **Resolved 2026-12-17:** the docs allow `'unsafe-inline'` in `script-src` (§11, AD-012) | — | User decision; per-page hashes remain the option to tighten it later |
| How does a release trigger the production docs deploy on Vercel? `vercel.json` turns off Git deployments of `main`. Options include deploying from the release workflow with the Vercel CLI, a Vercel deploy hook, or a production branch that the release workflow updates | FEAT-036's production docs deploy | Architect, when FEAT-036 is specified |
| What accessibility is expected — an accessible name and summary per chart, keyboard navigation of data points, data-table fallbacks? | Nothing structural now; adding ARIA attributes and a summary slot later is contained to `react/` and the legend/tooltip plugins | User decision; not stated in the brief |
| Will any page need more than ~16 GPU charts live at once? | Whether the shared-context renderer (AD-008) moves into scope | User or product decision once dashboard use cases are known |
| Are log or other non-linear scales needed on GPU-rendered charts (e.g. log-y for loss curves)? | Nothing in v1 (AD-006) | User decision when a chart needs it; then a shader variant per GPU renderer |

## 21. Feature boundaries

**Functional areas**

| Area | Owns |
|---|---|
| Workspace & delivery | pnpm workspace, shared TS/ESLint config and boundary rules, CI, Changesets, npm publishing, docs deployment and `vercel.json` headers |
| Core | Host and shadow root, layers (lazy GL), render loop, viewport and scales, coordinate systems, plugin host and `core/plugin-api`, events, theme, `ChartGLError`, context-loss handling |
| Data | Column/matrix/record stores, `{x,y}` adapter, delta bookkeeping, origin/precision handling, transforms (stack, bin) |
| React | `ChartGL`, prop diffing, `ChartGLHandle`, `onReady`/`onError`, StrictMode and SSR-import safety |
| GPU renderers | gl-line (extracted), gl-area, gl-rect, gl-point, gl-heatmap; colormap LUTs |
| SVG renderers | svg-arc, svg-radial, svg-glyph (extracted) |
| Chart types | The 14 chart-type plugins in §8, each with `hitTest` and `legendItems`; point charts also with the region-query contract (AD-014) |
| Interaction & decoration plugins | `chartZoom`, `chartPan`, `chartTicks`, `chartGrid`, `chartLabel`, `chartTooltip`, `chartLegend`, `chartCrosshair`, `chartRangeSelector`, `chartRangeHandle`, `chartGroupLabels`, `chartEvents`, `chartSelectZoom`, `chartSelect` |
| Documentation | Docs site structure, generated API reference, live examples, guides, performance page |

**Rules that cross every area**

- Charts and plugins use the core only through `core/plugin-api`; a missing capability is added there (AD-004).
- No feature puts per-frame or per-hover work through React state, and nothing remounts the chart on a prop change (AD-003).
- Only the viewport writes scale domains (AD-005).
- CPU stores are authoritative; anything on the GPU must be rebuildable from them (§10).
- No consumer-supplied string is ever inserted as HTML (§11).
- Every plugin and renderer releases everything it created — DOM nodes, listeners, GPU resources — on dispose.
- Visual-only changes never re-upload data (§10).
- A feature that adds or changes a public export includes its docs page and TSDoc; it is not done without them (§13).
- Unit tests accompany changes to `data/`, `transforms/`, `core/` and `react/` (AD-011).

**Sequencing the architecture forces**

1. **Workspace & delivery scaffold** — both projects, workspace linking, lint boundaries, CI. Everything else lands into it.
2. **Data + core extraction** — stores, viewport, plugin host, lazy GL layer, render loop. Nothing renders without them.
3. **React layer** — `ChartGL` and the handle. Docs examples need it.
4. **First vertical slice** — gl-line + `lineChart` + `chartTicks`, `chartGrid`, `chartLabel`, `chartZoom`, `chartPan`, `chartTooltip`, `chartLegend`, plus the docs foundation and performance page. This proves the plugin API, the React contract and the 10M-point target before more chart types are built on them.
5. **Renderer families**, each unlocking several chart types, in any order after step 4:
   - gl-point → design-space, t-SNE, PCA
   - gl-rect + stack/bin → bar, stacked bar, histogram
   - gl-area + stack → area, stacked area, accuracy curve (also needs gl-line)
   - gl-heatmap → attention heatmap
   - SVG polar (arc, radial) + polar coordinates → pie, radar
   - svg-glyph → nucleotide logo (extracted; can come early)
6. **Remaining salvaged plugins** — crosshair, range selector (with its HTML-injection fix), range handle, group labels, events, select-zoom — after step 4, since they depend on the viewport and `hitTest`.
7. **Delete `time-chart/`** once steps 2–4 and the nucleotide logo have landed and nothing references it.
8. **First public npm release** — after the provenance question in §20 is resolved.
