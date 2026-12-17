---
id: FEAT-017
title: Area chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-017 — Area chart

## 1. Summary

Adds the `areaChart` chart-type plugin and the reusable GPU area renderer
(`gl-area`) behind it. An area chart fills the region between a series' `y`
values and a baseline (`y0`, default 0) over ordered `x`, at the same data scale
and with the same streaming behaviour as the line chart. The `gl-area` renderer
is also the building block for the stacked area chart (FEAT-018) and the accuracy
curve's variance band (FEAT-022), and is exported for custom chart types.

## 2. User story

> As an **application developer**, I want to render one or more filled area
> series over millions of ordered points with `areaChart()`, so that I can show
> magnitudes over time with the same smooth pan, zoom and streaming I get from
> `lineChart()`.

## 3. Context

- **Governing architecture:** §8 (chart types by building block: `areaChart` →
  gl-area, Cartesian, "fill between `y` and `y0` (default 0)"), §9 (plugin
  contract, `hitTest`, `legendItems`), §10 (column stores, incremental sync,
  context restore), §12 (GPU path: visible index range by binary search; ordered
  hit-testing O(log n)), AD-006 (affine scales only on GPU renderers), AD-007
  (WebGL2 for high-cardinality marks).
- **Architecture §21 step 5:** "gl-area + stack → area, stacked area, accuracy
  curve (also needs gl-line)". This feature owns `gl-area`; FEAT-018 and FEAT-022
  reuse it.
- **Builds on:** column stores and `domainSearch` (FEAT-002); series registry and
  render loop (FEAT-004); plugin host, `hitTest`/`legendItems` contracts and hover
  pipeline (FEAT-005); viewport and scales (FEAT-006); lazy GL layer, GPU resource
  tracking and context-loss rebuild (FEAT-007); palette and theme colours
  (FEAT-008); `ChartGL` and the handle (FEAT-009). The line chart (FEAT-010) is the
  reference for how an ordered GPU chart streams, draws the visible range and
  answers `hitTest`; this feature follows the same patterns for filled marks.
- **New code:** there is no area renderer in `time-chart/`. This is new code
  written against `core/plugin-api` (AD-004).
- **Modules:** `chart-gl/src/renderers/gl-area/`, `chart-gl/src/charts/area-chart/`.

## 5. Functional requirements

1. `areaChart(options?)` is a chart-type plugin with Cartesian
   `supportedCoordinates`. It draws, as a filled area, every visible series
   assigned to it under FEAT-005's series-assignment rule (FR-26a–c).
2. Each series is a `columns` store with ascending `x`, a `y` column, and an
   optional `y0` column. Without `y0`, the baseline is `y = 0` for every point.
3. The fill covers the region between `y` and the baseline, from the first to the
   last point, with straight edges between consecutive points (the same
   interpolation as the line chart's default line type).
4. The fill colour is the series colour. When the series has no colour, the theme's
   categorical palette (FEAT-008) supplies one by series order. Fill opacity has a
   documented default that comes from a theme custom property (FEAT-008) and can be
   overridden by a plugin option.
5. Only the points in the visible `x` range, plus one neighbour on each side so the
   edges reach the plot boundary, are drawn. The range is found by binary search on
   `x` (§12).
6. Appending, prepending or trimming a series' data through the handle uploads only
   the changed ranges to the GPU on the next frame. It never re-uploads the whole
   series (§4 Streaming, §10).
7. Changing a series' colour, name or visibility, or the fill-opacity option,
   changes uniforms or other GPU state only. It never re-uploads series data (§10
   caching table).
8. A hidden series (`visible: false`) is not drawn and returns no hits.
9. `hitTest(pointer)` returns, for each visible series, the data point nearest the
   pointer in `x` (binary search, O(log n)). Each hit identifies the series id, the
   point index, the `x`, `y` and `y0` values, and the point's screen position, per
   the FEAT-005 hit shape.
10. `legendItems()` returns one item per series: id, name, colour and visibility,
    with a toggle that sets that series' visibility.
11. When the WebGL context is restored after a loss, the chart rebuilds its GPU
    resources from the CPU stores and redraws the same picture (FEAT-007, §10).
12. When the plugin is removed, or the chart is disposed, every GPU resource and
    listener the plugin and its renderer created is released.
13. The `gl-area` renderer is exported from the package root as a building block for
    custom chart types (§9 Surface). It draws filled regions between two `y`
    columns over a shared `x` from a column store, honouring the visible index
    range and incremental sync.
14. Validation follows §9: a series without ascending `x`, or whose `y`/`y0` columns
    differ in length from `x`, is rejected with `ChartGLError('INVALID_DATA')`
    (FEAT-002). In development the message identifies the series id but no data
    values (§15).

## 6. Acceptance criteria

**Happy path**
- **Given** a chart with `areaChart()` and one series of 1,000 ascending points
  without `y0` **When** it renders **Then** the region between the series values and
  `y = 0` is filled in the series colour.
- **Given** a series with a `y0` column **When** it renders **Then** the fill spans
  from each point's `y0` to its `y`, not to zero.
- **Given** three series with no colours **When** the chart renders **Then** each
  area takes the next colour of the theme's categorical palette, in series order.
- **Given** an area series and `chartZoom`/`chartPan` installed **When** the end user
  zooms into a sub-range **Then** the fill is drawn edge to edge across the plot area
  with no gap at either boundary.
- **Given** an area series receiving appended points through the handle each frame in
  `follow` viewport mode **When** the chart streams **Then** new points appear at the
  right edge and the chart does not re-render through React.

**Visual-only changes**
- **Given** an area chart with 1M points **When** the series colour or visibility is
  changed through the `series` prop or the handle **Then** the change appears on the
  next frame and no series data is re-uploaded (a WebGL inspector capture of that
  frame, such as Spector.js, shows no buffer or texture data upload for the series).

**Hover and legend**
- **Given** `chartTooltip` installed **When** the end user hovers over the plot
  **Then** the tooltip lists, for each visible series, the value of the point nearest
  the pointer's `x`.
- **Given** `chartLegend` installed with two area series **When** the end user toggles
  one series off **Then** its fill disappears, the other remains, and the toggled
  series no longer appears in hover results.

**Empty and loading states**
- **Given** `areaChart()` installed and no series **When** the chart mounts **Then**
  it renders an empty plot with no error, and adding a series later through the handle
  draws it.
- **Given** a series with zero points **When** the chart renders **Then** nothing is
  drawn for it, hover returns no hit for it, and no error is reported.
- **Given** a series with exactly one point **When** the chart renders **Then** no
  error is reported (a single point encloses no area).

**Errors**
- **Given** a series whose `x` is not ascending **When** it is set **Then**
  `ChartGLError('INVALID_DATA')` is reported, naming the series id.
- **Given** a `y0` column of a different length from `x` **When** it is set **Then**
  `ChartGLError('INVALID_DATA')` is reported.

**GPU lifecycle**
- **Given** a rendered area chart **When** the WebGL context is lost and then restored
  (via `WEBGL_lose_context`) **Then** after `contextrestored` the chart shows the same
  areas as before the loss, without any action from the host app.
- **Given** a mounted area chart **When** `ChartGL` unmounts **Then** every buffer,
  texture and program the area renderer created is deleted, and no listener remains on
  the host element.

## 7. User experience

The end user sees filled areas under (or between) series values, with the same pan,
zoom, hover and legend behaviour as the line chart when those plugins are installed.
Overlapping areas of several series are distinguishable because the fill is partially
transparent by default. The area chart itself has no interactive controls; accessibility
follows the baseline of the chart's name and description (FEAT-009) and the legend
(FEAT-014).

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/renderers/gl-area/`: WebGL2 filled-region renderer over a column store
  (`x` with `y` and baseline columns). It uploads incrementally from store head/tail
  deltas, draws the visible index range, keeps its colour, visibility and opacity in
  uniforms, registers its GPU resources for context-loss rebuild (FEAT-007), applies
  `x` relative to the store origin (FEAT-002), and releases everything on dispose. It
  accepts only affine (linear/time) scales (AD-006).
- `chart-gl/src/charts/area-chart/`: the `areaChart` factory, which renders each series
  with `gl-area` and implements `hitTest` and `legendItems`.
- Public exports in `chart-gl/src/index.ts`: `areaChart` and the `gl-area` renderer
  building block, with TSDoc on every option and its default.
- Theme: a fill-opacity custom property alongside the FEAT-008 set (FEAT-008 owns the
  set's documentation; this feature adds its variable to it).
- Docs page **Charts / Area chart** in `chart-gl-doc/`: purpose, a minimal live
  example (generated random walks, `areaChart` + `chartTicks` + `chartTooltip` +
  `chartLegend`), a `y0` band example, a link to the generated options table, and the
  runtime API.
- Tests: none automated (team default for `renderers/` and `charts/`, AD-011);
  verification is manual through the docs example.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`areaChart(options?)`** — chart-type plugin; Cartesian. Configurable:
  - fill opacity (default from the theme custom property);
  - plugin name (default follows the factory name; distinct names allow two instances,
    AD-003).
- **Series data:** a `columns` store with `x` (ascending), `y`, and optional `y0`.
- **Contracts implemented:** `hitTest`, `legendItems` (shapes owned by FEAT-005).
- **`gl-area` renderer** — exported building block. Its input is a column store plus the
  names of the upper and lower columns (lower defaults to a constant 0), a colour and an
  opacity. FEAT-018 and FEAT-022 build on it. The exact export identifier follows §9
  naming and is the implementer's call.
- **Events emitted:** none of its own. Hover goes through the core pipeline (FEAT-005).

## 11. Data requirements

Series use the `columns` store (FEAT-002): `x` Float64 ascending, `y` Float32,
optional `y0` Float32 of equal length. Typed arrays are adopted by reference. Plain
`{x, y}[]` is accepted through the FEAT-002 adapter.

## 12. Security requirements

- Series names reach the DOM only through the legend and tooltip, which render text
  (FEAT-013, FEAT-014). This plugin inserts no strings into the DOM.
- Colours are parsed and applied as GPU uniforms, never interpolated into markup or style
  strings (§11).
- Buffer sizes are checked against the GPU capability query before allocation. Data
  beyond what can be allocated fails with `ChartGLError('DATA_TOO_LARGE')` or a handled
  context loss, never a frozen tab (§11, FEAT-007).
- Error messages identify the series id only, never data values (§15).

## 13. Performance requirements

- Architecture §4: line, area and scatter reach up to **10M points per chart** with
  pan/zoom at **60 fps** (≤ 16.7 ms frame) on an integrated-GPU laptop (Iris Xe / M1
  class) in current Chrome. The performance page (FEAT-016) verifies the line case.
  This feature adds a 10M-point area scenario to that page and owns the criterion:
  - **Given** the performance page's 10M-point area scenario on reference hardware
    **When** the tester pans and zooms **Then** the frame-time readout stays at or
    below 16.7 ms.
- Streaming: appending *k* points costs O(*k*) CPU work and upload (§4).
- Hover: O(log n) per series (§12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Non-ascending `x` | `ChartGLError('INVALID_DATA')` naming the series; the series isn't drawn |
| Column length mismatch | `ChartGLError('INVALID_DATA')` naming the series |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')` reported; the chart stays in a defined state, other series keep drawing |
| WebGL2 unavailable | The GPU request fails per FEAT-007 (`WEBGL2_UNAVAILABLE`); `ChartGL` renders its fallback (FEAT-009) |
| Context lost | Drawing pauses; on restore the areas are rebuilt from CPU stores |
| Installed on a polar chart | Rejected per FEAT-006 (`COORDINATE_CONFLICT` or the supported-coordinates check) |

## 15. Edge cases

- Areas crossing their baseline (`y` < `y0` for some points) fill the region between
  the two lines on both sides of the crossing.
- Non-finite `y` values: behaviour is an open question (§20), consistent with the line
  chart's gap handling (FEAT-010).
- Trimming the head while in `follow` mode (sliding window): the leftmost edge stays
  correct and no stale fill remains after the trim.
- Epoch-millisecond `x` values: the precision guarantees of FEAT-002 and FEAT-010 apply,
  because the renderer uses origin-relative `x`.

## 16. Dependencies

- **FEAT-010 to FEAT-014 (first vertical slice)** — hard. Architecture §21 step 5 builds
  renderer families after the slice has proven the plugin API, and this feature's docs
  example and hover/legend criteria use `chartTicks`, `chartTooltip` and `chartLegend`.
- **FEAT-007** — hard; GPU access, resource registration and context-loss rebuild.
- **FEAT-008** — hard; palette defaults and the fill-opacity custom property.
- **FEAT-016** — hard for the throughput criterion only (§13). The area scenario is added
  to that page.
- Reused by **FEAT-018** (stacked area) and **FEAT-022** (accuracy curve).

## 17. Out of scope

- Stacking: FEAT-018.
- An outline stroke drawn on top of the fill (would combine `gl-line`): open question
  (§20).
- Log/pow `y` scales on the GPU (AD-006).
- Curved interpolation (monotone, basis, and so on): not in §8.
- Area charts in polar coordinates.

## 18. Test scenarios

- Single series, no `y0`: fill reaches zero. With `y0`: fill reaches `y0`.
- Multiple series with palette defaults; explicit colours override the palette.
- Zoom deep into a 10M-point series: the edges reach the plot boundary and there is no
  visual tearing.
- Stream 10k points per frame in `follow` mode for a minute: the frame time stays stable
  and no full re-upload happens.
- Toggle visibility and colour: there is no data re-upload and hover excludes hidden
  series.
- Force a context loss and restore: the identical picture returns.
- Unmount and remount repeatedly: GPU memory does not grow (devtools memory/WebGL
  inspector).
- Invalid data (descending `x`, length mismatch): a typed error and no crash.
- An empty chart, then a series added via the handle: it draws.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `areaChart`, its options (with defaults) and the `gl-area` export
- [ ] Docs page **Charts / Area chart** with a live example (shown source = running
      code), a `y0` example, an options-table link and the runtime API
- [ ] Area scenario added to the performance page and §13 criterion checked
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Everything created is released on dispose
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests required (team default for `renderers/`/`charts/`, AD-011);
      verified manually through the docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Should `areaChart` optionally draw an outline stroke along `y` (which would reuse `gl-line`), as Recharts' `<Area>` does? | No — v1 ships fill only unless answered | User |
| How are non-finite `y` values rendered — a gap in the fill, or treated as the baseline? Should match the line chart's answer (FEAT-010). | No | User, aligned with FEAT-010 |
