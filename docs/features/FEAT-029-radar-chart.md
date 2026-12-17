---
id: FEAT-029
title: Radar chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-029 — Radar chart

## 1. Summary

`radarChart` compares several series across a shared set of dimensions. Each dimension is a spoke, and each series is a filled polygon joining its values on the spokes. It is drawn in SVG on the polar coordinate system, with its own spokes, rings and dimension labels, since Cartesian ticks and grid don't apply. It also ships the reusable **svg-radial** renderer.

## 2. User story

> As an **application developer**, I want to plot several runs or candidates across the same metrics as overlapping polygons, so that **end users** can compare their profiles at a glance, hover a vertex for its exact value, and hide series from the legend.

## 3. Context

- Architecture §8 (chart types table): `radarChart` uses **svg-radial**, polar coordinates.
- AD-007: low-cardinality SVG. No WebGL context is ever created.
- AD-009 and Architecture §9 (Coordinates), owned by **FEAT-006**: a polar chart accepts exactly one chart-type plugin, and plugins that exclude polar are rejected (development throws, production skips and reports through `onError`). §19 assumption: no zoom or pan on polar charts.
- **FEAT-011**'s `chartTicks` and `chartGrid` are Cartesian-only, so this chart draws its own radial structure: spokes, concentric rings and dimension labels (planning decision, 2026-12-15).
- Data: the `records` store (FEAT-002), `{ label, value(s) }` items (§8).
- Hover and legend contracts: **FEAT-005**. Tooltip: **FEAT-013**. Legend: **FEAT-014**. Palette and theme colours: **FEAT-008**.
- Legacy code: none.

## 5. Functional requirements

1. The package exports a chart-type plugin factory `radarChart(options?)` with polar supported coordinates, and the **svg-radial** renderer as a building block for custom chart types.
2. Each series supplies a `records` store whose items are `{ label, value }`, one per dimension. The dimension set and order are taken from the first series. *Assumption:* series are matched by dimension label, and a series missing a dimension is handled per §20.
3. The chart draws one **spoke** per dimension, evenly spaced around the circle starting at the top, and labels each spoke's outer end with the dimension label.
4. The chart draws **concentric rings** at radial scale ticks, as a radial grid. Spokes, rings and labels use theme colours (FEAT-008).
5. **Radial scale.** *Assumption:* by default, one radial scale is shared by all dimensions, running from 0 to the maximum value across visible series. Per-dimension scales are an open question (§20). The scale is a d3 scale (SVG renderers may use any d3 scale, AD-006).
6. Each visible series is drawn as a closed **polygon** through its values on the spokes. It is filled with the series colour at a fill opacity from theme and options, and stroked with the series colour. Series colours default to the categorical palette by series order.
7. The radar is centred in the plot area and fits the smaller plot dimension, leaving room for the dimension labels. It re-fits on resize.
8. **Hover.** `hitTest` returns the nearest vertex by geometry (Architecture §12), within the hover radius. The hit carries the series id, dimension index, dimension label and value. With `chartTooltip`, the tooltip shows the series name, dimension and value.
9. **Legend.** `legendItems` returns one item per series. Toggling hides or shows that polygon. With the shared default scale, the scale maximum recomputes over visible series.
10. Replacing a series' records re-renders on the next frame.
11. No canvas or WebGL context is ever created by this chart.
12. Cartesian-only plugins (`chartZoom`, `chartPan`, `chartTicks`, `chartGrid`, `chartCrosshair` and the like) are rejected per FEAT-006, and so is a second chart-type plugin.
13. Disposing the plugin removes every SVG node and listener it created.
14. Dimension labels and series names reach the DOM as text only. Colours are set through CSSOM (Architecture §11).

## 6. Acceptance criteria

**Happy path**
- **Given** `radarChart()` with two series over five dimensions **When** it renders **Then** five labelled spokes appear evenly spaced from the top, with concentric rings, and two filled, outlined polygons in palette colours.
- **Given** a series whose value on dimension "Speed" equals the scale maximum **When** it renders **Then** that series' vertex on the Speed spoke lies on the outermost ring.
- **Given** `chartTooltip` **When** the end user hovers near series B's vertex on "Cost" **Then** the tooltip shows series B, "Cost" and the value.
- **Given** `chartLegend` **When** the end user toggles series A off **Then** polygon A disappears, and the rings rescale to the maximum of the remaining series.
- **Given** a rendered radar **When** the container is resized **Then** the radar stays circular, centred, with labels inside the chart bounds.

**No GPU**
- **Given** a page whose only chart is a `ChartGL` with `radarChart()`, `chartTooltip()` and `chartLegend()` **When** it renders and is interacted with **Then** no `<canvas>` element exists in its shadow root, and no WebGL context is created.

**Validation and coordinates**
- **Given** `plugins={[radarChart(), chartPan()]}` in a development build **When** the chart mounts **Then** installing `chartPan` throws a descriptive `ChartGLError` (FEAT-006).
- **Given** the same configuration in production **When** it mounts **Then** the radar renders, `chartPan` is skipped, and `onError` receives the error.
- **Given** `plugins={[radarChart(), pieChart()]}` **When** the chart mounts **Then** it is rejected under the polar one-chart-type rule (FEAT-006).

**Empty and loading states**
- **Given** no series, or every series hidden **When** it renders **Then** no polygons are drawn and no error is reported. Spokes and labels are drawn when the dimensions are known, and nothing when they are not.

**Lifecycle**
- **Given** a rendered radar **When** the plugin is removed **Then** spokes, rings, labels, polygons and listeners are all removed.

## 7. User experience

- The end user sees overlapping translucent polygons on a spoked, ringed grid, with dimension names at the spoke ends.
- Hover shows a value for the nearest vertex. The legend (keyboard-operable, FEAT-014) toggles series.
- No zoom or pan (§19).
- No keyboard navigation between vertices in v1 (accessibility baseline).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/renderers/svg-radial/`: a reusable SVG renderer for spokes, rings, radial labels and radial polygons (D3 modules, the plugin's SVG group from FEAT-005).
- `chart-gl/src/charts/radar-chart/`: the polar chart-type plugin. It handles dimension resolution from records, the radial scale, fit-to-plot on resize, theming, `hitTest` by geometry, `legendItems`, and dispose.
- TSDoc on the factory, the renderer and every option.
- Docs page **Charts → Radar chart**: a live example comparing a few model runs across metrics, a legend-toggling example, a note on polar limitations, and a link to the options table.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Exports:** `radarChart(options?)` (chart-type plugin, supported coordinates: polar) and the svg-radial renderer building block.

**Configurable behaviour** (every option optional; defaults documented in TSDoc; final identifiers are the implementer's call):

| Capability | Default |
|---|---|
| Radial scale | Shared across dimensions, 0 to the max over visible series (*assumption*) |
| Fixed radial maximum | None (auto) |
| Ring count / tick count | Documented default |
| Polygon fill opacity | From theme / documented default |
| Hover radius | Documented default |

**Contracts implemented:** `hitTest` (geometry) and `legendItems` (one per series).

## 11. Data requirements

- One `records` store per series (FEAT-002), with items `{ label: dimension, value }`.
- Series visibility is chart state. It never mutates the caller's records.

## 12. Security requirements

- Dimension labels, series names and formatter output are text only. Colours are set through CSSOM (Architecture §11).
- No GPU allocation.

## 13. Performance requirements

- Low-cardinality SVG (AD-007). Hover uses geometry over few items (§12). No §4 throughput target applies.
- No WebGL context consumed.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Cartesian-only plugin installed alongside | Development throws a descriptive `ChartGLError`. Production skips it and reports through `onError` (FEAT-006) |
| A second chart-type plugin | Rejected under the polar one-chart-type rule (FEAT-006) |
| Series dimensions don't match the first series | Undecided (§20). Must not throw an uncaught exception or draw NaN geometry |
| Negative or non-finite values | Undecided (§20) |

## 15. Edge cases

- **Fewer than three dimensions:** the polygon degenerates to a line or a point. Behaviour is undecided (§20), and it must not produce NaN geometry.
- **All values zero:** polygons collapse to the centre, and the scale keeps a valid non-zero extent (or a documented fixed maximum).
- **Many dimensions** (dozens): labels may crowd. Shown as text, and overlap handling is not required in v1.
- **Long dimension labels:** kept inside the chart bounds by the fit-to-plot sizing.

## 16. Dependencies

- **FEAT-006** — hard. Polar coordinates and plugin-compatibility enforcement.
- **FEAT-013** — hard. The hover criteria are verified through `chartTooltip`.
- **FEAT-014** — hard. The legend toggling criteria.
- **FEAT-009** — hard. The docs example and criteria run through `ChartGL`.
- **FEAT-008** — hard. Palette and theme colours for the polygons and radial grid.
- **FEAT-002** — hard. `records` store.

## 17. Out of scope

- Zoom and pan on polar charts (§19).
- Cartesian ticks and grid (FEAT-011). This chart draws its own radial grid.
- Animated transitions.
- Keyboard navigation between vertices (accessibility baseline).

## 18. Test scenarios

- Spoke count, order and labels for a known dimension set.
- Vertex placement against the radial scale; fixed versus auto maximum.
- Hover on vertices of overlapping polygons, and far from every vertex.
- Legend toggling and the rescale of the shared maximum.
- Resize to several aspect ratios; long labels.
- Confirm no canvas or WebGL context.
- A Cartesian plugin with the radar in development and in production.
- Mismatched dimensions; empty; all hidden.
- Plugin removal cleanup.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] TSDoc on `radarChart`, the svg-radial renderer and every option
- [ ] Docs page Charts → Radar chart with live examples and a link to the options table
- [ ] Everything created is released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `renderers/` and `charts/` follow the team default (no automated tests unless asked; AD-011). Manual verification through the docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Shared radial scale (assumed default) or per-dimension scales (each spoke with its own range, for example normalised metrics)? Is per-dimension an option? | No | User |
| How are a missing dimension in a series, or non-finite and negative values, handled: gap, zero, or rejected with `INVALID_DATA`? | No | User |
| Should ring values (radial tick labels) be shown, and on which spoke? | No | User |
| What happens with fewer than three dimensions: render degenerate shapes, or reject? | No | User |
| Should the rings be circles or polygons following the spokes? | No | User |
