---
id: FEAT-019
title: Bar chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-019 — Bar chart

## 1. Summary

Adds the `barChart` chart-type plugin and the reusable GPU rectangle renderer
(`gl-rect`). Bars are laid out on a categorical `x` axis in integer index space,
with category labels on the ticks. Several series are grouped side by side.
`gl-rect` is the building block for the stacked bar chart (FEAT-020) and the
histogram (FEAT-021), and is exported for custom chart types.

## 2. User story

> As an **application developer**, I want to render up to a million bars with
> `barChart()` and see category names on the axis, so that end users can compare
> values across many categories while panning and zooming smoothly.

## 3. Context

- **Governing architecture:** §8 (`barChart` → gl-rect, Cartesian, "categorical x on
  an index scale"; `index` scale type: categories are rendered in integer index space
  on a linear scale, and labels are mapped from the index for ticks and tooltips),
  AD-006 (categorical axes use index space; GPU renderers accept only affine
  transforms), §12 (rect renderer uses instancing so draw calls don't grow with data;
  ordered marks draw only the visible index range; hit-testing for bars is O(log n) or
  index arithmetic), §4 (1M bars at 60 fps).
- **Architecture §21 step 5:** "gl-rect + stack/bin → bar, stacked bar, histogram".
  This feature owns `gl-rect`.
- **Builds on:** FEAT-002 (column stores), FEAT-004 (series registry, render loop),
  FEAT-005 (contracts, hover pipeline), FEAT-006 (`index` scale type), FEAT-007 (GPU
  layer, context-loss rebuild), FEAT-008 (palette), FEAT-009 (`ChartGL`). Category
  labels reach the axis through the mechanism FEAT-011 defines for index-scale ticks
  (thinned so labels never overlap).
- **New code:** there's no rect renderer in `time-chart/`.
- **Modules:** `chart-gl/src/renderers/gl-rect/`, `chart-gl/src/charts/bar-chart/`.

## 5. Functional requirements

1. `barChart(options?)` is a Cartesian chart-type plugin. It puts the chart's `x`
   axis in `index` scale mode (FEAT-006): category *i* occupies the band centred on
   integer *i*.
2. The chart takes an ordered list of category labels. Each series supplies one value
   per category, aligned by category index (§20 covers how labels extend when data is
   streamed).
3. Each bar extends from `y = 0` to the series' value at that category. Negative
   values extend below zero.
4. With one series, each category has one bar. With several visible series, the bars
   of a category are grouped side by side within the category band, in series order.
   *Assumption:* grouped layout, following Recharts' `<BarChart>` (§20).
5. The bar width is derived from the category band and a configurable padding: between
   categories, and between bars of a group. Defaults are documented in TSDoc.
6. The `x` axis ticks show category labels instead of index numbers. The chart supplies
   them through FEAT-006's index-scale label lookup; `chartTicks` (FEAT-011) reads them
   and thins them so they never overlap.
7. Only bars whose category falls in the visible index range are drawn (§12). Pan and
   zoom along the category axis work with `chartZoom`/`chartPan` (FEAT-012).
8. Bar colour is the series colour, with the palette as the default by series order
   (FEAT-008). Colour, name and visibility changes update GPU state only and never
   re-upload bar data (§10).
9. Hiding a series removes its bars. *Assumption:* the remaining series re-group to
   fill the category band, because the grouping offset is a uniform or instance
   attribute derived from the visible-series count. This changes layout state only and
   never re-uploads values.
10. Appending values through the handle adds bars for new categories at the end, with
    only the new range uploaded. Trimming either end removes bars incrementally (§4
    Streaming, §10).
11. `hitTest(pointer)` maps the pointer `x` to a category by index arithmetic. It
    returns, for each visible series, that series' bar at the category (series id,
    category index, category label, value, screen position), with the distance
    indicating whether the pointer is inside that bar. When the pointer is outside
    every category band, no hits are returned.
12. `legendItems()` returns one item per series, with a visibility toggle.
13. The chart rebuilds its GPU resources from CPU stores after a context restore, and
    releases all GPU resources and listeners on removal or dispose.
14. `gl-rect` is exported as a building block: it draws axis-aligned rectangles defined
    in data space by start/end `x` and start/end `y` columns of a column store, with a
    per-instance or per-series colour. It supports incremental upload and
    visible-range drawing.
15. Validation: a value column whose length differs from the category count is rejected
    with `ChartGLError('INVALID_DATA')`, naming the series.

## 6. Acceptance criteria

**Happy path**
- **Given** 12 category labels and one series of 12 values **When** the chart renders
  with `chartTicks` **Then** 12 bars appear, each centred over its label.
- **Given** two series over the same categories **When** the chart renders **Then**
  each category shows two adjacent bars in series order and palette colours.
- **Given** a series with negative values **When** it renders **Then** those bars extend
  downward from the zero line.
- **Given** 100,000 categories **When** the end user zooms into 20 categories **Then**
  only those bars are visible, each labelled, and labels never overlap at any zoom
  level.
- **Given** a bar chart streaming new categories through the handle **When** values are
  appended **Then** the new bars appear at the end, and previously uploaded bars aren't
  re-uploaded.

**Visual-only changes**
- **Given** a bar chart with 1M bars **When** a series' colour is changed **Then** the
  bars recolour on the next frame with no bar data uploaded (WebGL inspector capture
  shows no data upload).

**Hover and legend**
- **Given** `chartTooltip` installed **When** the end user hovers over a category
  **Then** the tooltip shows the category label and each visible series' value there.
- **Given** the pointer is in the padding between two category bands **When** hover is
  evaluated **Then** no hits are returned and the tooltip hides.
- **Given** `chartLegend` with two series **When** the end user hides one **Then** its
  bars disappear and the remaining series re-groups to fill the band.

**Empty and loading states**
- **Given** `barChart()` with categories but no series **When** it renders **Then** the
  category axis shows labels, no bars, and no error.
- **Given** no categories and no series **When** it renders **Then** an empty plot
  renders without error.

**Errors**
- **Given** 10 categories and a series with 9 values **When** the series is set
  **Then** `ChartGLError('INVALID_DATA')` names the series.

**GPU lifecycle**
- **Given** a rendered bar chart **When** the context is lost and restored **Then** the
  same bars reappear without host-app action.
- **Given** a mounted bar chart **When** it is disposed **Then** all `gl-rect` buffers
  and programs are deleted and no listener remains.

## 7. User experience

End users see vertical bars per category with readable, non-overlapping category labels.
With many categories they zoom and pan along the category axis. Hovering over a category
shows that category's values in the tooltip. The chart has no controls of its own;
accessibility follows FEAT-009 and FEAT-014.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/renderers/gl-rect/`: an instanced WebGL2 rectangle renderer over a
  column store (start/end `x`, start/end `y`), with incremental upload, visible-range
  drawing, colours and visibility via uniforms, context-loss registration (FEAT-007),
  and release on dispose. Affine scales only (AD-006).
- `chart-gl/src/charts/bar-chart/`: the `barChart` factory, the category-to-index layout
  with grouping and padding, category labels supplied to the index-scale tick mechanism
  (FEAT-011), and `hitTest`/`legendItems`.
- Public exports: `barChart` and the `gl-rect` renderer building block, with TSDoc.
- Performance page (FEAT-016): add a 1M-bar scenario (§13).
- Docs page **Charts / Bar chart**: a live example (generated categories), a grouped
  multi-series example, a large-category zoom example, an options-table link and the
  runtime API.
- Tests: none automated for `renderers/`/`charts/` (AD-011); manual via the docs.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`barChart(options?)`** — Cartesian chart-type plugin. Configurable:
  - category labels (ordered list);
  - padding between categories and between bars in a group (defaults documented);
  - plugin name.
- **Series data:** a `columns` store with one value per category. Whether the category
  index column is implicit or supplied is the implementer's call; it must be ascending
  and documented.
- **Contracts:** `hitTest` (hit includes the category index and label), `legendItems`.
- **`gl-rect` renderer** — exported building block (rectangles from start/end `x`/`y`
  columns). Reused by FEAT-020 and FEAT-021.

## 11. Data requirements

`columns` store per series (FEAT-002): category index (ascending integers) and `y`
Float32. Category labels are an ordered string list. The geometry `gl-rect` draws is
derived from index, group slot and padding, and isn't stored per bar by the caller.

## 12. Security requirements

- Category labels and series names are consumer-supplied. They reach the DOM only
  through ticks, tooltip and legend, which render text (FEAT-011, FEAT-013, FEAT-014).
  This plugin inserts no markup.
- Sizes are checked before GPU allocation (`DATA_TOO_LARGE`, FEAT-007). Loops, not
  spread, over per-bar data.
- Error messages name series ids, never values or labels (§15).

## 13. Performance requirements

- §4: **up to 1M bars per chart at 60 fps** (≤ 16.7 ms frame) on an integrated-GPU
  laptop (Iris Xe / M1 class) in current Chrome. This feature adds a 1M-bar scenario to
  the performance page (FEAT-016) and owns the criterion:
  - **Given** the 1M-bar scenario on reference hardware **When** the tester pans and
    zooms **Then** the frame-time readout stays at or below 16.7 ms.
- Draw calls don't grow with bar count (instancing, §12).
- Hover by index arithmetic: O(1) per series.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Value count ≠ category count | `ChartGLError('INVALID_DATA')` naming the series |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')`; the chart stays defined |
| WebGL2 unavailable | Per FEAT-007/FEAT-009: error reported, `ChartGL` fallback shown |
| Combined with another chart type that doesn't use an index `x` scale | Behaviour is an open question (§20) |

## 15. Edge cases

- A single category: one band filling the plot width (with padding).
- All values zero: no visible bars, hover still reports zeros.
- Very long category labels: thinned/truncated per FEAT-011, never overlapping.
- Duplicate category labels: allowed. Categories are identified by index, not label.

## 16. Dependencies

- **FEAT-010 to FEAT-014 (first slice)** — hard. Per Architecture §21 step 5, renderer
  families follow the slice; the docs and hover/legend criteria use `chartTicks`,
  `chartTooltip` and `chartLegend`.
- **FEAT-011** — hard (within the slice): index-scale category labels and thinning.
- **FEAT-006** — hard: the `index` scale type.
- **FEAT-016** — hard: the performance page that the 1M-bar scenario is added to.
- Reused by **FEAT-020** (stacked bar) and **FEAT-021** (histogram).

## 17. Out of scope

- Horizontal bars (§20).
- Stacking: FEAT-020. Binning: FEAT-021.
- Bars on a continuous numeric or time `x` axis (not in §8; the histogram covers
  numeric bins).
- Rounded corners, patterns or per-bar labels drawn on the bars.
- Log `y` scales (AD-006).

## 18. Test scenarios

- 12 categories × 1 and × 3 series: layout and grouping.
- Negative and zero values.
- 1M bars: frame time on the performance page.
- Zoom from all categories down to a few: label thinning and the visible-range draw.
- Hide and show series: re-grouping with no data upload.
- Stream new categories: an incremental upload.
- Context loss/restore; repeated mount/unmount for leaks.
- Mismatched value count: a typed error.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `barChart`, its options and `gl-rect`
- [ ] Docs page **Charts / Bar chart** with live examples
- [ ] 1M-bar scenario added to the performance page and §13 criterion checked
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP
      on the docs preview
- [ ] No automated tests required for `renderers/`/`charts/` (AD-011); verified manually
      through the docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Confirm the assumption that several series are grouped side by side (not overlapped) within a category. | No — the assumption stands until answered | User |
| Are horizontal bars (categories on the `y` axis) needed in v1? | No — out of v1 unless answered yes | User |
| When bars are streamed (values appended for new categories), how are the new categories' labels supplied: appended to the label list through the handle, or from a label callback by index? | No — append through the handle is enough to start; final API decided before the docs page | User / implementer, documented |
| What happens when `barChart` is combined with another Cartesian chart type that expects a continuous `x` (for example `lineChart` overlaying a trend)? Is mixing allowed on an index scale? | No | User; Architect if a scale-negotiation rule is needed |
| Confirm the re-group-on-hide assumption (FR 9) versus keeping empty slots for hidden series. | No | User |
