---
id: FEAT-018
title: Stacked area chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-018 — Stacked area chart

## 1. Summary

Adds the `stackedAreaChart` chart-type plugin, which stacks several `y` columns
that share one `x` column and draws each layer as a filled band with the
`gl-area` renderer (FEAT-017). It reuses the stack transform (FEAT-003). Use it
to show how parts add up to a total over time.

## 2. User story

> As an **application developer**, I want to pass several series that share an
> `x` axis to `stackedAreaChart()`, so that end users can see each part's
> contribution and the running total in one chart.

## 3. Context

- **Governing architecture:** §8 (`stackedAreaChart` → gl-area + stack,
  Cartesian, "shared-x columns"; `columns` store with one shared `x` and several
  `y` columns), §10 (derived stores are owned by the transform and recomputed from
  input revision; appends update stack outputs incrementally where the transform
  allows), §12 (stack runs on the main thread in O(n)).
- **Extends FEAT-017.** Rendering, streaming, visible-range drawing, GPU
  lifecycle, palette defaults and theming all behave as specified for `areaChart`.
  This spec covers only what stacking adds.
- **Uses FEAT-003** (stack transform): shared-x layers produce per-layer lower and
  upper bounds; it can exclude layers and offers "zero-based" and "diverging"
  offsets. This chart decides how it uses those options (§20).
- **Module:** `chart-gl/src/charts/stacked-area-chart/`.

## 5. Functional requirements

1. `stackedAreaChart(options?)` is a Cartesian chart-type plugin.
2. Its data is a `columns` store with one ascending `x` column and two or more
   `y` columns (one per layer). Each layer is a series as far as the legend,
   tooltip and visibility are concerned (§8, "Series vs DataStore").
3. Layers are stacked in a defined order: the order in which they're supplied,
   first layer at the bottom. Each layer is drawn as a filled band between its
   lower and upper stacked bounds, using `gl-area`.
4. The stacked bounds come from the FEAT-003 stack transform and are recomputed
   when the input store's revision changes. On append, prepend or trim the stack is
   updated incrementally for the changed range only, and only that range of the
   derived bounds is uploaded (§4 Streaming, §10).
5. `hitTest(pointer)` returns, for each visible layer, the point nearest the
   pointer in `x` (binary search). Each hit carries the layer's own value and its
   stacked upper bound, so the tooltip can show both the value and the cumulative
   total.
6. `legendItems()` returns one item per layer, with a toggle for that layer's
   visibility.
7. Hiding a layer changes the picture according to the answer to the restack
   question (§20). Whatever the answer, the input columns are never re-uploaded. If
   the answer is "restack", only the derived bounds are recomputed and re-uploaded.
8. Colour, name and fill-opacity changes behave as in FEAT-017 FR 7: no data
   re-upload.
9. Validation: fewer than one `y` column, or `y` columns whose length differs from
   `x`, are rejected with `ChartGLError('INVALID_DATA')`.
10. Context-loss rebuild and dispose behave as in FEAT-017 FR 11–12. The derived
    stacked store is also released on dispose.

## 6. Acceptance criteria

**Happy path**
- **Given** three layers of positive values sharing `x` **When** the chart renders
  **Then** layer 1 fills from 0 to its values, layer 2 sits directly on top of layer
  1, and layer 3 on top of layer 2, with no gaps or overlaps between bands.
- **Given** `chartTooltip` installed **When** the end user hovers at some `x` **Then**
  the tooltip shows each visible layer's own value and the stacked total at that
  point.
- **Given** a stacked chart receiving appended rows through the handle **When** it
  streams in `follow` mode **Then** the new rows appear stacked correctly at the
  right edge, and earlier rows are not re-uploaded.

**Visual-only changes**
- **Given** a stacked chart **When** a layer's colour is changed **Then** only that
  band's colour changes on the next frame, with no data re-upload.

**Legend and visibility**
- **Given** `chartLegend` installed **When** the end user hides the middle layer
  **Then** the chart reflects the agreed restack behaviour (§20), the hidden layer
  returns no hits, and its legend item shows it as hidden.

**Empty and loading states**
- **Given** no data store set **When** the chart mounts **Then** an empty plot renders
  without error.
- **Given** layers with zero rows **When** the chart renders **Then** nothing is drawn
  and no error is reported.

**Errors**
- **Given** a `y` column shorter than `x` **When** the data is set **Then**
  `ChartGLError('INVALID_DATA')` is reported.

**GPU lifecycle**
- **Given** a rendered stacked chart **When** the context is lost and restored
  **Then** the same stacked picture returns without host-app action.
- **Given** a mounted stacked chart **When** it is disposed **Then** all GPU
  resources, including those for the derived bounds, are released.

## 7. User experience

Same as FEAT-017, with layered bands. Hovering shows each layer's value and the total,
and the legend toggles layers.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/charts/stacked-area-chart/`: the `stackedAreaChart` factory, wiring
  the FEAT-003 stack transform's derived bounds into `gl-area`, plus `hitTest`,
  `legendItems`, and visibility handling per the restack answer.
- Public export `stackedAreaChart` with TSDoc.
- Docs page **Charts / Stacked area chart**: a live example (three generated layers),
  a streaming example, an options-table link and the runtime API. Reference the area
  chart page for the shared options.
- Tests: none automated for `charts/` (AD-011). The stack transform's tests belong to
  FEAT-003.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`stackedAreaChart(options?)`** — Cartesian chart-type plugin. Configurable:
  - stack offset, "zero-based" or "diverging" (default: open question, §20);
  - fill opacity (as `areaChart`).
- **Data:** one `columns` store with a shared `x` and one `y` column per layer.
  Layer identity (id, name, colour) comes from the series definitions. How layers map
  to series and columns is the implementer's call within §8, and must be documented.
- **Contracts:** `hitTest` (hits include the layer value and the stacked upper bound),
  `legendItems`.

## 11. Data requirements

Input: `columns` store, `x` ascending Float64 and `y` columns Float32 of equal length.
Derived: per-layer lower/upper bounds owned by the stack transform (FEAT-003, §10).

## 12. Security requirements

As FEAT-017 §12. No strings are inserted into the DOM by this plugin.

## 13. Performance requirements

- Stacking is O(n) on the main thread (§12); appends restack only the appended range.
- The §4 10M-point area target is checked through the area scenario that FEAT-017 adds
  to the performance page. Multi-layer stacking at that scale is subject to the §12
  "main-thread transforms" ceiling. No separate target is set here.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Column length mismatch / non-ascending `x` | `ChartGLError('INVALID_DATA')` |
| Negative values with the zero-based offset | Drawn per the offset rule (FEAT-003); no error |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')` per FEAT-007 |

## 15. Edge cases

- Mixed positive and negative values: the result depends on the offset (§20).
- Hiding every layer: an empty plot, no error.
- Non-finite values: follows FEAT-003's open question.

## 16. Dependencies

- **FEAT-017** — hard; provides `gl-area` and the area chart behaviour this extends.
- **FEAT-003** — hard; the stack transform.
- **FEAT-010 to FEAT-014** — hard, transitively via FEAT-017 (docs and hover/legend
  criteria use the slice's plugins).

## 17. Out of scope

- Percentage (100%) stacking ("expand" offset): not in §8; would be a new offset in
  FEAT-003.
- Streamgraph (wiggle) offsets.
- Layer reordering by the end user.

## 18. Test scenarios

- Three positive layers: the bands are contiguous.
- Mixed-sign layers under each offset option.
- Hide and show each layer via the legend: the picture follows the agreed rule and the
  inputs aren't re-uploaded.
- Stream rows: an incremental restack, with correct totals in the tooltip.
- Context loss/restore and dispose, as FEAT-017.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `stackedAreaChart` and its options
- [ ] Docs page **Charts / Stacked area chart** with live examples
- [ ] Lint and typecheck pass; everything is released on dispose; works under the team
      CSP on the docs preview
- [ ] No automated tests required for `charts/` (AD-011); verified manually through the
      docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| When a layer is hidden, do the layers above it drop down (restack, recomputing derived bounds) or keep their positions, leaving a gap? Recharts restacks. | No — implement restack-capable visibility; the default behaviour is set when answered. A criterion in §6 depends on it. | User |
| Default stack offset for mixed-sign data: "zero-based" or "diverging" (negatives stack downward from zero)? | No — both are offered by FEAT-003; only the default changes | User (also asked in FEAT-020; answer once for both) |
