---
id: FEAT-031
title: Crosshair
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-031 — Crosshair

## 1. Summary

`chartCrosshair` draws dashed horizontal and vertical guide lines that follow the pointer across the
plot area. It also places a small marker on each data point the chart is currently "hovering", so
the end user can see exactly which point the tooltip refers to. It merges two time-chart plugins,
`crosshair` and `nearestPoint`, into one. The markers come from the generic `hover` hits rather than
a line-only nearest-point model, so they work with every Cartesian chart type.

## 2. User story

> As an **end user**, I want guide lines under my pointer and markers on the nearest data points, so
> that I can read values precisely against the axes.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins/crosshair.ts` and
  `time-chart/chart/src/plugins/nearestPoint.ts` → `chart-gl/src/plugins/chart-crosshair/`.
  The map rates this **Keep**, with the hover markers folded into the crosshair.
- **Legacy behaviour kept:**
  - Two dashed lines (legacy stroke dash `2 1`, width 1, `currentColor`) are hidden until the pointer enters the plot area and hidden again when it leaves.
  - The vertical line spans the plot height and the horizontal line spans the plot width; both sit exactly under the pointer.
  - The legacy `nearestPoint` drew a circle (radius 3 px) for each visible, non-empty series at the point nearest the pointer in x. The circle has the overlay background as fill and the series colour as stroke.
  - Markers whose pixel position fell outside the canvas were hidden.
  - Markers were recomputed on pointer move and on every model update, so they tracked streaming data while the pointer stood still.
- **What changes:**
  - **Markers come from `hover` hits.** The legacy code searched `{x, y}` arrays directly through the core's `NearestPointModel`. Now markers are driven by the `hover` event's hits from the hover pipeline (FEAT-005), which chart-type plugins answer through `hitTest`. Scatter, bar and heatmap charts get markers without crosshair-specific code.
  - **Theme colours.** Colours come from the theme (FEAT-008) instead of `currentColor` and the hard-coded `var(--background-overlay, white)`.
  - **No direct access to the core.** The plugin uses only `core/plugin-api` (AD-004).
- **Governing sections:** Architecture §7, §9 (plugin contract, `hitTest`, events), §11 and §21.

## 5. Functional requirements

1. `chartCrosshair(options?)` returns a plugin definition. Its kind is interaction and it supports only Cartesian coordinates. Installing it on a polar chart follows the rule in FEAT-006: it throws in development, and in production it is skipped and reported through `onError`.
2. While the pointer is over the plot area, a vertical line and a horizontal line pass through the pointer position, each spanning the full plot area. Neither line extends into the padding/axis area.
3. When the pointer leaves the plot area, both lines and all markers are hidden.
4. For each hit in the current `hover` event, the plugin draws one marker at the hit's screen position, outlined in that hit's series colour. When there are no hits, no markers are shown.
5. A hit whose screen position lies outside the plot area gets no marker.
6. When data or the viewport changes while the pointer stays still, the markers follow the current hits. This relies on the hover pipeline re-evaluating hits on such frames (§16).
7. Markers can be turned off with an option, leaving only the guide lines. Markers are on by default. Assumption: this matches time-chart, where `crosshair` and `nearestPoint` were both default plugins.
8. The lines and markers never intercept pointer events. Zoom, pan, tooltip and other interaction plugins behave the same with or without the crosshair.
9. The line colour, marker fill and marker outline weight come from the theme (FEAT-008), and options can override them.
10. On dispose, the plugin removes every element it created and releases every subscription.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with `chartCrosshair()` installed **When** the pointer moves inside the plot area **Then** a dashed vertical line and a dashed horizontal line cross exactly at the pointer.
- **Given** a line chart with two visible series **When** the pointer hovers inside the plot **Then** one marker sits on each series' nearest point, outlined in that series' colour.
- **Given** a t-SNE plot (FEAT-023) with the crosshair installed **When** the pointer is over a point **Then** a marker sits on that point. This shows the markers come from hits, not from line-specific logic.
- **Given** a line chart in follow mode receiving streamed data **When** the pointer is held still inside the plot **Then** the markers move to the points now nearest the pointer without the pointer moving.

**Options**
- **Given** the crosshair is installed with markers turned off **When** the pointer hovers **Then** the guide lines show and no markers are drawn.

**Empty and loading states**
- **Given** a chart with no series data **When** the pointer moves inside the plot **Then** the guide lines show and no markers are drawn.
- **Given** a series hidden via the legend **When** the pointer hovers **Then** no marker is drawn for that series.

**Errors**
- **Given** a pie chart (polar) **When** `chartCrosshair()` is included in `plugins` in a development build **Then** installation throws a `ChartGLError` naming the unsupported coordinate system.

**Cleanup**
- **Given** a chart with the crosshair installed **When** the plugin is removed from the `plugins` prop **Then** no crosshair lines or markers remain in the chart's shadow root, and pointer movement no longer affects anything the plugin drew.

## 7. User experience

- The lines appear the moment the pointer enters the plot area, sit exactly under it, and disappear when it leaves. They never cover the axes.
- Markers are small circles: legacy radius 3 px, filled with the overlay background and outlined in the series colour.
- Nothing about the crosshair is focusable. It is a pointer aid, and the accessibility baseline requires no keyboard equivalent (§17).

## 8. Frontend scope

All work is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-crosshair/`: the `chartCrosshair` factory and its plugin instance. Use only `core/plugin-api`: the SVG group, the `hover` subscription, the plot-area geometry and series styles.
- Export `chartCrosshair` and its options type from `chart-gl/src/index.ts`.
- Make the theme hooks explicit in TSDoc: which theme values are used, and which options override them.
- Dispose: remove the DOM nodes. Subscriptions are released through the context's AbortSignal (FEAT-005).
- Docs page **Plugins/chartCrosshair**: purpose, a minimal live example (a line chart with the crosshair and tooltip), a link to the generated options table, and the runtime API if any.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **Export:** `chartCrosshair(options?)`, from module `plugins/chart-crosshair`.
- **Options** (all optional, defaults documented in TSDoc):
  - Show markers. Default: on.
  - Line colour override. Default: theme.
  - Marker size and outline overrides. Default: legacy radius 3 px; colours from the theme and the series.
- **Runtime API:** none required.
- **Events:** consumes `hover` (FEAT-005) and emits nothing.

## 12. Security requirements

- The crosshair renders no consumer strings.
- Series colours are applied as CSSOM/SVG presentation values, never as string-built `style` attributes (Architecture §11).

## 13. Performance requirements

- Hover work stays within the frame budget at 10M points (Architecture §12 hit-testing). The crosshair itself does constant work per hit and never scans series data.
- It does no React work (AD-003).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: install throws `ChartGLError`. Production: the plugin is skipped and reported via `onError` (FEAT-006) |
| A hit references a series removed in the same frame | No marker is drawn for it, and nothing throws |

## 15. Edge cases

- The pointer is exactly on the plot boundary: the lines either stay within the plot or hide. They are never drawn over the axes.
- Many series means many simultaneous markers, one per hit, with no cap. The tooltip's row limit is FEAT-013's concern.
- After a resize, the lines still span the new plot area.

## 16. Dependencies

- **FEAT-005: required.** Markers are driven by the `hover` event and its hits.
  - Requirement 6 also needs the hover pipeline to re-evaluate hits when data or the viewport changes while the pointer is stationary. Legacy did this through `model.updated`.
  - If FEAT-005 recomputes hits only on pointer movement, this requirement can't be met, and the gap must be closed in FEAT-005.
- **FEAT-010: required.** The line chart is the first `hitTest` implementer, and the docs example uses it.
- **FEAT-008: required.** Default colours come from the theme. FEAT-010 already needs it.
- **FEAT-006: required.** Rejecting polar charts relies on its `supportedCoordinates` check.

## 17. Out of scope

- **Snapping the guide lines to the hovered point:** not requested. The lines follow the pointer, as in time-chart.
- **Tooltip content:** FEAT-013.
- **Polar charts.**
- **Keyboard navigation of data points:** excluded by the v1 accessibility baseline.

## 18. Test scenarios

- Hover over a line chart with one series, then two, then a series hidden via the legend: the marker count matches the visible series.
- Hover over a t-SNE plot: a marker appears on the hovered point.
- Hold the pointer still while data streams in follow mode: the markers update.
- Move the pointer out of the plot area: everything hides.
- Turn the markers option off at runtime through the props: the markers disappear and the lines remain. The plugin updates without a reinstall when it implements `update`.
- Remove the plugin: the shadow root no longer contains its elements.
- Install it on a pie chart: the dev build throws, and the production build reports through `onError`.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied
- [ ] TSDoc on `chartCrosshair`, its options (with defaults) and any runtime API
- [ ] Docs page **Plugins/chartCrosshair** with a live example, shown as source, linked to the generated options table
- [ ] Lint (§7 boundaries, raw-HTML sinks) and typecheck pass
- [ ] Everything created is released on dispose
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests are required: `plugins/` follows the team default (AD-011, Architecture §14). Verified manually through the docs example.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Does FEAT-005's hover pipeline re-run `hitTest` on frames where data or the viewport changed under a stationary pointer (requirement 6)? | No, but requirement 6 can't be verified until FEAT-005 confirms it | FEAT-005 implementer or Product Planner |
