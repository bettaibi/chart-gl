---
id: FEAT-023
title: t-SNE plot
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-023 — t-SNE plot

## 1. Summary

Adds the `tsnePlot` chart-type plugin together with the reusable GPU point renderer
(`gl-point`) and spatial-grid hit-testing. Together they draw up to 10M precomputed 2D
embedding points coloured by category, with hover that stays within the frame budget.
`gl-point` and its hit-testing are the foundation for point selection (FEAT-024), the
design-space chart (FEAT-025) and the PCA visualization (FEAT-026).

## 2. User story

> As an **application developer** working with ML embeddings, I want to plot millions of
> precomputed t-SNE coordinates coloured by class, so that end users can explore clusters
> by panning, zooming, hovering and hiding classes without the page stalling.

## 3. Context

- **Governing architecture:** §8 (`tsnePlot` → gl-point, Cartesian, "precomputed 2D
  embedding; categorical colour; axis ticks hidden by default"), AD-013 (coordinates are
  computed by the caller; the library computes no projection), §10 (hit-test indexes are
  owned by the chart-type plugin and rebuilt or extended on data change; selections and
  labels by index), §12 (point renderer uses instancing; scatter hit-testing uses a
  uniform spatial grid built at load in O(n) and extended on append; visual-only changes
  such as category toggles update uniforms or LUT textures), §4 (10M points at 60 fps).
- **Architecture §21 step 5:** "gl-point → design-space, t-SNE, PCA". This feature owns
  `gl-point` and the spatial grid. The hit-testing must be reusable by the other two
  point charts: charts may not import each other (§7), so the grid lives in a module
  both can use (where is the implementer's call within §7).
- **Builds on:** FEAT-002 (column store with `category` column; no ordering
  requirement for scatter), FEAT-005 (contracts, hover pipeline), FEAT-006 (viewport),
  FEAT-007 (GPU layer), FEAT-008 (categorical palette and palette LUT texture), FEAT-009,
  and the first slice's tooltip and legend (FEAT-013, FEAT-014). Point labels on hover
  come from the tooltip's caller label callback by (series id, point index) (FEAT-013).
- **Modules:** `chart-gl/src/renderers/gl-point/`, `chart-gl/src/charts/tsne-plot/`,
  plus a shared location for the spatial grid.

## 5. Functional requirements

1. `tsnePlot(options?)` is a Cartesian chart-type plugin. Each series is a point cloud: a
   `columns` store with `x`, `y` and an optional `category` column (integer index),
   with no ordering requirement.
2. The chart takes an optional ordered list of category labels. Category *i*'s colour is
   palette entry *i* from the theme (FEAT-008), applied on the GPU through the palette LUT
   texture.
3. A point without a category column is drawn in its series colour (palette default by
   series order).
4. Points are drawn as filled markers of a configurable size in CSS pixels (default
   documented in TSDoc) with the GPU point renderer, using instancing so the draw-call
   count doesn't grow with point count (§12).
5. `legendItems()`: when categories are present, one item per category (label, palette
   colour, visibility, toggle). Otherwise one item per series. Toggling a category hides
   its points through a LUT or uniform update only, never a data re-upload (§12).
6. Hidden categories and hidden series return no hits.
7. `hitTest(pointer)` returns the single nearest visible point within a configurable hit
   radius in CSS pixels (default documented), using the spatial grid. The hit carries
   series id, point index, category (index and label), `x`, `y` and screen position. No
   point within the radius means no hits.
8. The spatial grid is built in O(n) when a series' data is set, extended on append, and
   kept correct after prepend, trim and replace. Hover results are never stale after any
   store mutation.
9. Axis ticks are hidden by default for this chart type (§8). How `tsnePlot` achieves this
   when `chartTicks` is installed is an open question (§20).
10. Zoom and pan (FEAT-012) work. The viewport isn't aspect-locked (aspect lock is
    FEAT-026's).
11. Appending points uploads only the new range (§4 Streaming).
12. Colour, palette, point-size, visibility and category-visibility changes update GPU
    state only, never series data (§10).
13. Context restore rebuilds points and the palette LUT from CPU stores. Dispose releases
    every GPU resource, the spatial grid and all listeners.
14. `gl-point` is exported as a building block: it draws instanced points from `x`/`y`
    columns with optional per-point category (palette LUT), size and colour-value columns.
    FEAT-025 adds continuous-colour and size mapping on top of the same renderer.
15. Validation: column length mismatch, or a category index ≥ the number of supplied
    labels when labels are supplied, is rejected with `ChartGLError('INVALID_DATA')`
    (dev builds check per-point values, §9).

## 6. Acceptance criteria

**Happy path**
- **Given** 1M points in 10 Gaussian clusters with a category column and 10 labels
  **When** the chart renders **Then** each cluster shows in its own palette colour.
- **Given** `chartTooltip` with a label callback **When** the end user hovers over a point
  **Then** the tooltip shows that point's category label and the caller-supplied label for
  its index.
- **Given** the pointer is farther than the hit radius from every point **When** hover is
  evaluated **Then** no hits are returned and the tooltip hides.
- **Given** points appended through the handle **When** the next frame renders **Then**
  the new points appear and are hoverable immediately.

**Visual-only changes**
- **Given** 10M points and `chartLegend` **When** the end user hides one category
  **Then** its points vanish on the next frame with no point data uploaded (WebGL
  inspector capture shows only a LUT/uniform update).
- **Given** a rendered plot **When** the point-size option changes **Then** points
  resize with no data upload.

**Empty and loading states**
- **Given** `tsnePlot()` and no series **When** it mounts **Then** an empty plot renders
  with no error.
- **Given** a series with zero points **When** hover runs **Then** no hits and no errors.

**Errors**
- **Given** a `category` column containing index 12 and only 10 labels **When** the
  series is set in a development build **Then** `ChartGLError('INVALID_DATA')` names the
  series.
- **Given** a point cloud larger than the GPU can allocate **When** it is set **Then**
  `ChartGLError('DATA_TOO_LARGE')` is reported and the tab stays responsive.

**GPU lifecycle**
- **Given** a rendered plot with one hidden category **When** the context is lost and
  restored **Then** the same points reappear with the same category still hidden.
- **Given** a mounted plot **When** it is disposed **Then** all point buffers, the palette
  LUT texture it owns, the spatial grid and all listeners are released.

## 7. User experience

End users see a dense, coloured point cloud without meaningful axis numbers. They zoom
into clusters, hover a point to see its class and label, and hide classes from the legend
to declutter. Interaction stays smooth at millions of points. Selecting points is
FEAT-024.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/renderers/gl-point/`: an instanced WebGL2 point renderer (per-point
  `x`/`y`, optional category via palette LUT, size and colour-value columns), with
  incremental upload, uniforms and LUT for visual state, context-loss registration, and
  release on dispose. Affine scales only (AD-006).
- Spatial grid hit-testing in a module the three point charts can share (within §7
  rules). It must answer nearest-within-radius queries now and region queries later
  (FEAT-024).
- `chart-gl/src/charts/tsne-plot/`: the `tsnePlot` factory, plus category legend items
  and toggles, `hitTest`, and hidden-by-default axis ticks (mechanism per §20).
- Public exports: `tsnePlot` and the `gl-point` renderer building block, with TSDoc.
- Performance page (FEAT-016): add a 10M-point scatter scenario (§13).
- Docs page **Charts / t-SNE plot**: a live example (client-generated Gaussian clusters,
  categories, tooltip label callback, legend), a 1M-point example, an options-table link
  and the runtime API. Say clearly that coordinates are precomputed (AD-013).
- Tests: none automated for `renderers/`/`charts/` (AD-011). If the spatial grid lands in
  `data/`, its unit tests are required (AD-011 covers `data/`).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`tsnePlot(options?)`** — Cartesian chart-type plugin. Configurable:
  - category labels (ordered list);
  - point size in CSS pixels (default documented);
  - hit radius in CSS pixels (default documented);
  - whether axis ticks show (default hidden; mechanism §20);
  - plugin name.
- **Series data:** a `columns` store with `x`, `y`, and an optional `category` column.
- **Contracts:** `hitTest` (nearest within radius), `legendItems` (per category, or per
  series without categories).
- **`gl-point` renderer** — exported building block, reused by FEAT-025 and FEAT-026.

## 11. Data requirements

`columns` store (FEAT-002): `x` Float64, `y` Float32, optional `category` integer column,
equal lengths, no ordering requirement. The hit-test index (spatial grid) is owned by the
plugin (§10). Category labels are a string list.

## 12. Security requirements

- Category labels and point labels are consumer-supplied (often model or user inputs,
  §5 trust boundary). They reach the DOM only via the legend and tooltip, as text. This
  plugin inserts no markup.
- Sizes are checked before GPU allocation (`DATA_TOO_LARGE`). Loops, not spread, over
  per-point data; grid construction must not use recursion or spread over points.
- Error messages identify the series id, never coordinates or labels (§15).

## 13. Performance requirements

- §4: **up to 10M points per chart, pan/zoom at 60 fps** (≤ 16.7 ms frame) on an
  integrated-GPU laptop (Iris Xe / M1 class) in current Chrome. This feature adds a
  10M-point scatter scenario to the performance page (FEAT-016) and owns:
  - **Given** the 10M-point scatter scenario on reference hardware **When** the tester
    pans and zooms **Then** the frame-time readout stays at or below 16.7 ms.
  - **Given** the same scenario **When** the tester moves the pointer continuously over
    dense regions **Then** the frame-time readout stays at or below 16.7 ms (hover within
    the frame budget, §12).
- Grid construction is O(n) at load, and append extends it (§12).
- Memory: §12 notes ~80 MB per 10M points for x/y before extra columns, on shared GPU
  memory.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Column length mismatch | `ChartGLError('INVALID_DATA')` naming the series |
| Category index beyond the labels (dev) | `ChartGLError('INVALID_DATA')` naming the series |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')`; the chart stays defined |
| WebGL2 unavailable | Per FEAT-007/FEAT-009 |
| Context lost | Drawing pauses; restored from CPU stores, including category visibility |

## 15. Edge cases

- More categories than palette entries: see §20.
- Many coincident points: hover returns one of them deterministically (for example the
  lowest index). Selecting all of them is FEAT-024.
- Extremely clustered or highly uneven data: hover must still stay within the frame
  budget. How the grid copes with uneven density is the implementer's call.
- Non-finite coordinates: not drawn, and not inserted into the grid.

## 16. Dependencies

- **FEAT-010 to FEAT-014 (first slice)** — hard. Per §21 step 5, renderer families follow
  the slice; hover and legend criteria use `chartTooltip` and `chartLegend`.
- **FEAT-008** — hard: palette LUT texture for category colours and toggles.
- **FEAT-016** — hard: the performance page that the 10M-point scenario is added to.
- **FEAT-011** — hard (within the slice): the hidden-ticks default interacts with
  `chartTicks` (§20).
- Reused by **FEAT-024**, **FEAT-025**, **FEAT-026**.

## 17. Out of scope

- Computing t-SNE or any projection (AD-013).
- Box/lasso selection: FEAT-024.
- Continuous colour-by-metric and size-by-metric: FEAT-025.
- Aspect-locked viewport: FEAT-026 (via FEAT-006).
- Density/contour overlays.

## 18. Test scenarios

- 1M and 10M points with categories: colours and frame time.
- Hover precision: a nearest point within the radius, none outside it.
- Category toggles via the legend: no data upload.
- Append points: immediately hoverable.
- Trim/replace: hover never returns removed points.
- Degenerate clustering (all points equal): hover within budget.
- Category overflow beyond the palette.
- Context loss/restore with hidden categories; dispose.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `tsnePlot`, its options and `gl-point`
- [ ] Docs page **Charts / t-SNE plot** with live examples
- [ ] 10M-point scatter scenario added to the performance page and §13 criteria checked
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP on
      the docs preview
- [ ] No automated tests required for `renderers/`/`charts/` (AD-011); unit tests required
      if the spatial grid lives in `data/`

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| How does `tsnePlot` hide axis ticks by default when `chartTicks` is installed? Options: (a) documentation only (don't install `chartTicks` with t-SNE), (b) a chart-type hint through `core/plugin-api` that `chartTicks` respects (a plugin-API addition per AD-004, shared with FEAT-011). | No — (a) works with no API change; (b) needs agreement with FEAT-011's owner | User / implementer of FEAT-011; Architect if (b) |
| When there are more categories than palette entries, do colours cycle (repeat) or does the chart fall back to a continuous colormap? | No | User |
| Default point size and hit radius (CSS px). | No — the implementer sets documented defaults | Implementer, documented in TSDoc |
