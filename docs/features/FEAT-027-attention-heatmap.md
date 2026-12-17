---
id: FEAT-027
title: Attention heatmap
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-027 — Attention heatmap

## 1. Summary

`attentionHeatmap` renders a transformer attention matrix (query tokens × key tokens) as a GPU heatmap. The matrix is uploaded once as a float texture and coloured through a colormap in the shader, with token labels on both axes and a hover readout of row token, column token and weight. It also ships the reusable **gl-heatmap** renderer that custom chart types can build on.

## 2. User story

> As an **application developer**, I want to pass an attention matrix and its token labels to one chart-type plugin, so that **end users** can inspect which tokens attend to which, zoom into long sequences, and read exact weights on hover. When they pick another head or layer, I want to replace the matrix without rebuilding the chart.

## 3. Context

- Architecture §8 (chart types table): `attentionHeatmap` uses **gl-heatmap**, Cartesian coordinates on an index scale: "matrix as a float texture, colormap LUT in the shader; token labels on axes".
- `matrix` store (§8, AD-002): a row-major Float32 grid with row and column labels, owned by **FEAT-002**.
- Index scale (AD-006): categorical axes are integer index space on a linear scale, with labels mapped for ticks and tooltips. Token labels on the axes are drawn by `chartTicks` (**FEAT-011**), which owns label thinning so labels never overlap.
- Colormaps and LUT textures: **FEAT-008**. GPU capability queries for the pre-allocation size check: **FEAT-007**.
- §19 assumptions: matrices up to **4096 × 4096**. Head and layer selection is driven by the host app replacing the matrix.
- §12 ceilings: matrix size is capped at `MAX_TEXTURE_SIZE` per dimension (commonly 8192–16384). Tiling is the named next step, not v1.
- §5 trust boundary: token labels on an attention heatmap are named explicitly as possibly end-user-controlled strings.
- Legacy code: none. time-chart has no heatmap.

## 5. Functional requirements

1. The package exports a chart-type plugin factory `attentionHeatmap(options?)` (Cartesian), and the **gl-heatmap** renderer as a building block for custom chart types (Architecture §9 surface).
2. A heatmap series supplies a `matrix` store (FEAT-002): `rows × cols` Float32 values, row labels (query tokens) and column labels (key tokens).
3. Cell (r, c) is drawn as a filled rectangle covering column index `c` on x and row index `r` on y, in index space (AD-006). *Assumption:* row 0 is drawn at the top and column 0 at the left, matching printed matrices (§20).
4. Each cell's colour is its value mapped through a colormap LUT in the shader (FEAT-008). The colormap is the theme default unless a named colormap is configured.
5. The **value domain** is `auto` by default: the minimum and maximum finite value of the matrix. A fixed `[min, max]` can be configured. *Assumption:* values outside a fixed domain take the colour at the nearer end.
6. The chart supplies its row and column labels to the axes as index-scale labels, so `chartTicks` shows column tokens on x and row tokens on y, thinned to avoid overlap (FEAT-011).
7. The default viewport shows the whole matrix. Zoom and pan work through `chartZoom`/`chartPan` (FEAT-012) like any Cartesian chart.
8. **Hover.** `hitTest` resolves the cell under the pointer by index arithmetic (Architecture §12). The hit carries the series id, row index, column index, row label, column label and value. With `chartTooltip`, the tooltip shows row token, column token and value.
9. **Replacing the matrix** (head or layer switch) through the `series` prop or the handle replaces that series' texture only. With an `auto` domain, the domain recomputes from the new matrix. If the new matrix has a different shape, labels and the default viewport update to it.
10. **Size check before allocation.** A matrix whose rows or columns exceed the GPU's maximum texture size (queried through FEAT-007) is rejected with `ChartGLError('DATA_TOO_LARGE')` before any GPU allocation. The error identifies the series, and the chart stays interactive.
11. Changing the colormap, value domain, series visibility or theme colormap updates the LUT or uniforms only. The **matrix texture is not re-uploaded** (Architecture §10).
12. After a WebGL context loss and restore (FEAT-007), the heatmap redraws identically, rebuilt from the CPU matrix store.
13. Disposing the plugin, or removing the series, releases the matrix texture, LUT usage, listeners and DOM it created.
14. `legendItems` returns one item per heatmap series (its name). A continuous colour-scale legend is not part of this feature (§20).
15. Token labels and series names never reach the DOM as HTML (Architecture §11).

## 6. Acceptance criteria

**Happy path**
- **Given** a 12 × 12 matrix with token labels **When** it renders with `chartTicks` **Then** a 12 × 12 grid of coloured cells fills the plot, column tokens label the x axis, and row tokens label the y axis.
- **Given** a matrix whose largest value is in cell (2, 5) **When** it renders with the default colormap and auto domain **Then** cell (2, 5) shows the colormap's high-end colour.
- **Given** a fixed value domain of `[0, 0.5]` and a cell valued 0.9 **When** it renders **Then** that cell shows the high-end colour.
- **Given** `chartTooltip` **When** the end user hovers cell (3, 7) **Then** the tooltip shows the row-3 token, the column-7 token and the cell's value.
- **Given** a 512-token matrix **When** it renders in a 400 px wide chart **Then** the x axis shows a thinned subset of token labels with no overlapping text (FEAT-011).
- **Given** `chartZoom` and `chartPan` **When** the end user zooms into the top-left corner **Then** the cells enlarge, the axis labels update to the visible tokens, and hover still reports the correct tokens.
- **Given** a rendered heatmap **When** the host app replaces the matrix with another head's matrix of the same shape **Then** the new weights display on the next frame without remounting the chart, and only that texture is re-uploaded.
- **Given** a rendered 8 × 8 heatmap **When** the host replaces it with a 16 × 16 matrix **Then** the grid, labels and default viewport adapt to 16 × 16.

**Visual-only changes**
- **Given** a rendered heatmap **When** the developer changes the colormap or the value domain **Then** the colours update, and the matrix texture is not re-uploaded (observable with `debugWebGL` or a WebGL call inspector).

**Empty and loading states**
- **Given** a 0 × 0 matrix, or no series **When** it renders **Then** nothing is drawn, no error is reported, and hover produces no hits.

**Errors**
- **Given** a matrix with more columns than the GPU's maximum texture size **When** it is set **Then** `ChartGLError('DATA_TOO_LARGE')` is reported before any allocation, the tab stays responsive, and other plugins keep working.
- **Given** a matrix whose value count does not equal rows × cols **When** it is set **Then** `ChartGLError('INVALID_DATA')` is raised (FEAT-002).
- **Given** a rendered heatmap **When** the WebGL context is lost and restored **Then** it redraws identically.

**Lifecycle**
- **Given** a rendered heatmap **When** the plugin is removed from `plugins` **Then** the cells disappear, and the matrix texture and every listener it created are released.

**Performance**
- **Given** the performance page's 4096 × 4096 synthetic attention scenario on reference hardware (§4) **When** it loads **Then** it renders without `DATA_TOO_LARGE`, and the measured pan and zoom frame time is shown and recorded in the release check.

## 7. User experience

- The end user sees the attention grid with tokens along both axes. Dense label sets are thinned so they stay readable.
- Hovering a cell shows the query token, the key token and the weight (with `chartTooltip`).
- Zooming into long sequences reveals more labels as space allows.
- Switching heads or layers is a host-app control that replaces the matrix. The chart updates in place, keeping the WebGL context.
- No keyboard navigation of cells in v1 (accessibility baseline).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/renderers/gl-heatmap/`: a reusable GPU heatmap renderer. It uploads a matrix store as a float texture, applies a colormap LUT in the shader, handles context restore and frees resources on dispose. It is documented as a building block.
- `chart-gl/src/charts/attention-heatmap/`: the chart-type plugin. It supplies index-scale labels to the axes, implements `hitTest` and `legendItems`, handles matrix replacement, and does the pre-allocation size check through FEAT-007's capability query.
- TSDoc on the factory, the renderer and every option.
- Docs page **Charts → Attention heatmap**: a live example with a client-generated synthetic attention matrix (for example a softmax over random logits with a causal pattern), a head-switching example replacing the matrix, and a link to the options table.
- Adds a **4096 × 4096 attention scenario** to the performance page (FEAT-016).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Exports:** `attentionHeatmap(options?)` (chart-type plugin, Cartesian) and the gl-heatmap renderer building block.

**Configurable behaviour** (every option optional; defaults documented in TSDoc; final identifiers are the implementer's call):

| Capability | Default |
|---|---|
| Colormap name (d3-scale-chromatic) | Theme colormap (FEAT-008) |
| Value domain | `auto` (finite min/max) |
| Row and column orientation | Row 0 at top, column 0 at left (*assumption*) |

**Contracts implemented:** `hitTest` (index arithmetic) and `legendItems`.

**Data entry:** a `matrix` store per series (FEAT-002). Replacement through the `series` prop (FEAT-009) or the handle's series API.

## 11. Data requirements

- A `matrix` store (FEAT-002): row-major Float32 values, `rows`, `cols`, row labels and column labels. Shape is validated at entry.
- The GPU texture is a cache of the store and rebuilt from it on context restore (Architecture §10).
- No per-cell JS objects.

## 12. Security requirements

- Token labels are potentially end-user-controlled (Architecture §5) and are rendered as text only, by ticks and tooltip. Never as HTML (§11).
- The matrix size is checked against `MAX_TEXTURE_SIZE` and other GPU limits **before** allocation. Oversized input fails with `DATA_TOO_LARGE`, never a frozen tab or an uncaught GL error (§11, resource exhaustion).
- Domain computation over cells uses loops, not spread.
- Error messages identify the series, not values or token strings (Architecture §15).

## 13. Performance requirements

- §4 and §19 assumption: matrices up to **4096 × 4096** cells per chart. Verified on the performance page scenario this feature adds.
- Hover is O(1) by index arithmetic (§12).
- Visual-only changes (colormap, domain) never re-upload the matrix (§10).
- Beyond `MAX_TEXTURE_SIZE`, matrices are rejected. Tiling is the documented next step (§12), not v1.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Matrix dimension above GPU maximum | `DATA_TOO_LARGE` before allocation. The chart stays interactive |
| Values length ≠ rows × cols, or label count ≠ dimension | `INVALID_DATA` (FEAT-002) |
| WebGL2 unavailable | `WEBGL2_UNAVAILABLE` and fallback (FEAT-007, FEAT-009) |
| Context lost | Paused. Rebuilt from the CPU store on restore |
| Unknown colormap name | FEAT-008's colormap rule |
| Installed on a polar chart | `COORDINATE_CONFLICT` (FEAT-006) |

## 15. Edge cases

- **Non-finite cells** (for example `-Infinity` or `NaN` from causal masks): excluded from the auto domain. How they are displayed is undecided (§20).
- **All values equal:** cells render in one colour without error.
- **1 × N or N × 1 matrices:** render as a single row or column.
- **Non-square matrices** (cross-attention): supported. Rows and columns use their own labels.
- **Duplicate token strings:** allowed. Hover reports indices, so duplicates stay distinguishable.
- **Replacement during hover:** the next hover frame reports values from the new matrix.

## 16. Dependencies

- **First vertical slice (FEAT-010–014)** — hard, per Architecture §21 step 5. Chart types build on the plugin API the slice proved. This feature's criteria use `chartTicks` (FEAT-011: token labels and thinning), `chartZoom`/`chartPan` (FEAT-012) and `chartTooltip` (FEAT-013).
- **FEAT-002** — hard. The `matrix` store.
- **FEAT-007** — hard. GPU capability query for the pre-allocation check, and context-loss recovery.
- **FEAT-008** — hard. Colormaps and LUT textures.
- **FEAT-016** — hard. This feature adds the 4096 × 4096 scenario and owns that criterion.

## 17. Out of scope

- Head and layer navigation controls inside the chart. The host app replaces the matrix (§19).
- Texture tiling for matrices beyond `MAX_TEXTURE_SIZE` (§12 next step).
- A continuous colour-scale legend (colour bar) (§20).
- Computing attention, aggregating heads or normalising rows. The library renders what it is given (AD-013 spirit).
- Log colour scales and non-linear position scales (AD-006).
- Keyboard navigation of cells (accessibility baseline).

## 18. Test scenarios

- Small labelled matrix: cell placement, orientation and labels.
- Auto versus fixed domain; clamping; colormap change with no texture re-upload.
- Hover on edge cells and after zoom.
- Label thinning at several widths and token counts.
- Replace with the same shape and with a different shape; auto domain recomputed.
- Oversized matrix → `DATA_TOO_LARGE` with no freeze; malformed matrix → `INVALID_DATA`.
- Context loss and restore; plugin and series removal release the texture.
- Empty matrix; matrix containing non-finite values.
- 4096 × 4096 performance scenario.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] TSDoc on `attentionHeatmap`, the gl-heatmap renderer and every option
- [ ] Docs page Charts → Attention heatmap with live examples (single client-component file shown as source) and a link to the options table
- [ ] 4096 × 4096 scenario added to the performance page; result recorded
- [ ] Everything created is released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `renderers/` and `charts/` follow the team default (no automated tests unless asked; AD-011). Manual verification through the docs example. Any change in `data/` or `core/` carries unit tests

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| How are non-finite cells (masked positions) drawn: transparent, a dedicated "masked" colour, or the low-end colour? | No | User |
| Row 0 at the top (matrix convention, assumed) or at the bottom (Cartesian convention)? Should it be an option? | No | User |
| Is a continuous colour-scale legend (colour bar) needed in v1? FEAT-025 has the same need; it would be a new decoration plugin | No | User |
| Should a fixed value domain support a diverging colormap centred on a value (for example 0 for attention differences)? | No | User |
| When a replacement matrix is rejected with `DATA_TOO_LARGE`, does the previous matrix stay visible or is the series cleared? | No | User, or implementer with documented behaviour |
| Does the §4 60 fps frame target apply to heatmap pan and zoom? §4 states only the 4096 × 4096 size for heatmaps | No | User / Architect |
| Is more than one matrix series per chart supported (for example several heads side by side)? The spec assumes one | No | User |
