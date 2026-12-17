---
id: FEAT-024
title: Point selection (box and lasso)
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-024 — Point selection (box and lasso)

## 1. Summary

Lets end users select points on point charts by dragging a box or drawing a lasso.
The selection comes back to the host app as per-series index sets, and the chart
highlights the selected points while dimming the rest. It's delivered as a generic
interaction plugin, provisionally `chartSelect`, which works with any chart-type
plugin that answers a region query, provisionally `hitTestRegion`. This feature
implements that query for the t-SNE plot (FEAT-023); the design-space chart
(FEAT-025) and the PCA visualization (FEAT-026) implement it in their own features.

## Architectural resolution

*Resolved 2026-12-17 (user, acting as Architect): the proposal was accepted.* Architecture
§7, §8, §9, §10 and §21 now say so, and **AD-014** records the decision.

- **Names are final:** the plugin is `chartSelect` (`plugins/chart-select`); the contract
  is `hitTestRegion`.
- **Contract (§9):** chart-type plugins may implement `hitTestRegion(region)`, which returns
  per-series `Uint32Array`s of visible point indices inside a box or polygon in data
  coordinates, and `setSelection(selection | null)`, which shows a selection by dimming the
  other points. Both are optional. `chartSelect` can't reach a chart type's renderer
  (AD-004), so the chart type applies the highlight itself.
- **Highlight (§10):** a per-point R8 mask texture, 1 byte per point, laid out like the
  point segments. It's uploaded only when the selection changes and rebuilt from the
  CPU-side selection on context restore. This is the one documented exception to
  "uniforms and LUT updates only".
- `designSpaceChart` no longer owns selection; it implements the contract (§8).

The provisional wording that remains below holds with these names.

## 2. User story

> As an **end user** exploring an embedding or a design space, I want to drag a box or
> draw a lasso around a group of points, so that I can act on exactly those points in the
> host app, for example inspecting, exporting or labelling them.

> As an **application developer**, I want selections delivered as index sets through
> `onSelect`, so that I can look up my own per-point metadata without the library holding
> one object per point.

## 3. Context

- **Governing architecture:** §9 (events `select`; callback `onSelect`; plugins see the
  core only through `core/plugin-api`; cross-plugin cooperation only through core-defined
  contracts, AD-004), §10 ("Selections are returned as `Uint32Array` index sets"; per-point
  metadata looked up by index through caller callbacks), §12 (scatter hit-testing uses a
  uniform spatial grid), AD-005 (selection doesn't write the viewport), AD-009 (Cartesian
  only).
- **Builds on:** FEAT-023, which owns `gl-point` and the spatial grid; region queries
  should reuse that grid. FEAT-005 owns the plugin host and the existing contracts; the
  new contract is added to `core/plugin-api` by this feature. FEAT-004 owns the typed
  event map that includes `select`. FEAT-009 maps `select` to `onSelect`.
- **Gesture coexistence:** `chartPan` (FEAT-012) pans on mouse drag by default, and
  `chartRangeSelector` (FEAT-032) uses Shift + drag. With default options, the selection
  gesture must collide with neither: every built-in drag plugin follows this rule, using FEAT-005's gesture claiming (FR-27–30). The default gesture
  is an open question (§20).
- **Modules:** `chart-gl/src/plugins/chart-select/` (provisional), the contract types in
  `chart-gl/src/core/plugin-api`, and the region-query implementation in
  `chart-gl/src/charts/tsne-plot/` plus the shared spatial grid.

## 5. Functional requirements

1. `chartSelect(options?)` (provisional) is an interaction plugin with Cartesian
   `supportedCoordinates`.
2. The plugin offers two selection shapes: **box** (axis-aligned rectangle from drag
   start to drag end) and **lasso** (a free-form closed polygon following the pointer
   path). How the end user picks between them is an open question (§20). The active
   shape can also be set through the plugin's runtime API.
3. While the gesture is in progress, the box or lasso outline is drawn on the SVG overlay
   and follows the pointer.
4. When the gesture ends, the plugin asks every installed chart-type plugin that
   implements the region-query contract for the points inside the region (in data
   coordinates). The result is, per series, a `Uint32Array` of point indices that are
   inside the region, belong to a visible series, and belong to a visible category.
   *Assumption:* the result is computed once at gesture end, not continuously during the
   drag (§20).
5. The plugin emits the `select` event with the per-series index sets and the region
   (shape and data-space coordinates). `ChartGL`'s `onSelect` receives the same payload
   (FEAT-009).
6. While a selection is non-empty, selected points keep their normal appearance and
   unselected points are dimmed (dim strength has a documented default from a theme
   custom property, FEAT-008). This never re-uploads series data. See §20 on how
   per-point state reaches the GPU.
7. The selection is cleared, and a `select` event with empty sets is emitted, when the end
   user presses Escape while the chart has the pointer or focus, clicks on an empty area
   without dragging, or the host calls the clear method of the plugin's runtime API.
8. The plugin's runtime API (via `plugin(name)`, FEAT-005) lets the host read the current
   selection, set a selection programmatically from per-series index sets (which
   highlights them without emitting a user-gesture event, see §20), clear it, and switch
   box/lasso.
9. A gesture that is too small to be intentional (start and end nearly identical) is
   treated as a click and clears the selection instead of producing an empty region.
   *Assumption:* the threshold matches `chartRangeSelector`'s legacy 5 px rule.
10. With default options, installing `chartSelect` together with `chartPan` never lets one
    drag both pan and select.
11. Chart-type plugins that don't implement the region-query contract are ignored. If no
    installed chart-type plugin implements it, a development warning names the chart's
    chart-type plugins, and the gesture does nothing.
12. **Region query for t-SNE:** `tsnePlot` (FEAT-023) implements the contract with the
    spatial grid. It returns exactly the visible points inside a box or polygon, and only
    visits grid cells that intersect the region.
13. When a series' data is replaced, indices refer to the new data. The current selection
    for that series is cleared, and a `select` event reports the change. An append keeps
    the selection. A head trim drops the trimmed indices and shifts the rest down, and
    emits `select` if the selection changed (§20).
14. On removal or dispose, the plugin releases its overlay elements, listeners and any GPU
    state it allocated for highlighting.

## 6. Acceptance criteria

**Happy path**
- **Given** a t-SNE plot with 1M points and `chartSelect` in box mode **When** the end
  user drags a box around one cluster **Then** `onSelect` receives, for that series, a
  `Uint32Array` containing exactly the indices of points inside the box.
- **Given** lasso mode **When** the end user draws a closed loop around an irregular
  cluster **Then** the returned indices are exactly the points inside the polygon,
  excluding points inside its bounding box but outside the loop.
- **Given** a non-empty selection **When** the chart renders **Then** selected points look
  unchanged and all other points are dimmed.
- **Given** a selection **When** the host reads it through the plugin's runtime API
  **Then** it gets the same per-series index sets that `onSelect` received.
- **Given** the host sets a selection programmatically from index sets **When** the next
  frame renders **Then** those points are highlighted and the others dimmed.

**Visibility**
- **Given** one category hidden via the legend **When** the end user selects a region
  that covers points of that category **Then** those hidden points aren't in the result.

**Clearing**
- **Given** a selection **When** the end user presses Escape **Then** the highlight is
  removed and `onSelect` receives empty sets.
- **Given** a selection **When** the end user clicks without dragging **Then** the
  selection is cleared.
- **Given** a selection on a series **When** that series' data is replaced through the
  `series` prop **Then** the selection for that series is cleared and `onSelect` reports
  it.

**Gesture coexistence**
- **Given** `chartPan` and `chartSelect` both installed with default options **When** the
  end user performs the default pan gesture **Then** the chart pans and no selection
  starts. **And when** they perform the default selection gesture **Then** a selection is
  made and the chart doesn't pan.

**Visual-only changes**
- **Given** 10M points **When** a selection is made or cleared **Then** no series data
  (positions, categories) is re-uploaded. A WebGL inspector capture shows only
  selection-state updates.

**Empty states**
- **Given** a region containing no visible points **When** the gesture ends **Then**
  `onSelect` receives empty sets and no point is dimmed.
- **Given** `chartSelect` installed on a chart with only `lineChart` **When** the chart
  mounts in development **Then** a warning states that no installed chart type supports
  region selection, and drag gestures don't produce selections.

**Errors**
- **Given** a programmatic selection containing an index beyond the series length **When**
  it is set **Then** `ChartGLError('INVALID_DATA')` is reported and the selection is
  unchanged.
- **Given** `chartSelect` on a polar chart **When** it is installed **Then** it is rejected
  per the supported-coordinates check (FEAT-006).

**Lifecycle**
- **Given** a selection exists **When** the WebGL context is lost and restored **Then** the
  same points are highlighted after restore.
- **Given** `chartSelect` is removed from the `plugins` prop **When** the chart updates
  **Then** the outline, highlight and listeners are gone, and the points render normally.

## 7. User experience

- The cursor indicates selection mode while the selection gesture is active.
- During the drag, a box or lasso outline follows the pointer.
- On release, the selected points stay bright and everything else fades. The host app
  typically shows a count or acts on the selection.
- Escape or a plain click clears the selection.
- Accessibility: selection is a pointer gesture, not a control the library renders, so no
  keyboard equivalent is required in v1 (a11y baseline). The host app can offer keyboard
  selection through the programmatic API.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `core/plugin-api` (and core types): the region-query contract (box and polygon regions
  in data coordinates → per-series `Uint32Array`), and the `select` event payload type.
  Unit and type tests are required for these core additions (AD-011).
- `chart-gl/src/plugins/chart-select/` (provisional name): gesture handling on the event
  surface (box and lasso), outline drawing on the SVG overlay, coexistence with `chartPan`
  per the default gesture decision, the region query across chart-type plugins, `select`
  emission, the runtime API (get/set/clear/mode), the dim highlight, and dispose.
- Highlight path: per-point selection state that `gl-point` can use to dim unselected
  points without re-uploading positions or categories (mechanism per the Architect's §10
  answer).
- `tsnePlot` (FEAT-023): implement the region query using the shared spatial grid.
- Public export `chartSelect` (provisional) with TSDoc, and the contract types exported
  for custom chart-type authors.
- Docs page **Plugins / Select** (provisional title): a live example on a 1M-point t-SNE
  plot showing the `onSelect` count, a lasso example, a programmatic selection example,
  an options-table link and the runtime API. Include a guide snippet on implementing the
  region query in a custom chart type.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

All names are **provisional** pending the Architect (see the architectural concern).

- **`chartSelect(options?)`** — Cartesian interaction plugin. Configurable:
  - initial shape: box or lasso;
  - activation gesture (mouse button / modifier; default per §20);
  - dim strength for unselected points (theme default).
- **Runtime API** (`plugin(name)`): read the current selection; set a selection
  (per-series index sets); clear; get/set the shape.
- **Event:** `select` with `{ selection: per-series Uint32Array, region: { shape, data-space
  coordinates } }`, surfaced as `onSelect` by `ChartGL` (FEAT-009).
- **Contract (`core/plugin-api`):** `hitTestRegion(region)` → per-series `Uint32Array` of
  visible point indices inside the region. Optional for chart-type plugins. Implemented
  here by `tsnePlot`, and by FEAT-025 and FEAT-026 in their features.

## 11. Data requirements

- The selection result is a `Uint32Array` per series (§10). The library holds no
  per-point objects.
- Per-point selection state for highlighting is derived GPU state, rebuilt on context
  restore from the current selection, not from series data.

## 12. Security requirements

- The plugin renders no consumer strings. The outline is geometry only.
- A programmatic selection is validated: indices must be within the series length (dev
  per-index checks; structural checks always). Out-of-range input raises `INVALID_DATA`
  and is never used to index GPU memory.
- Region queries over very large point sets must use loops and bounded memory (no spread,
  no recursion over points) so a full-dataset lasso can't freeze or crash the tab (§11
  resource exhaustion).
- Error messages contain no coordinates or indices beyond the series id (§15).

## 13. Performance requirements

- Region queries visit only grid cells that intersect the region (§12 spatial grid).
- A lasso around all 10M points (the §4 scatter target) must complete without freezing
  the tab. No numeric latency target is set, because the architecture gives none (§20).
- Pan/zoom frame time with a selection active stays within the §4 10M-point target,
  verified on FEAT-023's performance-page scenario with a selection applied.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Programmatic index out of range | `ChartGLError('INVALID_DATA')`; selection unchanged |
| No chart type implements the region query | Development warning; gesture inert |
| Installed on a polar chart | Rejected per FEAT-006 |
| Context lost with a selection active | Highlight restored after `contextrestored` |
| Series removed while selected | Its entry disappears from the selection; `select` emitted |

## 15. Edge cases

- A self-intersecting lasso: inclusion follows a documented fill rule (even-odd or
  non-zero, implementer's call, documented).
- A lasso drawn partly outside the plot area: the region is clipped to the plot area.
- A selection made while zoomed in, then zoomed out: the selection persists, because it's
  index-based, not screen-based.
- A second pointer (touch) during a selection gesture: cancels the selection, matching
  `chartSelectZoom`'s option behaviour (FEAT-035). *Assumption.*
- Appending points while a selection is active: the selection is kept (FR 13).

## 16. Dependencies

- **FEAT-023** — hard: `gl-point`, the spatial grid, and the first chart that implements
  the contract.
- **FEAT-005** — hard: the plugin API that the contract is added to.
- **FEAT-004 / FEAT-009** — hard: the `select` event in the event map and `onSelect`.
- **FEAT-012** — hard for the gesture-coexistence criterion with `chartPan`.
- **FEAT-008** — soft: theme custom property for dim strength.
- **Architect** — blocking: the updates to Architecture §8, §9, §10 and §21 described
  above.
- Depended on by **FEAT-025** and **FEAT-026**, which implement the contract.

## 17. Out of scope

- Selection on line, area, bar and heatmap charts. The contract is generic, but only point
  charts implement it in v1.
- `chartRangeSelector` (FEAT-032), which reports an `x`/`y` range and statistics, not
  index sets.
- Select-to-zoom (FEAT-035).
- Keyboard-driven selection (a11y baseline: gestures need no keyboard equivalent in v1).
- Persisting selections or syncing them across charts (the host app can do this with the
  programmatic API).

## 18. Test scenarios

- A box around a known cluster: the exact indices.
- A lasso around a concave shape: exclusion of points in concave gaps.
- Hidden category and hidden series: excluded from the result.
- Escape, a plain click and the API clear: an empty `select` event.
- Programmatic set: highlight without a gesture; an invalid index raises a typed error.
- Combined with `chartPan` under default options: gestures don't collide.
- A 10M-point full lasso: the tab stays responsive; pan/zoom frame time with an active
  selection.
- Data replace clears the selection; series removal updates it.
- Context loss/restore keeps the highlight; plugin removal cleans up.
- Unit/type tests: contract types, the `select` payload type, and core dispatch of region
  queries.

## 19. Definition of done

- [x] Architectural concern resolved by the Architect, and the names finalised
- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] Contract and event types unit- and type-tested (core changes, AD-011)
- [ ] TSDoc on `chartSelect`, its options, its runtime API and the region-query contract
- [ ] Docs page for the plugin with live examples, plus a custom chart-type snippet for the
      contract
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP on
      the docs preview
- [ ] Plugin code itself: no automated tests required (AD-011 team default for
      `plugins/`); verified manually through the docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| ✓ Architect: accept a generic selection plugin plus a region-query contract? | **Resolved 2026-12-17:** accepted, names final (`chartSelect`, `hitTestRegion` + `setSelection`). Architecture §7–§10, §21, AD-014 | User, as Architect |
| ✓ How does per-point selection highlight reach the GPU? | **Resolved 2026-12-17:** a per-point R8 mask texture, 1 byte per point, uploaded only on selection change, rebuilt on context restore (§10, AD-014) | User, as Architect |
| ✓ Default selection gesture | **Resolved 2026-12-17:** Alt + primary-button drag (Option on macOS), configurable | User |
| How does the end user switch between box and lasso: a modifier key, or only through the runtime API (and a host-app control)? | No. *Default applied:* the `shape` option and the runtime API only; revisit if a modifier is wanted | User |
| Additive and subtractive selection with a modifier key (add to / remove from the current selection)? | No. Out of v1 | User |
| ✓ What happens to an active selection when points are appended or trimmed? | **Resolved 2026-12-17:** an append keeps it; a head trim drops trimmed indices and shifts the rest down, emitting `select` if anything changed; a replace clears it (FR 13) | User |
| Should a programmatic `set` emit `select` (and therefore `onSelect`), or only user gestures? | No. *Default applied:* only user gestures and data-driven changes emit (FR 8) | User |
| Is a live preview (highlight updating during the drag) wanted, instead of computing at gesture end (assumed)? | No. *Default applied:* computed at gesture end | User |
