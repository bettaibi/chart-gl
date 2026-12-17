---
id: FEAT-015
title: "Docs: getting started, concepts and guides"
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-015 — Docs: getting started, concepts and guides

## 1. Summary

Writes the narrative half of the documentation site:

- a **Getting started** page that takes a developer from install to an interactive chart;
- **Concepts** pages that explain the ideas the foundation features introduced (plugins, viewport, series and stores, coordinates, the React/imperative contract, theming, errors and WebGL context);
- **Guides** for the four core journeys and for host-built controls.

Per-plugin and per-chart reference pages are written by their own features. This feature covers everything that cuts across them.

## 2. User story

> As an **application developer** new to chart-gl, I want a short path to my first chart and clear explanations of how configuration, streaming and plugins work, so that **I use the library the way it was designed — props for configuration, the handle for high-frequency work — instead of fighting it**.

## 3. Context

- **Governing architecture:**
  - §13 Documentation architecture: content sections and rules;
  - AD-012: static Nextra export, API reference generated from TSDoc;
  - §2: the core journeys the guides follow;
  - §3: "the docs show how to build such controls in the host app", for the toolbar buttons, series picker and fullscreen toggle dropped from time-chart.
- **Docs ownership (set across all feature specs):**
  - Foundation features FEAT-002 to FEAT-009 ship complete TSDoc, which feeds the generated API reference. Their narrative Concepts pages are owned here.
  - Each chart and plugin feature writes its own **Charts/** or **Plugins/** page.
  - FEAT-001 owns the site skeleton, the live-example harness (one file both renders and is shown as source) and TypeDoc generation.
  - FEAT-016 owns the performance page.
- **Builds on:**
  - `ChartGL` and the handle (FEAT-009);
  - line chart and gl-line renderer (FEAT-010);
  - ticks, grid and labels (FEAT-011);
  - zoom and pan (FEAT-012);
  - tooltip (FEAT-013);
  - legend (FEAT-014).

  These are the first vertical slice, so every example here can use real, built-in plugins.
- There is no existing documentation besides `README.md` (two lines) and `time-chart/chart/src/plugins_extra/README.md` (upstream, not carried over).

## 5. Functional requirements

**Getting started**

1. A **Getting started** page covers:
   - installing the package and its React peer dependency (React 18 or 19);
   - rendering a first chart: `lineChart`, `chartTicks`, `chartGrid`, `chartZoom`, `chartPan` and `chartTooltip` over generated data;
   - giving the chart a size, since it fills the element the host app gives it;
   - using it in a Next.js app: import-safe in server components, renders in the browser.

   It ends with a live example identical to the code shown.

**Concepts** (one page each, each with at least one live example)

2. **Plugins.** Covers:
   - "everything is a plugin" and the three kinds (chart-type, interaction, decoration);
   - array order is draw order;
   - unique names, and naming two plugins of the same type;
   - no implicit default plugins;
   - built-ins have no privileges a custom plugin lacks;
   - how plugin options update without reinstalling;
   - reading a plugin's runtime API through `plugin(name)`.
3. **Viewport.** Covers:
   - the viewport as the single owner of the visible domain;
   - modes `auto`, `fixed` and `follow`;
   - constraints (bounds, extents, aspect lock);
   - `viewportchange` / `onViewportChange`;
   - setting and resetting the view from the handle.
4. **Series and data.** Covers:
   - series vs. store;
   - `columns`, `matrix` and `records` stores and which chart types use them;
   - typed arrays adopted by reference, so the caller must not mutate them afterwards;
   - the `{x, y}[]` adapter and its one-time copy;
   - ascending `x` for ordered charts;
   - append, prepend and trim;
   - why per-point metadata is looked up by index;
   - x precision and origins.
5. **Coordinates.** Covers:
   - Cartesian vs. polar;
   - how the coordinate system is derived from the chart-type plugins;
   - `COORDINATE_CONFLICT`;
   - why zoom, pan and ticks are rejected on a pie chart.
6. **React and the imperative API.** Covers:
   - "configuration through props, streaming through the handle" (AD-003);
   - the four prop groups and what changing each does;
   - why inline plugin arrays are safe;
   - the handle's methods;
   - `onReady`;
   - typed events with `on`/`off`;
   - the chart is never recreated by prop changes;
   - StrictMode behaviour;
   - never pushing high-frequency data through React state.
7. **Theming.** Covers:
   - the documented `--chartgl-*` custom properties;
   - `::part` styling of tooltip and legend;
   - categorical palette and colormaps;
   - when to call `refreshTheme()`.

   It includes a live light/dark example driven by host CSS.
8. **Errors, WebGL and context loss.** Covers:
   - `ChartGLError` and its codes;
   - `onError`;
   - development-only checks;
   - the WebGL2 requirement and the fallback;
   - the per-page WebGL context limit (about 16 in Chromium, Architecture §12) and which charts don't count against it;
   - context-loss recovery.

**Guides** (each a task-oriented walkthrough with live examples)

9. **Streaming data.** Covers:
   - appending through the handle and calling `update()`;
   - `follow` mode;
   - sliding windows with trim;
   - batching many appends into one frame;
   - showing that the host component doesn't re-render.
10. **Writing a custom plugin.** Builds an overlay plugin that draws with d3-selection into its SVG group, subscribes to viewport changes, supports `update(options)` and exposes a runtime API, showing that subscriptions are released automatically on dispose.
11. **Building a custom chart type from renderers.** Builds a chart-type plugin on the exported gl-line renderer that implements `hitTest` and `legendItems`, so the built-in tooltip and legend work with it unchanged.
12. **Using D3 inside plugins.** Covers:
    - the viewport's d3 scales;
    - d3-axis and d3-shape in a plugin's SVG group;
    - the text-only rule for strings (`.text()`, never `.html()`).
13. **Host-app controls.** Builds a "reset zoom" button, a series picker and a fullscreen toggle in the host app on top of the handle (`viewport.reset()`, series visibility, `resize()`). These replace time-chart's dropped `@shared/ui` widgets (Architecture §3).
14. **Performance.** Covers:
    - typed arrays vs. object arrays;
    - avoiding React state for data;
    - visual-only changes are free;
    - the WebGL context budget for dashboards;
    - where the limits are (Architecture §12 ceilings).

    It links to the performance page (FEAT-016).

**Rules for every page here**

15. Every example is live, and the code shown is the code that runs, through FEAT-001's harness.
16. Every example generates its data in the browser and ships no large data files.
17. Every example imports the package by name, exactly as a consumer would.
18. Every page links to the relevant generated API-reference entries, rather than hand-writing option tables.
19. Pages appear in the site navigation under their section (§13 order: Getting started, Concepts, Charts, Plugins, Guides, API reference), and are found by the site search.
20. All pages build in the static export and run under the team CSP.

## 6. Acceptance criteria

**Happy path**
- **Given** the docs site **When** a developer opens Getting started and follows it in a fresh React app **Then** they get the same interactive line chart (ticks, grid, zoom, pan, tooltip) shown on the page, with no steps beyond those listed.
- **Given** any page in Concepts or Guides **When** it loads **Then** each live example renders, and the source shown beside it is the file that runs it.
- **Given** the Streaming guide example **When** it streams for 10 seconds **Then** the line grows smoothly, and the example's render counter shows no host component re-renders after mount.
- **Given** the custom-chart-type guide **When** the reader hovers the custom chart **Then** the built-in `chartTooltip` shows its values and `chartLegend` lists it, with no changes to either plugin.
- **Given** the Host-app controls guide **When** the reader zooms and then clicks the example's "Reset zoom" button **Then** the initial view returns.
- **Given** the Theming page **When** the reader switches the example's host theme between light and dark **Then** the chart's colours change after `refreshTheme()`, as described.

**Links and navigation**
- **Given** any page from this feature **When** a link to the API reference is followed **Then** it lands on an existing generated entry. The docs build reports no broken internal links.
- **Given** the site search **When** "follow mode", "refreshTheme" or "context loss" is searched **Then** the relevant Concepts page is in the results.

**Security and CSP**
- **Given** the docs preview deployment with the team CSP from `vercel.json` **When** every page from this feature is visited **Then** the browser console shows no CSP violations and no errors.
- **Given** the D3 guide **When** its example renders a label containing markup **Then** the markup is shown as text, demonstrating the rule the guide teaches.

**Errors**
- **Given** the Errors page **When** its example deliberately installs a Cartesian plugin on a pie chart **Then** the example shows the reported `ChartGLError` code, through `onError`, on the page.

**Build**
- **Given** a pull request touching these pages **When** CI runs **Then** the docs static export builds, which compiles every example and catches broken public imports (Architecture §14).

## 7. User experience

- A reader arriving from npm sees Getting started first, and can copy a working chart in a few minutes.
- Concepts pages are short explanations, each anchored by one or two live examples.
- Guides are step-by-step builds that end in something working.
- Every example sits beside its source, so what the reader copies is what they just saw run.
- Navigation follows §13's section order, and site search covers all pages.
- Pages use the Nextra docs theme's layout, keyboard navigation and heading structure. Example controls (buttons, toggles) use the docs site's Tailwind/dandy-ui setup and are keyboard-operable.

## 8. Frontend scope

All of this feature is docs-site work in `chart-gl-doc/`, implemented by the Frontend Expert.

- Content pages (MDX) for Getting started, the seven Concepts pages and the six Guides, in the Nextra content sections FEAT-001 created.
- Example components. Each is a single client-component file rendered and displayed through the FEAT-001 harness, importing `chart-gl` by package name only (Architecture §7, §13).
- Small client-side data generators the examples need: random walks, streaming tick sources and categorical samples. Large-volume generators belong to FEAT-016; sharing a helper module is the implementer's call.
- Host-side example controls built with the docs site's Tailwind/dandy-ui setup, never shipped in the library (Architecture §3).
- Navigation ordering and cross-links to the generated API reference and to each Charts and Plugins page.
- Docs follow the team docs rules: no source maps, console output dropped, team CSP (FEAT-001 config).
- No library code changes. If writing a guide exposes a missing or awkward public API, record it as a finding against the owning feature; do not change the library here.
- No automated tests. The docs static build in CI is the gate (Architecture §14).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature is static documentation content built at build time and run in the browser.

## 12. Security requirements

- Examples practise what the library requires: consumer strings are rendered as text, and there is no `dangerouslySetInnerHTML`, `innerHTML` or D3 `.html()` in example code.
- Examples make no network requests, and every page runs under the team CSP without exceptions (Architecture §11, §13).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| An example imports a non-exported internal path | The docs build fails: the `exports` map blocks deep imports (Architecture §7) |
| The visitor's browser lacks WebGL2 | The examples show `ChartGL`'s fallback content (FEAT-009), and the page stays readable |
| Too many live GPU examples on one page | Keep each page's live GPU charts well under the browser's context limit. The Errors page explains the limit |

## 15. Edge cases

- Pages with several live charts must stay under the per-page WebGL context limit (Architecture §12). Combine or lazy-mount examples if a page approaches it.
- Readers on touch devices: gesture instructions (Ctrl/⌘ + wheel, pinch) in examples must mention the touch equivalents.
- Install snippets depend on the final npm package name (FEAT-001's open question).

## 16. Dependencies

- **FEAT-009** — hard. Every example mounts `ChartGL` and many use the handle.
- **FEAT-010** — hard. Getting started, Streaming and the custom-chart-type guide use `lineChart` and the gl-line renderer.
- **FEAT-011** — hard. Getting started and most examples use ticks, grid and labels.
- **FEAT-012** — hard. Getting started and the Host-app controls guide (reset zoom) use zoom and pan.
- **FEAT-013** — hard. Getting started and the custom-chart-type guide demonstrate the tooltip.
- **FEAT-014** — hard. The custom-chart-type guide and the series-picker example use the legend contract.
- **FEAT-016** — soft. The Performance guide links to the performance page; until it lands, the link can be added later.
- **FEAT-001** — through the above. Site skeleton, live-example harness, TypeDoc API reference, CSP headers.

## 17. Out of scope

- Per-chart and per-plugin reference pages (written by FEAT-010 to FEAT-014, FEAT-017 to FEAT-035).
- The performance page (FEAT-016).
- Generated API reference tooling (FEAT-001).
- Release notes and changelog (FEAT-036).
- Documenting the framework-free core for non-React use (Architecture §3 non-goal).
- A migration guide from time-chart (there are no external consumers of the legacy package in scope).
- Versioned docs for multiple releases.

## 18. Test scenarios

- Follow Getting started verbatim in a fresh Vite React app and a fresh Next.js App Router app.
- Visit every page on the CSP-enforcing preview deployment; check the console for CSP violations and errors.
- Compare each example's shown source against the running behaviour (spot-check edits through the harness).
- Run the build's broken-link check.
- Search for each concept term.
- View the pages on a browser without WebGL2 (or with WebGL disabled): fallback shown, pages readable.
- Navigate examples' host controls by keyboard.

## 19. Definition of done

- [ ] Getting started, the seven Concepts pages and the six Guides are published in the site navigation.
- [ ] Every example is live, uses shown-equals-running source, generates its data client-side and imports by package name.
- [ ] Cross-links to the API reference and to the Charts/Plugins pages resolve; there are no broken links.
- [ ] The docs static export builds in CI; there are no CSP violations on the preview.
- [ ] Any library API gaps found while writing are recorded against their owning features.
- [ ] No automated tests (docs content). The build is the gate.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Final npm package name for install snippets (`chart-gl` or scoped). | No — write `chart-gl` and update when FEAT-001's question is answered | User (FEAT-001 open question) |
| Should the Concepts section also include a dedicated **Events** page, or is the typed event map covered enough inside "React and the imperative API"? | No | Implementer, noted in `things-to-flag.md` |
| Should the docs site meet an accessibility bar beyond the Nextra theme's defaults (e.g. a WCAG audit of the site)? | No | User |
