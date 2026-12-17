---
id: FEAT-025
title: Design-space chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-025 — Design-space chart

## 1. Summary

`designSpaceChart` plots candidate designs as a GPU scatter of precomputed 2D coordinates. Each point can be coloured by a continuous metric (through a colormap) or by category, and sized by a second metric. Hovering a point identifies the design, and the chart takes part in box/lasso point selection. It lets engineers explore millions of candidates and see where good ones cluster, without the chart running any projection itself.

## 2. User story

> As an **application developer**, I want to pass candidate designs' coordinates and metrics to one chart-type plugin, so that **end users** can see how a metric varies across the design space, hover a candidate to identify it, and select a region of candidates for follow-up.

## 3. Context

- Architecture §8 (chart types table): `designSpaceChart` uses the **gl-point** renderer, Cartesian coordinates, "candidate designs; colour/size by metric; box/lasso selection". §19 records the confirmed clarification that the design-space chart is a 2D scatter of candidate designs.
- AD-013: coordinates are **precomputed** by the caller. The library runs no projection, clustering or optimisation.
- **Builds on FEAT-023**, which owns the gl-point renderer (instanced points), the uniform spatial-grid hit-test (built in O(n) at load, extended on append), the point-size option and category colouring through the theme palette LUT. This feature adds no new renderer. It adds metric-driven colour and size on top of that renderer.
- **Selection.** Architecture §8 put box/lasso selection inside this chart. The user decided on 2026-12-15 that selection applies to all point charts. It moved to **FEAT-024** (`chartSelect`, provisional), which is `draft` pending an Architect update of §8, §9 and §21. This feature only implements the region-query contract (`hitTestRegion`, provisional) for its own points, so `chartSelect` can select design-space candidates.
- Colormaps and their LUT textures come from **FEAT-008** (theming). Hover and tooltip content come from **FEAT-005** (hover pipeline) and **FEAT-013** (`chartTooltip`, including the caller's label callback by series id and point index, used for design IDs — Architecture §10, per-point metadata).
- Legacy code: none. time-chart has no scatter chart.

## 5. Functional requirements

1. The package exports a chart-type plugin factory `designSpaceChart(options?)` (Architecture §9 naming). It declares Cartesian as its only supported coordinate system.
2. Each series supplies a `columns` store (FEAT-002) with `x` and `y` coordinates. Order is not required (scatter, Architecture §8). Optional columns: `color` (a metric value per point), `size` (a metric value per point) and `category` (an integer category index per point).
3. **Colour by metric.** When the chart colours by metric, each point's colour is its `color` value mapped through a continuous colormap. The colormap is the theme's default (FEAT-008) unless a named colormap is configured.
4. The colour **metric domain** is `auto` by default: the minimum and maximum of the `color` column across visible series, extended when data is appended. A fixed `[min, max]` domain can be configured instead. *Assumption:* values outside a fixed domain take the colour at the nearer end of the colormap.
5. **Colour by category.** When the chart colours by category, points are coloured by their `category` index through the categorical palette, as FEAT-023 defines for `tsnePlot`. With neither metric nor category colouring, points use their series colour.
6. *Assumption:* the colour mode defaults to metric when a `color` column is present, otherwise category when a `category` column is present, otherwise series colour. The developer can set the mode explicitly. See §20.
7. **Size by metric.** When a `size` column is present, each point's diameter is its `size` value mapped linearly from a size domain (auto from data, or fixed) onto a configurable pixel-size range with documented defaults. Without a `size` column, points use FEAT-023's constant point size.
8. Changing the colormap, colour domain, colour mode, size range, size domain, a series' colour or a series' visibility redraws the chart **without re-uploading point data** (Architecture §10: visual-only changes go through uniforms and LUTs).
9. **Hover.** `hitTest` returns the nearest visible point within the hover radius, using FEAT-023's spatial grid. A hit carries the series id, point index, `x`, `y` and, when present, the point's `color`, `size` and `category` values, so a tooltip can show the metrics. Design IDs are not stored in the chart. A tooltip shows them through FEAT-013's label callback keyed by series id and point index.
10. **Selection.** The chart implements the region-query contract defined by FEAT-024 (`hitTestRegion`, provisional). For a box or lasso region in screen space, it returns the indices of the visible points inside it, per series, as `Uint32Array`s. Selected and unselected points are shown as FEAT-024 specifies. This requirement follows FEAT-024 as the Architect settles it (§16, §20).
11. **Legend.** `legendItems` returns one item per series in metric or series-colour mode, and one item per category in category mode (as FEAT-023). Toggling an item hides or shows those points without a data re-upload.
12. **Streaming.** Appending points to a series uploads only the new points (Architecture §4, Streaming) and extends the spatial grid. If the colour or size domain is `auto` and grows, existing points' colours and sizes update through the domain uniform, not a re-upload.
13. Replacing a series' store re-uploads that series only and rebuilds its spatial-grid index.
14. After a WebGL context loss and restore (FEAT-007), the chart redraws exactly as before, rebuilt from the CPU stores.
15. Disposing the plugin, or removing a series, releases every GPU resource, DOM node and listener the chart created for it.
16. Point data, series names, category labels and caller-supplied labels never reach the DOM as HTML (Architecture §11).

## 6. Acceptance criteria

**Happy path**
- **Given** a `ChartGL` with `designSpaceChart()` and one series of 10,000 points with `x`, `y` and `color` columns **When** it renders **Then** every point appears at its `(x, y)`, coloured along the theme's default colormap from the lowest to the highest `color` value.
- **Given** the same chart configured with a named colormap **When** it renders **Then** the points use that colormap.
- **Given** a fixed colour domain of `[0, 1]` and points with `color` values of −0.5 and 1.5 **When** it renders **Then** those points show the colormap's low-end and high-end colours.
- **Given** a series with a `size` column **When** it renders **Then** the point with the smallest `size` value is drawn at the low end of the configured pixel-size range, and the largest at the high end.
- **Given** a series with a `category` column and category colouring selected **When** it renders **Then** points are coloured by category from the categorical palette, and the legend lists one item per category.
- **Given** `chartTooltip` with a label callback that returns a design ID for `(seriesId, index)` **When** the end user hovers a point **Then** the tooltip shows that design ID and the point's metric values.
- **Given** `chartSelect` (FEAT-024) is installed **When** the end user draws a box around a cluster **Then** the `select` event reports exactly the indices of the visible points inside the box.
- **Given** a live chart in auto colour-domain mode **When** points with a new maximum `color` value are appended through the handle **Then** only the new points are uploaded, and the existing points' colours shift to the extended domain on the next frame.

**Visual-only changes**
- **Given** a rendered chart **When** the developer changes the colormap, the colour domain, the size range, a series' colour or a series' visibility **Then** the chart redraws with the change, and no point data is re-uploaded to the GPU (observable with `debugWebGL` or a WebGL call inspector).
- **Given** a legend item for a category **When** the end user toggles it off **Then** those points disappear, no data is re-uploaded, and hover no longer returns them.

**Empty and loading states**
- **Given** `designSpaceChart()` with no series, or a series with zero points **When** it renders **Then** nothing is drawn, no error is reported, and hovering the plot area produces no hits.

**Errors**
- **Given** a series whose `color` column length differs from its `x` length **When** it is set **Then** a `ChartGLError` with code `INVALID_DATA` is raised as FEAT-002 specifies, and other series keep rendering.
- **Given** a dataset larger than the GPU can hold **When** it is set **Then** the chart reports `ChartGLError('DATA_TOO_LARGE')` before allocating, and the tab does not freeze.
- **Given** a rendered chart **When** the WebGL context is lost and then restored **Then** the chart redraws identically, with the same colours, sizes, visibility and selection.

**Lifecycle**
- **Given** a rendered chart **When** the `designSpaceChart` plugin is removed from the `plugins` prop **Then** its points disappear, and every GPU buffer, texture and listener it created is released.

## 7. User experience

- The end user sees a scatter of candidate designs. Colour and size encode metrics the developer chose.
- Hovering shows a tooltip when `chartTooltip` is installed. It shows the design ID (from the developer's label callback) and the metric values.
- Zoom and pan come from `chartZoom` and `chartPan` (FEAT-012). Box and lasso selection come from `chartSelect` (FEAT-024). This chart provides neither gesture itself.
- No keyboard navigation of points in v1 (accessibility baseline). The chart's accessible name and description come from `ChartGL` (FEAT-009).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/charts/design-space-chart/`: the chart-type plugin. It composes the gl-point renderer from FEAT-023 and imports only `core/plugin-api`, `renderers/`, `data/` and D3 modules (Architecture §7).
- Metric-to-colour mapping through FEAT-008's colormap LUT, and metric-to-size mapping, both applied as uniforms or LUT inputs so that domain and style changes never re-upload data.
- If gl-point lacks per-point colour-value or size attributes, add them to `renderers/gl-point` as public capabilities usable by custom chart types, without changing `tsnePlot`'s behaviour.
- `hitTest`, `legendItems` and the FEAT-024 region-query implementation.
- Streaming append, replace, context-restore rebuild and dispose.
- TSDoc on the factory and every option, with defaults.
- Docs page **Charts → Design-space chart**: purpose, a minimal live example with client-generated candidates (for example Gaussian clusters with a synthetic metric), a colour-by-category variant, a selection example with `chartSelect`, and a link to the generated options table.
- Adds a **design-space scenario** (metric colour and size columns) to the performance page from FEAT-016.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Export:** `designSpaceChart(options?)`, a chart-type plugin definition. Its kind is chart-type and its supported coordinates are Cartesian.

**Configurable behaviour** (every option optional; defaults documented in TSDoc; final identifiers are the implementer's call):

| Capability | Default |
|---|---|
| Colour mode: metric / category / series colour | Metric if a `color` column exists, else category if a `category` column exists, else series colour (*assumption*, §20) |
| Colormap name (d3-scale-chromatic) | Theme colormap (FEAT-008) |
| Colour domain | `auto` (data min/max over visible series) |
| Size pixel range (min, max) | Documented default |
| Size domain | `auto` |
| Constant point size, when there is no `size` column | Inherited from FEAT-023 |
| Hover radius | Inherited from FEAT-023 |

**Contracts implemented:** `hitTest`, `legendItems` (FEAT-005), and `hitTestRegion` (FEAT-024, provisional).

**Events:** none new. Hover reaches consumers through the core `hover` event, and selection through `select` (FEAT-024).

## 11. Data requirements

- Store kind `columns` (FEAT-002, AD-002). `x` is Float64 and `y` Float32; optional `color`, `size` and `category` columns have equal length. Typed arrays are adopted by reference.
- Per-point metadata (design IDs, parameter values) stays with the caller and is looked up by index (Architecture §10).
- The spatial-grid index is owned by the chart-type plugin and rebuilt or extended on data change (Architecture §10).

## 12. Security requirements

- Series names, category labels and any caller-supplied label or formatter output reach the DOM as text only. Colours are set through CSSOM (Architecture §11).
- Buffer sizes are checked against GPU capabilities (FEAT-007) **before** allocation, and oversized input fails with `DATA_TOO_LARGE`, never a frozen tab.
- Per-point code paths (domain computation, grid build) use loops, never spread arguments.
- Error messages identify the series and plugin, never data values (Architecture §15).

## 13. Performance requirements

- §4: up to **10M points per chart** with pan and zoom at **60 fps** (≤ 16.7 ms per frame) on an Intel Iris Xe or Apple M1 class integrated-GPU laptop in current Chrome. Verified with this feature's scenario on the performance page.
- Hover stays within the frame budget at 10M points through the spatial grid (Architecture §12, hit-testing table).
- Appending *k* points costs O(*k*) CPU work and GPU upload (§4, Streaming).
- Colour and size domain changes never re-upload data (§10).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Column lengths differ | `ChartGLError('INVALID_DATA')` naming the series (FEAT-002). Other series unaffected |
| Data exceeds GPU limits | `ChartGLError('DATA_TOO_LARGE')` before allocation. The chart stays interactive |
| Unknown colormap name | Handled by FEAT-008's colormap rule (Architecture §9: throws in development, reported in production) |
| WebGL2 unavailable | `WEBGL2_UNAVAILABLE` and fallback per FEAT-007 / FEAT-009 |
| Context lost | Chart paused in `context-lost`. On restore it redraws from CPU stores |
| Installed on a polar chart | Rejected per FEAT-006 (`COORDINATE_CONFLICT`) |

## 15. Edge cases

- **All `color` values equal** (zero-width auto domain): points are drawn in one colour, with no error and no division artefacts.
- **Non-finite metric values** (`NaN`, `±Infinity`): handling is undecided (§20). Must not break other points' rendering.
- **Non-finite coordinates:** handled as FEAT-023 specifies for gl-point.
- **Many coincident points:** hover returns one deterministic hit (the same point each time for the same pointer position).
- **Category index beyond the palette size:** handled as FEAT-023 decides (§20 there).
- **Metric domain grows during streaming** while a fixed domain is configured: the fixed domain is kept. Only `auto` extends.

## 16. Dependencies

- **FEAT-023** — hard. Provides the gl-point renderer, the spatial-grid hit-test, point size and category colouring this chart builds on.
- **FEAT-024** — hard **for FR-10 and the selection acceptance criterion only**. It defines the region-query contract and `chartSelect`. FEAT-024 is `draft` until the Architect updates Architecture §8/§9/§21 for selection on all point charts. Every other requirement here can be implemented and verified without it. If the Architect changes the contract, FR-10 follows FEAT-024.
- **FEAT-008** — hard. Continuous colormaps and their LUT textures.
- **FEAT-013** — hard for the hover criteria. The tooltip and its label callback show design IDs and metrics.
- **FEAT-016** — hard. This feature adds its scenario to the performance page and owns the throughput criterion for it.
- **FEAT-002** — hard. Columns store with extra columns.

## 17. Out of scope

- Computing projections, embeddings, clustering or optimisation (AD-013). Coordinates arrive precomputed.
- The selection gesture, the selection plugin and the `select` event (FEAT-024).
- A continuous colour-scale legend (colour bar). `chartLegend` (FEAT-014) lists discrete items only (§20).
- Log or other non-linear position scales (AD-006).
- 3D design spaces (Architecture §3).
- Keyboard navigation of points (accessibility baseline).

## 18. Test scenarios

- Metric colouring with the default and a named colormap; auto versus fixed domain; clamping outside a fixed domain.
- Size by metric across the configured pixel range; constant size when there is no `size` column.
- Each colour mode, chosen by default and set explicitly; legend items per mode.
- Toggling series or category visibility: no re-upload, and hover excludes hidden points.
- Hover over dense regions at 10M points: tooltip responsiveness and correct design ID from the label callback.
- Streaming appends with an auto domain: only new points uploaded; colours of earlier points update.
- Box and lasso selection through `chartSelect` returns correct indices (once FEAT-024 is resolved).
- Context loss and restore via `WEBGL_lose_context`.
- Plugin removal and series removal release all GPU resources and DOM.
- Empty series; zero-width metric domain; mismatched column lengths.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied (selection criteria once FEAT-024 is resolved)
- [ ] TSDoc on `designSpaceChart` and every option, with defaults (feeds the generated API reference, AD-012)
- [ ] Docs page Charts → Design-space chart with a live example (single client-component file, shown as source) and a link to the options table
- [ ] Design-space scenario added to the performance page; §4 throughput checked and recorded
- [ ] Everything the plugin creates is released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `charts/` and `renderers/` follow the team default (no automated tests unless asked; AD-011, Architecture §14). Verification is manual through the docs example. Any change made in `data/` or `core/` carries unit tests

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Architect to update Architecture §8/§9/§21 for selection on all point charts (generic `chartSelect` plus `hitTestRegion`, both provisional). FR-10 depends on the outcome | Yes, for FR-10 only. The rest of the feature can proceed | Architect, via FEAT-024 |
| When both `color` and `category` columns are present, which colour mode is the default? The spec assumes metric | No | User |
| How are non-finite metric values shown: a "missing" colour, hidden, or rejected in development? | No | User |
| Is a continuous colour-scale legend (colour bar) needed in v1? `chartLegend` covers discrete items only; the attention heatmap needs the same thing (FEAT-027) | No | User. It would be a new decoration plugin |
