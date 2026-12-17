---
id: FEAT-021
title: Histogram
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-021 — Histogram

## 1. Summary

Adds the `histogram` chart-type plugin. It bins a series' numeric values with the
FEAT-003 bin transform and draws one bar per bin with `gl-rect` (FEAT-019), on a
continuous numeric `x` axis. Bins are computed when the data changes, never on zoom,
so large inputs stay interactive.

## 2. User story

> As an **application developer**, I want to pass raw values to `histogram()` and get
> their distribution, so that end users can see how millions of values are spread
> without my app having to bin them first.

## 3. Context

- **Governing architecture:** §8 (`histogram` → gl-rect + bin, Cartesian, "bins
  computed on data change, not on zoom"), §10 (transform outputs invalidated by input
  revision; appends update bin outputs incrementally where the transform allows), §12
  (bin runs on the main thread in O(n); histogram bins recomputed on data change, not
  on zoom; main-thread transforms are a named ceiling).
- **Uses FEAT-003** (bin): bins (x0, x1, count) with d3-array semantics. The default
  threshold rule is d3-array's (*assumption* recorded in FEAT-003); explicit
  count, thresholds and domain options are available. With fixed thresholds, appends
  update counts incrementally; otherwise the bins are recomputed.
- **Uses FEAT-019's `gl-rect`** to draw bins as rectangles from (x0, 0) to (x1,
  count). Unlike `barChart`, the `x` axis is a continuous linear scale, not an index
  scale.
- **Module:** `chart-gl/src/charts/histogram/`.

## 5. Functional requirements

1. `histogram(options?)` is a Cartesian chart-type plugin on a linear `x` scale.
2. Each series supplies its values as one numeric column. There's no ordering
   requirement (§8: only line, area and bar data must be ascending).
3. The values are binned with FEAT-003. The plugin passes through the bin options
   (count, explicit thresholds, domain). By default, FEAT-003's default threshold rule
   applies.
4. Each bin is drawn as a bar from `x0` to `x1` with height equal to its count, using
   `gl-rect` in the series colour (palette default).
5. Zooming and panning only change the view. They never re-bin (§12).
6. Appending values through the handle updates counts incrementally when thresholds are
   fixed (explicit thresholds, or count plus domain). Otherwise the series is re-binned
   on the next frame. Either way, only changed bin data is uploaded.
7. Changing the bin options re-bins that series.
8. `hitTest(pointer)` returns, for each visible series, the bin whose `[x0, x1)` range
   contains the pointer `x` (binary search over bin edges), with the bin range and
   count.
9. `legendItems()` returns one item per series, with a visibility toggle (uniform only,
   no re-bin and no re-upload).
10. Colour and visibility changes never re-upload bin data (§10). GPU lifecycle, context
    restore and dispose follow FEAT-019 FR 13. The derived bin store is released on
    dispose.

## 6. Acceptance criteria

**Happy path**
- **Given** 1M normally distributed values and default options **When** the chart
  renders **Then** a bell-shaped histogram appears whose bin counts sum to 1,000,000.
- **Given** an explicit bin count option **When** the chart renders **Then** the
  number of bins matches d3-array's behaviour for that count over the data domain.
- **Given** a rendered histogram **When** the end user zooms in on one region **Then**
  the bins keep their edges and counts (no re-binning), and only the view changes.
- **Given** fixed thresholds and values appended through the handle **When** the next
  frame renders **Then** the affected bins' counts increase, and unaffected bins aren't
  re-uploaded.

**Hover and legend**
- **Given** `chartTooltip` **When** the end user hovers over a bin **Then** the tooltip
  shows the bin's range and count.
- **Given** two series and `chartLegend` **When** one is hidden **Then** its bins
  disappear without re-binning.

**Visual-only changes**
- **Given** a histogram **When** the series colour changes **Then** the bins recolour
  with no data upload.

**Empty and loading states**
- **Given** a series with zero values **When** the chart renders **Then** no bins are
  drawn and no error is reported.
- **Given** all values equal **When** the chart renders **Then** the bins follow
  d3-array's output for a zero-width domain, with no error.

**Errors**
- **Given** contradictory bin options (for example thresholds outside the domain)
  **When** they are set **Then** the behaviour follows d3-array, and the development
  build reports `ChartGLError('INVALID_DATA')` only for genuinely invalid input
  (non-numeric thresholds).

**GPU lifecycle**
- **Given** a rendered histogram **When** the context is lost and restored **Then** the
  same bins reappear without re-binning.
- **Given** a mounted histogram **When** it is disposed **Then** all GPU resources and
  the derived bin store are released.

## 7. User experience

End users see bars touching edge to edge across the value range. Hovering over a bin shows
its range and count. Zoom and pan are instant because nothing is recomputed.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/charts/histogram/`: the `histogram` factory, which wires the FEAT-003 bin
  transform to `gl-rect` and implements `hitTest`/`legendItems`.
- Public export `histogram` with TSDoc (bin options documented with their d3-array
  semantics).
- Docs page **Charts / Histogram**: a live example (client-generated Gaussian values), a
  bin-options example, a streaming example with fixed thresholds, an options-table link
  and the runtime API.
- Tests: none automated for `charts/` (AD-011). Bin tests are in FEAT-003.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`histogram(options?)`** — Cartesian chart-type plugin. Configurable: bin count,
  explicit thresholds, domain (all optional, d3-array semantics; defaults documented).
- **Series data:** a `columns` store with one numeric value column (unordered).
- **Contracts:** `hitTest` (bin range and count), `legendItems`.

## 11. Data requirements

Input: `columns` store per series, one Float32 value column. Derived: bins (x0, x1,
count) owned by the bin transform (FEAT-003, §10).

## 12. Security requirements

As FEAT-019 §12. Binning uses loops over the store, never spread arguments (§11).

## 13. Performance requirements

- Bins are computed on data change, not on zoom (§8, §12).
- The §4 1M-bar GPU target applies to `gl-rect` and is verified by FEAT-019's scenario.
  There's no separate rendering criterion here.
- Binning ~10M values on the main thread hits the §12 "main-thread transforms" ceiling.
  No numeric target is set; moving transforms to a Web Worker is the named next step
  (§12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Invalid bin options | Development: `ChartGLError('INVALID_DATA')`; production: d3-array behaviour |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')` |

## 15. Edge cases

- Non-finite values: follows FEAT-003's open question.
- Streaming with an automatic domain: each append can move the bin edges, so the series
  is fully re-binned (FR 6).

## 16. Dependencies

- **FEAT-019** — hard: `gl-rect`.
- **FEAT-003** — hard: the bin transform.
- **FEAT-010 to FEAT-014** — hard, transitively via FEAT-019.

## 17. Out of scope

- Density curves (KDE), cumulative histograms, normalised (probability) heights.
- 2D histograms (a heatmap concern).
- Re-binning on zoom (deliberately excluded by §8).

## 18. Test scenarios

- Gaussian 1M values: shape and count sum.
- Explicit count and explicit thresholds.
- Zoom: bins unchanged.
- Stream with fixed thresholds (incremental) and with automatic thresholds (re-bin).
- Hide/show series; colour change; context loss/restore; dispose.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `histogram` and its options
- [ ] Docs page **Charts / Histogram** with live examples
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP
      on the docs preview
- [ ] No automated tests required for `charts/` (AD-011); verified manually through the
      docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| With several series, are histograms overlaid (semi-transparent, shared bin edges) or grouped side by side within each bin? | No — single-series behaviour is unaffected; multi-series layout is set when answered | User |
| Should bins share edges across series (one threshold set computed over all series) so they can be compared? | No | User |
