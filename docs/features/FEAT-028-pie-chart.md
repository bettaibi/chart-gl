---
id: FEAT-028
title: Pie chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-028 — Pie chart

## 1. Summary

`pieChart` draws proportions of a whole as SVG arcs on the polar coordinate system, with an optional donut hole. It supports hover readouts and legend toggling. It is the first chart that never touches WebGL, which proves the hybrid-rendering decision (AD-007) and the polar coordinate model (AD-009). It also ships the reusable **svg-arc** renderer.

## 2. User story

> As an **application developer**, I want a pie or donut chart from the same `ChartGL` component and plugin model as my GPU charts, so that **end users** can compare shares of a total, hover a slice for its value and percentage, and hide slices from the legend.

## 3. Context

- Architecture §8 (chart types table): `pieChart` uses **svg-arc** with the pie layout from d3-shape, polar coordinates.
- AD-007: arcs are low-cardinality marks, so they are SVG. The GL canvas and context are created only when a plugin requests GPU access, so a pie chart never creates one.
- AD-009 and Architecture §9 (Coordinates): the coordinate system is derived from the chart-type plugins. A polar chart accepts exactly one chart-type plugin. Plugins whose `supportedCoordinates` exclude polar are rejected: they throw in development, and in production they are skipped with an `onError` report. All of this is owned by **FEAT-006**.
- §19 assumption: pie and radar have no zoom or pan.
- Data: the `records` store (FEAT-002), a small array of `{ label, value }` objects. It is the only store kind that holds per-item JS objects (§8).
- Hover and legend contracts: **FEAT-005**. Tooltip: **FEAT-013**. Legend: **FEAT-014**. Palette: **FEAT-008**.
- Legacy code: none.

## 5. Functional requirements

1. The package exports a chart-type plugin factory `pieChart(options?)`. It declares polar as its only supported coordinate system. The package also exports the **svg-arc** renderer as a building block for custom chart types (Architecture §9).
2. The chart draws one series whose `records` store holds `{ label, value }` items. Each item becomes one slice whose angle is proportional to its value's share of the total of visible items. *Assumption:* exactly one series per pie. A second series is a misconfiguration handled per Architecture §9 (nested or multi-ring pies are out of scope).
3. *Assumption:* slices follow the order of the records, starting at the top (12 o'clock) and going clockwise. d3-shape's default descending-value sort is not applied (§20).
4. **Donut.** An inner-radius option turns the pie into a donut. The default is a full pie.
5. The pie is centred in the plot area and its radius fits the smaller plot dimension. It re-fits on resize.
6. **Colour.** Slice colours come from the theme's categorical palette (FEAT-008) by record order. A per-record colour overrides the palette.
7. **Hover.** `hitTest` resolves the slice under the pointer by geometry (Architecture §12). The hit carries the series id, item index, label, value and percentage of the visible total. With `chartTooltip`, the tooltip shows the label, value and percentage. Pointers in the donut hole or outside the pie produce no hit.
8. **Legend.** `legendItems` returns one item per slice (label and colour). Toggling an item hides the slice, and the remaining slices re-lay out to fill the circle, with percentages recomputed over the visible total.
9. Replacing the records (through the `series` prop or the handle) re-lays out the slices on the next frame.
10. The chart never requests GPU access, so no canvas or WebGL context is ever created for a chart whose only chart-type plugin is `pieChart`.
11. Plugins whose supported coordinates exclude polar (`chartZoom`, `chartPan`, `chartTicks`, `chartGrid`, `chartCrosshair` and the other Cartesian plugins) are rejected per FEAT-006. Adding a second chart-type plugin is rejected per FEAT-006 (`COORDINATE_CONFLICT`, or the one-chart-type rule for polar charts).
12. Disposing the plugin removes every SVG node and listener it created.
13. Labels never reach the DOM as HTML. Colours are applied through CSSOM (Architecture §11).

## 6. Acceptance criteria

**Happy path**
- **Given** `pieChart()` with records A = 50, B = 30, C = 20 **When** it renders **Then** three slices appear covering 50%, 30% and 20% of the circle, in record order clockwise from the top, coloured from the categorical palette.
- **Given** the inner-radius option set **When** it renders **Then** the chart is a donut with a hole of that radius.
- **Given** a rendered pie **When** the container is resized to a wide, short shape **Then** the pie stays circular, centred, and fits the smaller dimension.
- **Given** `chartTooltip` **When** the end user hovers slice B **Then** the tooltip shows "B", 30 and 30%.
- **Given** `chartLegend` **When** the end user toggles slice A off **Then** slice A disappears, B and C fill the circle at 60% and 40%, and hovering B reports 60%.
- **Given** a rendered pie **When** the host replaces the records with A = 10, B = 90 **Then** the next frame shows two slices at 10% and 90%.

**No GPU**
- **Given** a page whose only chart is a `ChartGL` with `pieChart()`, `chartTooltip()` and `chartLegend()` **When** it renders and is interacted with **Then** no `<canvas>` element exists in its shadow root, and no WebGL context is created.

**Validation and coordinates**
- **Given** `plugins={[pieChart(), chartZoom()]}` in a development build **When** the chart mounts **Then** installing `chartZoom` throws a descriptive `ChartGLError` naming the coordinate mismatch (FEAT-006).
- **Given** the same configuration in a production build **When** the chart mounts **Then** the pie renders, `chartZoom` is skipped, and `onError` receives the error.
- **Given** `plugins={[pieChart(), lineChart()]}` **When** the chart mounts **Then** `ChartGLError('COORDINATE_CONFLICT')` is raised per FEAT-006.

**Empty and loading states**
- **Given** a records store with no items, or with every slice hidden **When** it renders **Then** no slices are drawn, no error is reported, and hover produces no hits.

**Lifecycle**
- **Given** a rendered pie **When** `pieChart` is removed from `plugins` **Then** every slice and listener it created is removed.

## 7. User experience

- The end user sees a pie or donut whose slices are labelled through the legend, and through slice labels if adopted (§20).
- Hovering a slice shows its label, value and percentage (with `chartTooltip`).
- Toggling slices in the legend (keyboard-operable per FEAT-014) re-lays out the pie.
- No zoom or pan (§19).
- No keyboard navigation between slices in v1 (accessibility baseline). The chart's accessible name and description come from `ChartGL` (FEAT-009).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/renderers/svg-arc/`: a reusable SVG arc renderer using d3-shape, drawing into the plugin's D3-selectable SVG group (FEAT-005).
- `chart-gl/src/charts/pie-chart/`: the polar chart-type plugin. It covers the records-to-slices layout, donut, fit-to-plot on resize, palette colouring, `hitTest` by geometry, `legendItems` with visibility re-layout, and dispose.
- If the pie layout is placed in `transforms/`, it needs AD-011 unit tests.
- TSDoc on the factory, the renderer and every option.
- Docs page **Charts → Pie chart**: a live pie and donut, a legend-toggling example, a note that Cartesian plugins don't apply, and a link to the options table.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Exports:** `pieChart(options?)` (chart-type plugin, supported coordinates: polar) and the svg-arc renderer building block.

**Configurable behaviour** (every option optional; defaults documented in TSDoc; final identifiers are the implementer's call):

| Capability | Default |
|---|---|
| Inner radius (donut) | 0 (full pie) |
| Slice order | Record order, clockwise from the top (*assumption*) |
| Per-record colour | Theme categorical palette by record order |

**Contracts implemented:** `hitTest` (geometry) and `legendItems` (one per slice, togglable).

## 11. Data requirements

- A `records` store (FEAT-002) with `{ label, value }` items for one series.
- Slice visibility is chart state. It never mutates the caller's records.

## 12. Security requirements

- Slice labels and series names are rendered with `textContent` / D3 `.text()`. Slice colours are set through CSSOM (Architecture §11).
- No GPU allocation happens, so there is no GPU resource-exhaustion path.

## 13. Performance requirements

- AD-007: pie charts are low-cardinality SVG. Hover uses geometry over few items (§12). No §4 throughput target applies.
- The chart consumes no WebGL context, so it does not count against the browser's per-page context limit (§12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Cartesian-only plugin installed alongside | Development: throws a descriptive `ChartGLError`. Production: skipped and reported through `onError` (FEAT-006) |
| A second chart-type plugin | `COORDINATE_CONFLICT` or the polar one-chart-type rule (FEAT-006) |
| Negative, zero or non-finite values | Undecided (§20). Must not produce NaN geometry or break other slices |
| More than one series | Misconfiguration per Architecture §9 (*assumption*, see FR-2) |

## 15. Edge cases

- **A single slice:** a full circle (or full ring for a donut).
- **Many tiny slices:** all drawn; hover still resolves each by geometry.
- **Total of zero** (all values zero, or all hidden): nothing drawn, no error.
- **More records than palette colours:** colour assignment follows FEAT-008's palette rule.
- **Very long labels:** shown in tooltip and legend as text. The pie itself is unaffected.

## 16. Dependencies

- **FEAT-006** — hard. Polar coordinates, plot-area geometry and the `supportedCoordinates` / `COORDINATE_CONFLICT` enforcement this chart relies on.
- **FEAT-013** — hard. The hover criteria are verified through `chartTooltip` showing label, value and percentage.
- **FEAT-014** — hard. The legend toggling criteria.
- **FEAT-009** — hard. The docs example and criteria run through `ChartGL`.
- **FEAT-008** — hard. Categorical palette.
- **FEAT-002** — hard. `records` store.

## 17. Out of scope

- Zoom, pan, ticks, grid and crosshair on polar charts (§19, AD-009).
- Nested or multi-ring pies, sunbursts.
- Animated transitions between data states.
- Exploded or pulled-out slices.
- Keyboard navigation between slices (accessibility baseline).

## 18. Test scenarios

- Proportions, order and colours for a known dataset; donut variant.
- Resize to different aspect ratios.
- Hover on each slice, in the donut hole and outside the pie.
- Legend toggling re-lays out slices and recomputes hover percentages.
- Data replacement through the prop and the handle.
- Confirm no canvas or WebGL context with DevTools or by inspecting the shadow root.
- Cartesian plugin with pie in development and in production builds; pie plus a line chart.
- Empty records; all hidden; zero total.
- Plugin removal cleans up the DOM.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] TSDoc on `pieChart`, the svg-arc renderer and every option
- [ ] Docs page Charts → Pie chart with live examples and a link to the options table
- [ ] Everything created is released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `renderers/` and `charts/` follow the team default (no automated tests unless asked; AD-011). Manual verification through the docs example. A layout placed in `transforms/` carries unit tests

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Should slice labels (and/or percentages) be drawn on or beside the slices, or only in legend and tooltip? | No | User |
| How are zero, negative and non-finite values handled: zero slices omitted or kept as zero-width; negatives rejected (`INVALID_DATA`) or treated as zero? | No. The implementer must at least avoid NaN geometry | User |
| Slice order: record order (assumed) or d3-shape's default descending sort? Start angle and direction configurable? | No | User |
| Should pad angle and corner radius be options? | No | User |
