---
id: FEAT-020
title: Stacked bar chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-020 — Stacked bar chart

## 1. Summary

Adds the `stackedBarChart` chart-type plugin. It stacks several series' values
per category with the FEAT-003 stack transform and draws each segment with the
`gl-rect` renderer from FEAT-019. Use it to show how parts make up a total per
category.

## 2. User story

> As an **application developer**, I want `stackedBarChart()` to stack my series per
> category, so that end users can compare both the totals and each part's
> contribution.

## 3. Context

- **Governing architecture:** §8 (`stackedBarChart` → gl-rect + stack, Cartesian),
  §10 (derived stores owned by the transform, recomputed by input revision,
  incremental on append), AD-006 (index scale for categories).
- **Extends FEAT-019.** Category layout, index scale and labels, padding, visible-range
  drawing, streaming, GPU lifecycle, palette defaults and theming behave as in
  `barChart`. This spec covers only what stacking changes: segments are stacked
  vertically in one bar per category instead of being grouped side by side.
- **Uses FEAT-003** for the stack (offsets "zero-based" and "diverging", layer
  exclusion).
- **Module:** `chart-gl/src/charts/stacked-bar-chart/`.

## 5. Functional requirements

1. `stackedBarChart(options?)` is a Cartesian chart-type plugin on the `index` `x`
   scale, with category labels exactly as in FEAT-019 FR 1, 2 and 6.
2. Each category shows one bar whose segments are the visible series' values, stacked
   in series order (first series at the bottom), using the FEAT-003 stack offset
   chosen by option.
3. Each segment is drawn with `gl-rect` from the stacked lower/upper bounds, in its
   series colour.
4. The stacked bounds are recomputed when inputs change revision. Appended categories
   are stacked and uploaded incrementally (§10).
5. `hitTest(pointer)` returns, for the category under the pointer, each visible series'
   segment with its own value and the stacked upper bound (for the total).
6. `legendItems()` returns one item per series with a visibility toggle. Hiding a
   series follows the restack decision (§20) and never re-uploads input data.
7. Validation, GPU lifecycle and dispose follow FEAT-019 FR 13 and 15. The derived
   stacked store is also released on dispose.

## 6. Acceptance criteria

**Happy path**
- **Given** three series of positive values over 8 categories **When** the chart
  renders **Then** each category shows one bar of three contiguous segments in series
  order, whose top equals the sum of the three values.
- **Given** `chartTooltip` **When** the end user hovers over a category **Then** the
  tooltip shows each series' value and the category total.
- **Given** categories appended through the handle **When** the chart streams **Then**
  the new stacked bars appear and earlier bars aren't re-uploaded.

**Visual-only changes**
- **Given** a stacked bar chart **When** one series' colour changes **Then** only its
  segments recolour, with no data upload.

**Legend and visibility**
- **Given** `chartLegend` **When** the end user hides the bottom series **Then** the
  chart follows the agreed restack behaviour (§20), and the hidden series returns no
  hits.

**Empty and loading states**
- **Given** categories but no series **When** the chart renders **Then** labels show,
  no bars appear, and no error is reported.

**Errors**
- **Given** a series whose value count differs from the category count **When** it is
  set **Then** `ChartGLError('INVALID_DATA')` names it.

**GPU lifecycle**
- **Given** a rendered stacked bar chart **When** the context is lost and restored
  **Then** the same stacked bars reappear.
- **Given** a mounted stacked bar chart **When** it is disposed **Then** all GPU
  resources, including the derived bounds, are released.

## 7. User experience

As FEAT-019, with one segmented bar per category.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/charts/stacked-bar-chart/`: the `stackedBarChart` factory, which wires
  the FEAT-003 stack into `gl-rect` and implements `hitTest`/`legendItems` and
  visibility per the restack answer.
- Public export `stackedBarChart` with TSDoc.
- Docs page **Charts / Stacked bar chart**: a live example, an options-table link and
  the runtime API. Link to the bar chart page for the shared options.
- Tests: none automated for `charts/` (AD-011). Stack tests are in FEAT-003.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`stackedBarChart(options?)`** — Cartesian chart-type plugin. Configurable: category
  labels and padding (as `barChart`), and stack offset "zero-based" or "diverging"
  (default: §20).
- **Contracts:** `hitTest` (with segment value and stacked upper bound), `legendItems`.

## 11. Data requirements

As FEAT-019, plus the derived per-series lower/upper bounds owned by the stack transform.

## 12. Security requirements

As FEAT-019 §12.

## 13. Performance requirements

The §4 1M-bar target is verified on `gl-rect` by FEAT-019's scenario. Stacking is O(n)
on the main thread, incremental on append (§12). No separate criterion here.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Value count ≠ category count | `ChartGLError('INVALID_DATA')` |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')` |

## 15. Edge cases

- Mixed-sign values: the result depends on the offset (§20).
- All series hidden: labels only, no bars.

## 16. Dependencies

- **FEAT-019** — hard: `gl-rect`, index layout and labels.
- **FEAT-003** — hard: the stack transform.
- **FEAT-010 to FEAT-014** — hard, transitively via FEAT-019.

## 17. Out of scope

- Percentage (100%) stacked bars.
- Horizontal orientation (see the FEAT-019 open question).
- Mixing stacked and grouped series in one chart.

## 18. Test scenarios

- Positive stacks: totals are correct and segments are contiguous.
- Mixed signs under each offset.
- Hide/show via the legend: the agreed rule, no input upload.
- Stream categories; context loss/restore; dispose.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `stackedBarChart` and its options
- [ ] Docs page **Charts / Stacked bar chart** with a live example
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP
      on the docs preview
- [ ] No automated tests required for `charts/` (AD-011); verified manually through the
      docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| When a series is hidden, do the segments above it drop down (restack) or keep their positions? | No — implement restack-capable visibility; the default is set when answered | User (same question as FEAT-018; answer once for both) |
| Default stack offset for mixed-sign data: "zero-based" or "diverging"? | No | User (same question as FEAT-018) |
