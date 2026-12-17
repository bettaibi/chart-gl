---
id: FEAT-010
title: Line chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-010 — Line chart

## 1. Summary

Extracts time-chart's GPU line renderer into a reusable `gl-line` renderer and builds the `lineChart` chart-type plugin on it. A developer can draw one or more series of up to millions of ordered points as lines, steps or points, stream new points into them, and hover them. This is the first chart type and the core of the first vertical slice (Architecture §21 step 4): it proves the plugin API, the React contract and the GPU data path before any other chart type builds on them.

## 2. User story

> As an **application developer**, I want to pass ordered x/y series to `<ChartGL plugins={[lineChart()]} />` and append points to them through the handle, so that **my end users see a smooth, interactive line chart even with millions of points and live data**.

## 3. Context

- **Extraction (Architecture §7).** `time-chart/chart/src/plugins/lineChart.ts` is refactored into `chart-gl/src/renderers/gl-line/` (the reusable mark) and `chart-gl/src/charts/line-chart/` (the chart-type plugin). Shaders, the RG32F texture-segment layout and the step/native line types are kept. What changes: data is read from the column store (FEAT-002) instead of `{x, y}` objects, x is uploaded relative to the store's origin rather than a manual `baseTime`, and the plugin reaches the core only through `core/plugin-api` (AD-004).
- **Legacy behaviour carried over** (`lineChart.ts`):
  - Points live in 256 × 2048 RG32F textures, 524,288 points per segment. Consecutive segments overlap by two points so lines stay continuous across segment boundaries.
  - Prepends, appends and removals from either end upload only the changed rows (`pushFront`, `pushBack`, `popFront`, `popBack`).
  - Only the visible index range is drawn, found by binary search on x. It is widened by half the line width so lines at the plot edge are not clipped short.
  - Line types: `Line` (thick line built from triangles), `Step` (with a step location), `NativeLine` (`gl.LINE_STRIP`) and `NativePoint` (`gl.POINTS`).
  - Defaults: line width 1 (legacy core option), step location 1 (legacy series default).
  - A series with fewer than two points draws nothing (see §20).
- **Legacy hover behaviour** (`core/nearestPoint.ts`). For each visible, non-empty series, the nearest point in x to the pointer is found by binary search. It is dropped if its pixel position falls outside the drawing area.
- **Governing architecture:**
  - §8: `lineChart` composes gl-line, Cartesian coordinates.
  - §10: precision, ownership of caller arrays.
  - §12: GPU path, hit-testing by binary search.
  - AD-002, AD-004, AD-007, AD-008.
- **Builds on:**
  - stores and `domainSearch` (FEAT-002);
  - series registry and render loop (FEAT-004);
  - plugin contract with `hitTest` / `legendItems` (FEAT-005);
  - viewport and scales (FEAT-006);
  - GPU layer, gl helpers and context-loss rebuild hook (FEAT-007);
  - default colours (FEAT-008);
  - `ChartGL` and the handle (FEAT-009).

## 5. Functional requirements

1. `lineChart(options?)` returns a chart-type plugin definition supporting the Cartesian coordinate system. It does no work until installed (Architecture §9).
2. When installed, the plugin draws each visible series it renders as a line on the GPU layer, using the series' colour. A series without a colour uses the default from the theme's categorical palette (FEAT-008).
3. Four line types are supported:
   - **line** — a continuous polyline of the configured width in CSS pixels;
   - **step** — horizontal-then-vertical segments, with the vertical transition at a configurable fraction of each interval (step location; default 1, i.e. at the next point);
   - **native line** — the GPU's native line primitive;
   - **native point** — one GPU point per data point, sized by the line width × pixel ratio.
4. Line width (default 1 CSS px) and line type (default **line**) are configurable for the whole chart. Each series can override them (see §20 for where the override lives).
5. The plugin reads data from `columns` stores with an `x` and a `y` column and declares its data as ordered, so x must be ascending. Validation of ascending x and equal column lengths is the store's (FEAT-002).
6. Only data inside the current x domain is drawn, plus one point on each side and a margin of half the line width, so lines crossing the plot edge reach it. Finding the visible range costs O(log n).
7. Appending, prepending or trimming points uploads only the affected range to the GPU. Replacing a series' data re-uploads that series only. No other series' GPU data is touched.
8. Changing a series' colour, visibility, line width, line type or step location never re-uploads data (Architecture §10). The change is visible on the next frame.
9. x values are drawn relative to the store's origin (FEAT-002), so absolute x values such as epoch milliseconds render without precision loss within the store's span (Architecture §10 Precision).
10. A series that spans more than one texture segment draws as one continuous line, with no gap or duplicate at segment boundaries.
11. The plugin implements `hitTest(pointer)`. For each visible, non-empty series it returns the point nearest to the pointer in x, found by binary search. Each hit carries:
    - series id and point index;
    - x and y data values;
    - screen position;
    - distance.

    A series whose nearest point lies outside the plot area returns no hit.
12. The plugin implements `legendItems()`. It returns one item per series it draws: id, name, colour, visibility, and a toggle that changes the series' visibility.
13. When the WebGL context is lost and restored, the chart is redrawn identically from the CPU stores with no action from the developer (FEAT-007).
14. On dispose (plugin removed or chart unmounted), every GPU resource the plugin and its renderer created is released.
15. The gl-line renderer is exported from the package root as a building block, so a custom chart-type plugin can draw lines from columns stores without reimplementing the GPU path (Architecture §9 Surface). FEAT-022 and FEAT-015's custom-chart-type guide use it.
16. When used with viewport `follow` mode (FEAT-006), appending points through the handle followed by `update()` extends the line and keeps the newest points in view, with no React render (Architecture §2 journey 2).

## 6. Acceptance criteria

**Happy path**
- **Given** a `ChartGL` with `lineChart()` and two series of 1,000 points each with explicit colours **When** the chart mounts **Then** two lines are drawn in those colours across the auto-ranged viewport.
- **Given** a series with no colour **When** the chart mounts **Then** its line uses the categorical-palette colour that FEAT-008's assignment rule gives it (by series order, FEAT-008 FR 6).
- **Given** a series configured as **step** with step location 0.5 **When** it renders **Then** each vertical transition sits halfway between consecutive x values.
- **Given** a series configured as **native point** **When** it renders **Then** one point is drawn per data point and no connecting line appears.
- **Given** line width 3 **When** the chart renders **Then** the line type **line** draws 3 CSS-pixel-wide lines at any device pixel ratio.
- **Given** a mounted chart **When** the developer appends 100 points through the handle and calls `update()` **Then** the line extends to include them on the next frame, and the host component does not re-render.
- **Given** a series of 2,000,000 points (more than three texture segments) **When** the viewport covers the whole series **Then** the line is continuous across every segment boundary.

**Visibility and style**
- **Given** a rendered series **When** its visibility is set to false **Then** its line disappears on the next frame, and its data is not re-uploaded (confirmable with `debugWebGL` call logging or a GPU inspector showing no texture upload).
- **Given** a hidden series **When** the pointer hovers the plot **Then** `hitTest` returns no hit for that series.
- **Given** a rendered series **When** its colour changes **Then** the line is redrawn in the new colour with no data re-upload.

**Hit-testing**
- **Given** three visible series sharing an x range **When** the pointer is over the plot **Then** `hitTest` returns one hit per series: the point whose x is nearest the pointer's x, with its index and data values.
- **Given** a series whose nearest point (in x) to the pointer is outside the plot area **When** `hitTest` runs **Then** no hit is returned for that series.

**Precision**
- **Given** a series whose x values are epoch milliseconds (about 1.7 × 10¹²), spanning one day at one-second spacing **When** the viewport is zoomed to a one-minute window **Then** the points are drawn at distinct, correctly ordered positions with no visible jitter while panning.

**Empty and edge states**
- **Given** a series with zero points **When** the chart renders **Then** nothing is drawn for it, no error is reported, and other series render normally.
- **Given** a chart with `lineChart()` and no series **When** it mounts **Then** the chart renders its other layers without error. A GL context is created only when the plugin first draws (FEAT-007 decides whether an empty plugin requests GPU access; either way no error is reported).

**Errors**
- **Given** a development build **When** a series with non-ascending x is passed to the chart **Then** a `ChartGLError` with code `INVALID_DATA` identifying the series (not its values) is reported (FEAT-002 validation).
- **Given** a browser without WebGL2 **When** a chart with `lineChart()` mounts **Then** `WEBGL2_UNAVAILABLE` is reported through `onError`, and the line chart draws nothing (FEAT-007/FEAT-009 own the fallback).
- **Given** a rendered chart **When** the WebGL context is lost (forced with `WEBGL_lose_context.loseContext()`) and then restored **Then** after restoration the lines are redrawn identically without the developer re-supplying data.

**Lifecycle**
- **Given** a chart with `lineChart()` **When** the plugin is removed from the `plugins` prop **Then** its lines disappear, and every texture, buffer and program it created is deleted.

## 7. User experience

The end user sees lines (or steps, or points) in the plot area. When chartZoom, chartPan and chartTooltip are installed, pan, zoom and hover stay smooth. With 10M points, the pan/zoom frame-time target is verified by FEAT-016. Lines are clipped to the plot area and reach its edges when they cross them. Hidden series vanish immediately; legend toggling is FEAT-014. There is no loading state: data is drawn on the first frame after it is supplied. While data is being streamed, the line grows on each frame the host calls `update()`.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/renderers/gl-line/`:
  - the extracted shaders and texture-segment management;
  - incremental sync from the column store's head/tail deltas;
  - visible-range draw and the four line types;
  - context-restore rebuild through FEAT-007's hook;
  - dispose releasing all GPU resources.

  It reads data through `data/` and draws through `core/plugin-api` and `gl/`, never through `core/` internals or `charts/` (Architecture §7).
- `chart-gl/src/charts/line-chart/`:
  - the `lineChart` factory and options;
  - which series it renders;
  - default colours from the theme;
  - `hitTest` (binary search) and `legendItems`;
  - a cheap `update(options)`, so option changes from React never reinstall the plugin (AD-003).
- Public exports from `chart-gl/src/index.ts`: `lineChart`, its option types and the gl-line renderer building block, each with TSDoc.
- Docs site page **Charts → Line chart**, with three live examples:
  - a minimal line chart;
  - line types (line / step / native line / native point);
  - streaming: appending through the handle in `follow` mode.

  It also links to the generated options table, and states that callers must not mutate adopted arrays.
- No automated tests are required for `renderers/` or `charts/` (AD-011 team default). Verification is manual, through the docs examples. Unit tests for the store, viewport and plugin host belong to their own features.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`lineChart(options?)`** — chart-type plugin factory, module `charts/line-chart`. Configurable, all optional:
  - line width — default 1 CSS px;
  - line type — default line;
  - step location — default 1;
  - which series it renders, following FEAT-005's series-assignment rule (FR-26a–c).

  Supports `update(options)`.
- **Per-series overrides** of line type, line width and step location (mechanism: §20).
- **gl-line renderer** — exported building block for custom chart types. Its API shape is the implementer's decision, documented in TSDoc and used in FEAT-015's custom-chart-type guide.
- **Contracts implemented:** `hitTest`, `legendItems` (FEAT-005 types).
- **Events:** none of its own. Data changes surface through the core's `datachange` (FEAT-004).

## 11. Data requirements

- `columns` store (FEAT-002) with `x` (Float64, ascending) and `y` (Float32) per series. Typed arrays are adopted by reference. `{x, y}[]` input goes through FEAT-002's adapter.
- GPU textures are caches of the store and are always rebuildable from it (Architecture §10).
- No other data is created.

## 12. Security requirements

- Series names reach the DOM only through other plugins (tooltip, legend) as text. This plugin inserts no strings into the DOM.
- GPU allocation is sized before allocating. A series that cannot be allocated reports `DATA_TOO_LARGE` or a handled context loss, never a frozen tab (Architecture §11).
- Per-point code paths use loops, not spread arguments.
- Error messages identify the series by id, never by data values (Architecture §15).

## 13. Performance requirements

- **Architecture §4:** up to 10M points per chart, with pan/zoom at 60 fps (≤ 16.7 ms frame) on an integrated-GPU laptop (Intel Iris Xe / Apple M1 class) in current Chrome. This criterion is verified on the performance page owned by FEAT-016.
- **Streaming:** appending *k* points costs O(*k*) CPU work and GPU upload, never a full re-upload, never a React render (Architecture §4).
- **Hover:** finding the nearest point is O(log n) per series (Architecture §12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Non-ascending x (development) | `INVALID_DATA` from store validation, naming the series id; the series is not drawn |
| Non-ascending x (production) | Per-point checks are skipped (Architecture §9); drawing may be wrong, but nothing throws or freezes |
| WebGL2 unavailable | `WEBGL2_UNAVAILABLE` via `onError`; the plugin draws nothing; other non-GPU plugins keep working |
| GPU allocation would exceed limits | `DATA_TOO_LARGE` reported, naming the series; the chart stays in a defined state |
| Context lost | Drawing pauses; on restore everything is rebuilt from stores (FEAT-007) |

## 15. Edge cases

- A series with a single point. The legacy renderer draws nothing below two points (§20).
- Appends that cross a texture-segment boundary, and trims that empty a whole leading segment. Both must keep the line continuous and free the emptied segment.
- Trimming a series down to fewer than two points, then appending again.
- A series whose x range lies entirely outside the viewport. It draws nothing, at O(log n) cost.
- Mixed line types across series in one chart.
- `NativeLine` with width > 1. Most platforms ignore native line widths (legacy comment in `lineChart.ts`), so the docs must say so.

## 16. Dependencies

- **FEAT-006** — hard. The plugin draws through the viewport's scales and `follow` mode.
- **FEAT-007** — hard. The plugin requests the GPU layer, uses the gl helpers, and rebuilds on context restore.
- **FEAT-008** — hard. Series without a colour take the theme's categorical palette.
- **FEAT-009** — hard. The docs live examples and the streaming criterion run through `ChartGL` and its handle.
- FEAT-002, FEAT-004 and FEAT-005 come in transitively, through the above: stores and `domainSearch`, the series registry, and the plugin contract.
- **Existing** `time-chart/chart/src/plugins/lineChart.ts` and `core/nearestPoint.ts`: the extraction source.

## 17. Out of scope

- Area fill under the line (FEAT-017).
- Accuracy-curve variance bands (FEAT-022).
- Tooltips, crosshair and legend UI (FEAT-013, FEAT-031, FEAT-014). This feature only implements the contracts they consume.
- Log/pow y scales on the GPU (AD-006).
- Level-of-detail decimation beyond 10M points (Architecture §12 ceiling).
- Re-origining on deep zoom (Architecture §12 ceiling).
- Drawing gaps for non-finite values, unless §20 decides otherwise.
- The throughput measurement itself (FEAT-016).

## 18. Test scenarios

- Minimal chart: one series, default options; check colour, width and auto-range.
- All four line types side by side, including step location 0, 0.5 and 1.
- Stream 10,000 points at a time into a series until it crosses two texture-segment boundaries. The line stays continuous; trim from the head until the first segment is freed.
- Toggle visibility, colour and line width rapidly. No re-upload (GPU inspector / `debugWebGL`), and the change shows on the next frame.
- Hover with three series. One hit per series, at the nearest x; a series whose nearest point is outside the plot area gives no hit.
- Epoch-millisecond x data zoomed to a one-minute window. No jitter.
- Force a context loss and restore. Identical redraw.
- Remove the plugin from the `plugins` prop. All GPU resources are released, and nothing remains on the GL layer.
- Docs example under the team CSP on the preview deployment. No CSP violations in the console.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied.
- [ ] TSDoc on `lineChart`, its options and the gl-line renderer export (feeds the generated API reference, AD-012).
- [ ] Docs page **Charts → Line chart** with minimal, line-type and streaming live examples, plus a link to the options table.
- [ ] Lint passes: import boundaries (§7) and raw-HTML sinks (§11). Typecheck passes.
- [ ] Every GPU resource is released on dispose, and everything is rebuilt on context restore.
- [ ] Examples run under the team CSP on the docs preview.
- [ ] No automated tests are required for `renderers/` and `charts/` (AD-011 team default). Manual verification through the docs examples is recorded in the PR.
- [ ] A changeset entry is added, once FEAT-036's Changesets setup exists.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Which series does `lineChart` draw when a chart also has other Cartesian chart types (e.g. `areaChart`)? Legacy drew every series. Now owned by FEAT-005 (series assignment, FR-26a–c), which records the shared rule and its open question. `lineChart` accepts every `columns` store with `x`/`y`. | No | FEAT-005 §20 |
| Where do per-series overrides of line type, width and step location live: extra fields on the series definition, or plugin options keyed by series id? Legacy kept them on the series. | No — implementer's call, documented | Implementer (flag it in `things-to-flag.md`) |
| Should a single-point series draw something, at least for **native point**? Legacy draws nothing below two points. | No | User |
| Non-finite y values (NaN/±Infinity): draw a gap, or reject as `INVALID_DATA`? | No — legacy behaviour is undefined; the docs must state the chosen behaviour | User |
| Should hover report the nearest actual point (this spec) or a value interpolated at the pointer's x (legacy tooltip)? Owned by FEAT-013's open question; this feature returns nearest points either way. | No | User, via FEAT-013 |
