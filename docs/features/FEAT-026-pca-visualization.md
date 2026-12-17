---
id: FEAT-026
title: PCA visualization
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-026 — PCA visualization

## 1. Summary

`pcaVisualization` plots precomputed principal-component scores as a GPU scatter on an aspect-locked viewport, so distances read correctly in both directions. When the caller supplies explained-variance values, the axis titles carry them (for example "PC1 (42.3%)"). An optional biplot overlay draws loading vectors as labelled SVG arrows. Points can be coloured by category, hovered and selected like the other point charts.

## 2. User story

> As an **application developer**, I want to hand the chart PCA scores, explained-variance ratios and optional loadings, so that **end users** get a correctly proportioned PCA plot with informative axis titles and a biplot, without the library computing the PCA.

## 3. Context

- Architecture §8 (chart types table): `pcaVisualization` uses **gl-point** plus SVG loading vectors, Cartesian coordinates, "aspect-locked viewport; explained-variance axis labels; optional biplot vectors".
- AD-013: PCA is computed by the caller. The chart takes precomputed 2D scores, optional explained-variance values (for axis labels) and optional loading vectors (an SVG biplot overlay). No SVD or projection runs in the library.
- **Builds on FEAT-023** for the gl-point renderer, spatial-grid hover, point size and category colouring through the palette LUT.
- **Aspect lock** is a viewport constraint owned by **FEAT-006** (AD-005: the viewport is the single writer of domains). This chart requests it; it never writes domains itself.
- Axis titles are normally drawn by `chartLabel` (**FEAT-011**). How the explained-variance titles reach the screen is an open question (§20). Plugins may not import each other (AD-004, Architecture §7).
- **Selection** moved from the design-space chart to all point charts (user decision, 2026-12-15) and is owned by **FEAT-024** (`chartSelect` and `hitTestRegion`, both provisional, `draft` pending the Architect). This feature implements the region query for its own points.
- AD-007: loading vectors are low-cardinality marks, so they are SVG.
- Legacy code: none.

## 5. Functional requirements

1. The package exports a chart-type plugin factory `pcaVisualization(options?)`. It declares Cartesian as its only supported coordinate system.
2. Each series supplies a `columns` store (FEAT-002) with `x` and `y` holding the scores of the two displayed components, with no order requirement. An optional `category` column holds an integer category index per point.
3. **Aspect lock.** While the plugin is installed, it requests an aspect lock from the viewport (FEAT-006): one data unit on x spans the same number of pixels as one data unit on y. The lock holds through resize, zoom, pan and handle-driven viewport changes, because the viewport enforces it.
4. **Explained-variance axis titles.** The caller can supply the explained-variance ratio of each displayed component, and the component numbers shown (default PC1 and PC2). When supplied, the x and y axis titles read `PC<n> (<p>%)`. *Assumption:* the default format shows one decimal place, as in "PC1 (42.3%)". A formatter option overrides the text. Without explained-variance values, no PCA-specific titles are produced.
5. **Biplot.** The caller can supply loading vectors, each with a label and an (x, y) loading. Each is drawn as an SVG arrow from the data-space origin (0, 0) to its loading multiplied by a scale factor, with its label at the tip. The vectors move with zoom and pan, and redraw on viewport change and resize.
6. The loading-vector scale factor is configurable. The default scaling rule is documented (§20).
7. The biplot can be shown or hidden through an option and updated through `update(options)` without re-uploading point data.
8. **Colour.** Points are coloured by category through the categorical palette when a `category` column exists, otherwise by series colour, both as FEAT-023 defines. `legendItems` returns one item per category, or per series without categories. Toggling hides those points without a data re-upload.
9. **Hover.** `hitTest` returns the nearest visible point within the hover radius, via FEAT-023's spatial grid. The hit carries the series id, point index, scores and category. Loading vectors are not hit-tested in v1 (§20).
10. **Selection.** The chart implements FEAT-024's region-query contract (`hitTestRegion`, provisional) for its points, returning per-series `Uint32Array` indices inside a box or lasso. This requirement follows FEAT-024 as the Architect settles it.
11. Visual-only changes re-upload no point data: series or category visibility, colours, biplot visibility, loading-vector scale and axis-title text (Architecture §10).
12. Appending points uploads only the new ones and extends the spatial grid. Replacing a series re-uploads that series only.
13. After a WebGL context loss and restore (FEAT-007), points redraw as before. The SVG biplot is unaffected by context loss.
14. Disposing the plugin removes its GPU resources, biplot SVG nodes, title contributions and listeners, and releases the aspect-lock request it made.
15. Loading-vector labels and any title text reach the DOM as text only (Architecture §11).

## 6. Acceptance criteria

**Happy path**
- **Given** `pcaVisualization()` with points on a unit circle in score space **When** it renders in a wide, short chart **Then** the circle appears round, not stretched.
- **Given** an aspect-locked PCA chart **When** the end user zooms on one axis only, through `chartZoom` with independent axes (FEAT-012) **Then** the viewport keeps x and y units equal in pixels, per FEAT-006's aspect-lock rule.
- **Given** explained-variance ratios 0.423 and 0.181 **When** the chart renders **Then** the x axis title reads "PC1 (42.3%)" and the y axis title reads "PC2 (18.1%)".
- **Given** the displayed components configured as 2 and 3 with ratios 0.181 and 0.094 **When** it renders **Then** the titles read "PC2 (18.1%)" and "PC3 (9.4%)".
- **Given** three loading vectors **When** biplot display is on **Then** three arrows start at the data origin with their labels at the tips, and they move with the points on pan and zoom.
- **Given** a series with a `category` column **When** it renders **Then** points are coloured per category, and the legend lists one item per category.
- **Given** `chartTooltip` **When** the end user hovers a point **Then** the tooltip shows its scores and category, and the caller's label for that index when a label callback is configured (FEAT-013).
- **Given** `chartSelect` (FEAT-024) **When** the end user lassoes a group of points **Then** the `select` event reports exactly the indices of the visible points inside the lasso.

**Visual-only changes**
- **Given** a rendered chart **When** the developer hides the biplot, changes the loading scale or toggles a category off **Then** the display updates, and no point data is re-uploaded to the GPU.

**Empty and loading states**
- **Given** `pcaVisualization()` with no series or an empty series **When** it renders **Then** nothing is drawn, no error is reported, and hover produces no hits.
- **Given** no explained-variance values **When** it renders **Then** no PCA-specific axis titles appear and no error is reported.

**Errors**
- **Given** a loading vector with a non-finite loading **When** the biplot renders **Then** that vector is not drawn, the others are, and a development warning names the vector by position, not by label or value.
- **Given** a rendered chart **When** the WebGL context is lost and restored **Then** the points redraw identically, and the biplot stays visible throughout.

**Lifecycle**
- **Given** a rendered PCA chart **When** the plugin is removed from `plugins` **Then** points, arrows and titles it contributed disappear, the aspect lock is released, and every GPU resource and listener is freed.

## 7. User experience

- The end user sees a proportionally correct scatter of scores, with axis titles stating how much variance each axis explains when the developer supplied it.
- Biplot arrows show how the original variables load on the displayed components, and their labels stay legible at the tips.
- Hover, zoom, pan and selection come from `chartTooltip`, `chartZoom`/`chartPan` and `chartSelect` respectively.
- No keyboard navigation of points or vectors in v1 (accessibility baseline).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/charts/pca-visualization/`: the chart-type plugin composing gl-point (FEAT-023) and an SVG biplot overlay drawn in the plugin's D3-selectable SVG group (FEAT-005). It imports only what Architecture §7 allows.
- The aspect-lock request through the viewport (FEAT-006) and its release on dispose.
- Explained-variance title text and its formatter. Mechanism per the §20 answer; if a `core/plugin-api` addition is needed, it is added there (AD-004), not reached around.
- `hitTest`, `legendItems`, and the FEAT-024 region-query implementation.
- Streaming, replace, context-restore rebuild and dispose.
- TSDoc on the factory and every option.
- Docs page **Charts → PCA visualization**: purpose; a live example with client-generated correlated Gaussian data and a PCA computed in the example code; the biplot; explained-variance titles; a link to the options table. Computing PCA in the example is allowed — it is example code, not library code (AD-013).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Export:** `pcaVisualization(options?)`, a chart-type plugin definition with Cartesian supported coordinates.

**Configurable behaviour** (every option optional; defaults documented in TSDoc; final identifiers are the implementer's call):

| Capability | Default |
|---|---|
| Explained-variance ratios of the two displayed components | None (no PCA titles) |
| Displayed component numbers | 1 and 2 |
| Title formatter | `PC<n> (<p>%)` with one decimal (*assumption*) |
| Loading vectors (label, x loading, y loading) | None |
| Biplot visible | `true` when loadings are supplied |
| Loading scale factor | Documented default rule (§20) |
| Point size, hover radius | Inherited from FEAT-023 |

**Contracts implemented:** `hitTest`, `legendItems` (FEAT-005), `hitTestRegion` (FEAT-024, provisional).

**Viewport interaction:** requests the aspect-lock constraint (FEAT-006) while installed.

## 11. Data requirements

- Points: a `columns` store (FEAT-002) with `x` and `y` scores and an optional `category`. Typed arrays are adopted by reference.
- Loadings and explained variance are small plain option values, not stores. Loading labels are caller strings.

## 12. Security requirements

- Loading labels, category labels, series names and formatter output are rendered with `textContent` / D3 `.text()`. Arrow and label colours are set through CSSOM (Architecture §11).
- GPU allocation sizes are checked before allocation (FEAT-007), and oversized data fails with `DATA_TOO_LARGE`.
- Development warnings identify items by position, never by label or value (Architecture §15).

## 13. Performance requirements

- Point throughput is gl-point's, verified by FEAT-023 against §4 (10M points, 60 fps). This chart adds no per-point work beyond FEAT-023.
- Loading vectors are SVG, intended for low-cardinality loadings (AD-007). They redraw only on viewport change, resize or option change.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Score column lengths differ | `ChartGLError('INVALID_DATA')` naming the series (FEAT-002) |
| Non-finite loading | Vector skipped. Development warning by position |
| Data exceeds GPU limits | `DATA_TOO_LARGE` before allocation |
| Context lost | Points paused and rebuilt on restore. Biplot unaffected |
| Installed with a polar chart-type plugin | `COORDINATE_CONFLICT` (FEAT-006) |

## 15. Edge cases

- **The data origin is outside the visible domain:** arrows still start at (0, 0) and are clipped to the plot area.
- **All scores identical:** points render at one location, and the aspect-locked viewport still yields a valid, non-zero domain (FEAT-006 owns the degenerate-extent rule).
- **Explained-variance ratio outside 0–1:** rendered as given by the formatter. A development warning is issued.
- **Another chart-type plugin on the same chart** (for example a `lineChart` overlay): the aspect lock applies to the whole chart, because the viewport is shared. This is documented.

## 16. Dependencies

- **FEAT-023** — hard. gl-point renderer, spatial grid, point size and category colouring.
- **FEAT-024** — hard **for FR-10 and the selection criterion only**. FEAT-024 is `draft` until the Architect updates Architecture §8/§9/§21 for selection on all point charts. The rest of this feature can be built and verified without it.
- **FEAT-006** — hard. The aspect-lock constraint.
- **FEAT-011** — hard. Axis titles are part of `chartLabel`'s territory, and the docs example uses ticks and titles.
- **FEAT-013** — hard for the hover criterion (tooltip content).

## 17. Out of scope

- Computing PCA, SVD or any projection in the library (AD-013).
- Scree plots and cumulative-variance charts. They would be line or bar charts the developer composes.
- Hovering or selecting loading vectors (§20).
- The selection gesture and plugin (FEAT-024).
- Non-linear position scales (AD-006).

## 18. Test scenarios

- Aspect correctness at several container aspect ratios, after resize, zoom and pan.
- Title text for several ratios and component numbers; the custom formatter; no ratios.
- Biplot: arrows anchored at the origin, labels at the tips, movement with pan and zoom, show and hide, scale changes, non-finite loading skipped.
- Category colouring and legend toggling with no re-upload.
- Hover hit correctness; the label callback via the tooltip.
- Lasso and box selection indices (after FEAT-024 is resolved).
- Context loss and restore; plugin removal releases the aspect lock and all resources.
- Empty data.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied (selection criteria once FEAT-024 is resolved)
- [ ] TSDoc on `pcaVisualization` and every option, with defaults
- [ ] Docs page Charts → PCA visualization with a live example and a link to the options table
- [ ] Everything created, including the aspect-lock request, released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `charts/` follows the team default (no automated tests unless asked; AD-011). Manual verification through the docs example. Any change in `core/` (for example a plugin-api addition for axis titles) carries unit tests

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Architect to update Architecture §8/§9/§21 for selection on all point charts (`chartSelect` and `hitTestRegion`, both provisional). FR-10 depends on it | Yes, for FR-10 only | Architect, via FEAT-024 |
| Does `pcaVisualization` draw its own axis titles, or supply them to `chartLabel` through a core contract (a §9 addition)? And if the developer also passes explicit `chartLabel` titles, which wins? | No. Implementer chooses within AD-004 and flags any plugin-api addition | Implementer, Architect if the API grows |
| What is the default loading-vector scaling rule: raw loadings, or scaled so the longest vector reaches a share of the score extent? | No | User, or implementer with a documented default |
| Should the aspect lock be optional (opt-out) for PCA? The spec keeps it always on, per Architecture §8 | No | User |
| Should loading vectors be hoverable or selectable? | No | User |
