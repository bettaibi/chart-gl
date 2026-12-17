---
id: FEAT-011
title: Axis ticks, grid and labels
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-011 — Axis ticks, grid and labels

## 1. Summary

Three decoration plugins for Cartesian charts:

- `chartTicks` — x and y axes with tick marks and tick labels;
- `chartGrid` — grid lines and an optional zero line;
- `chartLabel` — axis titles.

They are extracted from time-chart's `d3Axis`, `grid-plugin` and `axis-labels-plugin`. They read scales from the viewport, redraw only when the viewport or size changes, and show category labels for index-scale axes (bar categories, heatmap tokens) without overlapping text.

## 2. User story

> As an **application developer**, I want to add `chartTicks()`, `chartGrid()` and `chartLabel({ … })` to my chart's plugins, so that **my end users can read values off the axes and know what each axis measures**.

## 3. Context

- **Extraction (Architecture §7):** all three are marked *Keep*, meaning mechanical changes only.
  - `plugins/d3Axis.ts` → `plugins/chart-ticks`;
  - `plugins/grid-plugin.ts` → `plugins/chart-grid`;
  - `plugins/axis-labels-plugin.ts` → `plugins/chart-label`.

  The changes that follow from the architecture:
  - each plugin uses `core/plugin-api` only (AD-004);
  - each redraws on viewport change and resize instead of on every frame (Architecture §12 "Axes and grid redraw only on viewport change");
  - colours come from the theme (FEAT-008), not hard-coded values or the host's CSS `color`;
  - styling is applied through CSSOM / D3 attribute setters, never string-built `style` attributes (Architecture §11).
- **Legacy behaviour:**
  - `d3Axis.ts`:
    - draws `axisBottom` on x at the bottom padding edge and `axisLeft` on y at the left padding edge;
    - adds `baseTime` back to x so labels show absolute values;
    - forces x tick text through `` `${x}` ``, which defeats time formatting. This is a legacy quirk that is not carried over;
    - redraws on every model update.
  - `grid-plugin.ts`:
    - draws horizontal and vertical dashed lines and an optional emphasized zero line;
    - defaults: colour `#e5e7eb`, width 1, opacity 0.5, dash `2,2`, about 5 horizontal and 10 vertical lines, zero line off (when on: `#374151`, width 1, opacity 1, solid, drawn only when 0 is inside the y domain);
    - places lines at evenly spaced fractions of the domain, not at tick values (see §20).
  - `axis-labels-plugin.ts`:
    - draws an x title centred horizontally below the x axis and a y title rotated −90° at the left;
    - defaults: font size 12 px, bold, x offset −25 (below the axis), y offset 15;
    - removes and recreates the titles 10 ms after every update.
- **Governing architecture:** §8 (index scale type, AD-006), §9 (factory naming, coordinates), §11 (text only), §12 (SVG path), §13 (docs).
- **Builds on:** viewport and scales with their linear/time/index types (FEAT-006), theme variables (FEAT-008), `ChartGL` (FEAT-009). The docs examples use `lineChart` (FEAT-010).

## 5. Functional requirements

**chartTicks**

1. `chartTicks(options?)` is a decoration plugin supporting only Cartesian coordinates. Installing it on a polar chart is rejected per FEAT-006: it throws in development, and in production it is skipped and reported via `onError`.
2. It draws an x axis along the bottom edge of the plot area and a y axis along its left edge. Each can be turned off independently; both are shown by default.
3. Tick values are absolute data values, independent of any internal x origin.
4. A linear scale uses the scale's own tick generation and default number formatting.
5. A time scale uses time-aware tick generation and multi-scale time formatting, so labels read as dates and times appropriate to the visible span (e.g. hours when zoomed to a day, months when zoomed to a year).
6. An index scale places ticks only at integer positions and labels them with the category labels supplied by the chart-type plugin (e.g. bar categories, heatmap tokens).
7. When the labels at every integer position would overlap, ticks are thinned to a regular subset so that no two labels overlap. Zooming in reveals more labels, until every visible position is labelled.
8. Per axis, the developer can set a tick-count hint and a formatter function. Formatter output is rendered as text.
9. Axes redraw when the viewport domain changes, when the chart resizes, and when theme or options change. They do not redraw on frames where none of these changed (e.g. hover-only frames).

**chartGrid**

10. `chartGrid(options?)` is a decoration plugin supporting only Cartesian coordinates. Its lines are drawn behind the chart's data marks.
11. It draws horizontal lines (for the y axis) and vertical lines (for the x axis), each independently toggleable and both on by default. Lines are clipped to the plot area.
12. Line colour, width, opacity and dash pattern are configurable. Colour defaults to the theme's grid colour. Width defaults to 1, opacity to 0.5 and dash to `2,2` (legacy defaults).
13. An optional zero line (off by default) draws an emphasized horizontal line at y = 0, only while 0 is within the y domain. Its colour, width, opacity and dash are configurable. Its colour defaults to the theme's axis colour; the other defaults come from legacy.
14. Grid line positions follow the rule chosen in §20. Working assumption: lines sit at the scale's tick values for the configured count hints, so that with default options they coincide with `chartTicks`' ticks.
15. The grid redraws under the same conditions as the axes (FR 9).

**chartLabel**

16. `chartLabel(options?)` is a decoration plugin supporting only Cartesian coordinates. It draws an optional x-axis title below the x axis, centred horizontally, and an optional y-axis title rotated −90° near the left edge, vertically centred.
17. A title that is not supplied, or is empty, is not drawn. Title text, font size (default 12 px) and offsets from the axis (legacy defaults: x −25, y 15) are configurable. Text colour and font family come from the theme.
18. Titles reposition on resize. They are not recreated on every frame.

**All three**

19. Each plugin supports `update(options)`, so changing its options through the `plugins` prop updates the drawing without reinstalling (AD-003).
20. Each plugin removes every element it created when disposed.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with `chartTicks()` **When** it mounts **Then** an x axis appears along the bottom of the plot area and a y axis along its left, each with ticks and labels matching the visible domain.
- **Given** a chart whose x scale type is time and whose data spans one week **When** it renders **Then** x tick labels show days, and zooming to a two-hour window shows hour/minute labels.
- **Given** a chart with `chartTicks()` and `chartGrid()` with default options **When** it renders **Then** every horizontal grid line lies on a y tick and every vertical grid line lies on an x tick (per the §20 working assumption).
- **Given** `chartLabel` with x title "Step" and y title "Loss" **When** the chart renders **Then** "Step" appears centred below the x axis, and "Loss" appears rotated −90° at the left, vertically centred.
- **Given** a mounted chart with `chartTicks()` **When** the user pans **Then** the ticks and labels follow the new domain on the same frame as the data.

**Index scales**
- **Given** a chart with an index x scale and 12 categories labelled by the chart-type plugin **When** there is room for every label **Then** each integer position shows its category label, and no tick appears between positions.
- **Given** an index axis with 4,096 token labels **When** fully zoomed out **Then** only a regular subset of labels is shown, no two labels overlap, and zooming in progressively reveals more until every visible position is labelled.

**Options**
- **Given** `chartTicks` with the y axis turned off **When** the chart renders **Then** only the x axis is drawn.
- **Given** `chartTicks` with a y formatter that returns `"<b>x</b>"` **When** the chart renders **Then** the label shows the literal text `<b>x</b>`, and no bold element exists in the DOM.
- **Given** `chartGrid` with the zero line on and a y domain of [−5, 5] **When** the chart renders **Then** an emphasized horizontal line is drawn at y = 0.
- **Given** the same chart **When** the y domain changes to [1, 10] **Then** the zero line is not drawn.
- **Given** a mounted chart **When** the developer changes `chartGrid`'s dash option through the `plugins` prop **Then** the grid redraws with the new dash, and the plugin is not reinstalled.

**Redraw discipline**
- **Given** a mounted chart with all three plugins **When** the pointer moves over the plot without changing the viewport **Then** no axis, grid or title element is added, removed or modified (observable with a DOM mutation observer).
- **Given** a mounted chart **When** the host element is resized **Then** axes, grid and titles reposition to the new plot area on the next frame.

**Theming**
- **Given** the page sets the theme's text and grid custom properties **When** the chart mounts **Then** tick labels and titles use the text colour and grid lines use the grid colour.
- **Given** those properties change **When** `refreshTheme()` is called **Then** the new colours are applied.

**Errors**
- **Given** a development build **When** `chartTicks()` is installed on a chart whose chart-type plugin is `pieChart` **Then** installation throws an error naming the plugin and the unsupported coordinate system.
- **Given** the same configuration in production **Then** the plugin is skipped, the error is reported via `onError`, and the pie still renders.

**Empty state**
- **Given** a chart with no data and a fixed viewport **When** it mounts **Then** the axes and grid render for the fixed domain.
- **Given** a chart with no data and an auto viewport **When** it mounts **Then** axes render for whatever default domain FEAT-006 defines, with no error.

**Lifecycle**
- **Given** a chart with all three plugins **When** they are removed from the `plugins` prop **Then** every axis, grid and title element they created is removed from the shadow root.

## 7. User experience

- The end user sees conventional axes: tick marks and labels in the padding area left of and below the plot, light dashed grid lines behind the data, and optional bold axis titles.
- Labels never overlap. On categorical axes, labels thin out when zoomed out and fill in when zoomed in.
- When panning or zooming, the axes move with the data on every frame. There is no lag frame.
- Tick labels are plain text, so screen readers that traverse the chart's content read them in DOM order.
- Long labels may be clipped by the chart's padding: padding is a core option (FEAT-004), and these plugins don't resize it (§20).

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-ticks/`, `plugins/chart-grid/`, `plugins/chart-label/`. Each is a self-contained module whose `index.ts` is its entry point. They use `core/plugin-api` and D3 modules only, and import neither each other, `charts/` nor `renderers/` (Architecture §7).
- **Ticks:**
  - d3-axis drawing into the plugin's D3-selectable SVG group;
  - time-aware formatting;
  - index-scale labels and thinning;
  - redraw gating on viewport, resize, theme and option changes.
- **Reading index-scale labels.** FEAT-006 owns the mechanism: an index scale carries a label lookup for integer positions, supplied by the chart-type plugin (FEAT-006, index-scale acceptance criterion and §20 Q5). chartTicks reads labels through it and adds the integer-only tick placement and the overlap thinning. Any further addition to `core/plugin-api` follows AD-004 and is never an import between plugins.
- **Grid:** placement per §20, zero line, styling from the theme via attributes/CSSOM, drawn beneath the data.
- **Label:** titles as SVG text with the theme font; reposition on resize only.
- Each plugin has a cheap `update(options)` and full cleanup on dispose.
- Public exports `chartTicks`, `chartGrid`, `chartLabel` and their option types, each with TSDoc.
- Docs site pages **Plugins → chartTicks**, **chartGrid** and **chartLabel**, each with a live example using `lineChart`. The chartTicks page also shows a time-scale example and an index-scale example; the index-scale example may use a minimal custom chart-type plugin or `barChart` once FEAT-019 exists.
- No automated tests are required for `plugins/` (AD-011 team default). If the index-label mechanism adds to `core/plugin-api`, that core change needs unit or type tests (AD-011 covers `core/`).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`chartTicks(options?)`** — `plugins/chart-ticks`. Configurable:
  - show the x axis (default on) and the y axis (default on);
  - tick-count hint per axis (default: the scale's default);
  - formatter per axis (default: number formatting for linear, multi-scale time formatting for time, category labels for index).
- **`chartGrid(options?)`** — `plugins/chart-grid`. Configurable:
  - horizontal lines (default on) and vertical lines (default on);
  - line-count hints per direction (defaults: see §20);
  - colour (theme grid colour), width (1), opacity (0.5), dash (`2,2`);
  - zero line: off by default; when on, colour comes from the theme axis colour, width 1, opacity 1, solid.

  The legacy option names `showVertical`, `showHorizontal`, `horizontalTicks`, `verticalTicks` and `zeroLine` are hints only.
- **`chartLabel(options?)`** — `plugins/chart-label`. Configurable:
  - x title and y title (default none);
  - font size (12 px);
  - x and y offsets (legacy −25 and 15).
- **Index-scale labels.** Read through FEAT-006's index-scale label lookup. Chart types that supply labels: FEAT-019 (bar) and FEAT-027 (heatmap).
- All three implement `update(options)`. They expose no runtime `api` and emit no events.

## 12. Security requirements

- Category labels (e.g. heatmap tokens, which may be end-user or model-controlled), formatter output and titles are rendered as text only, through D3 `.text()` / `textContent`. They are never parsed as HTML (Architecture §11).
- Styling uses attribute setters and CSSOM properties, never string-built `style` attributes. This replaces the legacy `axis-labels-plugin` approach.

## 13. Performance requirements

- Axes and grid redraw only on viewport change, resize or theme/option change (Architecture §12), so hover and streaming frames that don't move the viewport cost them nothing.
- Label thinning must keep the number of DOM text nodes bounded by what fits on screen, not by the number of categories. The 4,096-token heatmap case (Architecture §19 assumption) must not create 4,096 label nodes.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: throws, naming the plugin and the coordinate system. Production: skipped, reported via `onError` (FEAT-006) |
| Formatter throws | Reported through the `error` event, naming the plugin; that axis keeps its previous labels; the chart keeps running |
| Index scale but no labels supplied by the chart-type plugin | Ticks show the integer positions as numbers |

## 15. Edge cases

- A zero-width or zero-height plot area (host not yet sized): nothing is drawn until it has size.
- A very narrow chart where even two labels would overlap: at least the first visible label is shown.
- A y domain that crosses zero while streaming in `follow` mode: the zero line appears and disappears with it.
- A degenerate domain (min = max, e.g. a single data point): the axis shows a single tick, without error.
- Changing the x scale type at runtime (FEAT-006 option): the formatting switches on the next redraw.

## 16. Dependencies

- **FEAT-006** — hard. All three read the viewport's scales and its scale types, and are rejected on polar charts by its coordinate check.
- **FEAT-008** — hard. Colours and fonts come from the theme.
- **FEAT-009** — hard. The docs live examples mount through `ChartGL`.
- **FEAT-010** — hard, for the docs examples and visual verification, which need a chart with data.
- **Existing** `time-chart/chart/src/plugins/d3Axis.ts`, `grid-plugin.ts` and `axis-labels-plugin.ts`: the extraction sources.
- **FEAT-006 index-scale label lookup**: the mechanism this feature reads category labels through. FEAT-019 (bar) and FEAT-027 (heatmap) supply the labels. FEAT-033 positions its labels below these tick labels.

## 17. Out of scope

- Radial axes, rings and spokes for polar charts (drawn by FEAT-029 itself; pie has none).
- Top or right axes, secondary y axes and log axes (AD-006).
- Automatic padding that grows to fit long labels.
- Rotated tick labels.
- Hiding ticks by default for t-SNE. FEAT-023 decides how its docs present axes; this plugin has no chart-specific defaults.

## 18. Test scenarios

- A linear-domain line chart with all three plugins; pan and zoom, and confirm the labels update and the grid stays aligned.
- Time scale over one week, then zoomed to minutes; check the formatting changes.
- An index axis with 12 categories, then 4,096: check thinning, no overlap, and a bounded node count (DevTools element count).
- A formatter returning markup: rendered literally.
- Zero line toggled, and a y domain moved across zero.
- Hover-only interaction with a mutation observer attached: no mutations.
- Resize the host: everything repositions.
- Theme variables changed, then `refreshTheme()`: colours update.
- Install `chartTicks` on a pie chart in development and in production builds.
- Remove the plugins: no elements left behind.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied.
- [ ] TSDoc on `chartTicks`, `chartGrid`, `chartLabel`, their options and the index-label mechanism.
- [ ] Docs pages for all three, with live examples, including the time-scale and index-scale tick examples.
- [ ] Lint passes: boundaries (no cross-plugin imports) and raw-HTML sinks. Typecheck passes.
- [ ] Everything created is removed on dispose.
- [ ] Examples run under the team CSP on the docs preview.
- [ ] No automated tests for `plugins/` (AD-011 team default). Unit or type tests are required for any `core/plugin-api` addition made for index labels.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Grid placement: legacy `grid-plugin.ts` spaces lines evenly across the domain (n + 1 divisions), independent of ticks, and Architecture §7 marks it *Keep*. This spec's working assumption (a planning decision, 2026-12-15) is to place lines at tick values so they align with `chartTicks`. Which one? If aligned, should `chartGrid`'s default line counts match `chartTicks`' default tick counts (legacy grid defaults: 5 horizontal, 10 vertical)? | No — implement the aligned assumption unless told otherwise | User |
| ~~How chartTicks obtains index-scale category labels~~ Resolved during the set-level review: through FEAT-006's index-scale label lookup. | No | Resolved |
| t-SNE wants axis ticks hidden by default (Architecture §8; FEAT-023 FR 9), but ticks exist only when `chartTicks` is installed. Should a chart-type plugin be able to tell `chartTicks` to hide labels by default (a plugin-API hint, AD-004), or is this documentation only? Same question as FEAT-023 §20, answered once for both. | No | User / Architect if the API grows |
| Should axes reserve or grow padding to fit long tick labels, or always clip to the configured padding (legacy)? | No — legacy (clip) until decided | User |
| Where should the x title be centred: on the full chart width (legacy) or on the plot area? | No — legacy (full width) until decided | User |
