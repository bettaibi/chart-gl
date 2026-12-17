---
id: FEAT-003
title: Stack and bin transforms
status: done
implementation:
  frontend: required
  backend: not-required
---

# FEAT-003 — Stack and bin transforms

## 1. Summary

This feature delivers the two pure data transforms the stacked and histogram charts are built on. **Stack** turns several aligned `y` layers into per-layer lower and upper bounds. **Bin** turns a column of values into histogram bins with counts. Both are framework-free and O(n). They recompute only when their input's revision changes, and they update incrementally on append where the maths allows, so a streaming stacked or histogram chart doesn't redo all its work every frame. Both are public building blocks that custom chart types can use too (Architecture §9, Surface).

## 2. User story

> As an **application developer** building a stacked or distribution chart, or my own chart type, I want stacking and binning that keep up with streaming data, so that the GPU draws precomputed bounds and counts rather than the main thread redoing every point on each append.

## 3. Context

- New code: time-chart has no transforms. It lives in `chart-gl/src/transforms/`, which may import `data/` and type-only imports, and must not touch DOM, WebGL, React or `core/` (Architecture §7).
- Governing sections:
  - Architecture §8 — Transform entity: kind and input revision. "Derived stores (stacked, binned) belong to the transform". Chart types by building block.
  - Architecture §10 — derived stores are owned by the transform and recomputed from their inputs' revision. Appends update stack and bin outputs incrementally where the transform allows.
  - Architecture §12 — transforms run on the main thread in O(n); histogram bins are recomputed on data change, not on zoom. Moving transforms to a Web Worker is a named later step.
- Consumers:
  - stack: FEAT-018 stacked area, FEAT-020 stacked bar;
  - bin: FEAT-021 histogram;
  - custom chart types: through the public exports.
  The nucleotide logo's per-position stacking is internal to FEAT-030 and does not use this transform.
- Built on FEAT-002's stores: revision, pending head/tail changes, full-replacement signal.

## 5. Functional requirements

**Stack**

1. The stack transform takes n `y` layers of equal length aligned on one shared `x` sequence. It produces, for each layer, a lower and an upper bound per point, as a derived columns store sharing that `x`.
2. Layers are stacked in the order given.
3. Two offsets are supported:
   - **Zero-based.** Each layer's lower bound is the previous layer's upper bound, starting from 0.
   - **Diverging.** Positive values stack upward from 0, negative values stack downward from 0, independently. This suits mixed-sign data.

   Which offset each stacked chart uses by default is decided by FEAT-018 and FEAT-020.
4. Any layer can be marked excluded. An excluded layer contributes zero thickness: its lower and upper bounds are equal, and the layers above it shift as if it were absent. Stacked charts use this for visibility toggles.
5. Changing the excluded set, the offset or the layer order recomputes the output. Doing so never requires re-reading the input stores' data from the caller.
6. When the input stores receive appended or prepended points, only the new indices are computed, at O(k · layers) for k new points. The output store records them as head/tail additions, so renderers upload only the new range.
7. When the input stores are trimmed, the output is trimmed to match, and records the removal as a head/tail change.
8. When an input store is fully replaced, the output is fully recomputed and reported as a full replacement.
9. Layers of unequal length, or not aligned on the same `x` length, are rejected with `ChartGLError('INVALID_DATA')`.

**Bin**

10. The bin transform takes one numeric column and produces bins as a derived columns store. Each bin carries its lower edge, upper edge and count. Which column a histogram bins is FEAT-021's decision.
11. Binning follows d3-array `bin` semantics: thresholds partition a domain, and values outside the domain are excluded.
    - *Assumption, from d3-array:* when no options are given, the domain is the data extent and thresholds come from Sturges' rule, d3-array's default.
12. Options allow:
    - a requested bin count (d3-array treats it as approximate, because it rounds to nice thresholds);
    - explicit thresholds;
    - an explicit domain.
13. Bins are recomputed when the input's revision changes, never because of zoom or pan. The transform has no dependency on the viewport (Architecture §12, Transforms).
14. With fixed thresholds and a fixed domain, appended values update counts incrementally at O(k) for k new values. Trimmed values decrement counts incrementally likewise.
15. With automatic thresholds or an automatic domain, any data change recomputes all bins at O(n), because new data can move the domain and thresholds.
16. When counts change, the output is reported as a full replacement of the bin store. Bins are few relative to values, so consumers re-upload the bin store, not the values.

**Common**

17. Each transform records the input revision its output was computed from. When asked for output with an unchanged input revision and unchanged options, it returns the existing output without recomputing (Architecture §8, Transform: inputRevision; §10 Caching).
18. Transform output stores are owned by the transform. Disposing the transform releases them (Architecture §8, Relationships).
19. Transforms process per-point data with loops, never spread arguments, and allocate their output based on the input size, checked before allocating (Architecture §11, Resource exhaustion).
20. Diagnostics are development-only. Messages never contain data values (Architecture §11, §15).

## 6. Acceptance criteria

**Stack — happy path**
- **Given** layers A = [1, 2], B = [3, 4] with zero-based offset **When** stacked **Then** A's bounds are [0, 1] and [0, 2], and B's bounds are [1, 4] and [2, 6].
- **Given** layers A = [2, −1], B = [−3, 4] with diverging offset **When** stacked **Then**
  - at index 0, A spans [0, 2] and B spans [−3, 0];
  - at index 1, A spans [−1, 0] and B spans [0, 4].
- **Given** the A/B example with B excluded **When** stacked **Then** B's lower and upper bounds are equal at every index, and A is unchanged.
- **Given** three layers with the middle one excluded **When** stacked zero-based **Then** the top layer's lower bound equals the bottom layer's upper bound.

**Stack — incremental**
- **Given** a stacked output of 1M points, all synced **When** 100 points are appended to every input layer **Then** only those 100 indices are computed, the output reports 100 added at the tail, and its earlier values are unchanged.
- **Given** a stacked output **When** 50 points are trimmed from the head of every input layer **Then** the output reports 50 removed from the head.
- **Given** a stacked output computed at input revision r **When** output is requested again without any input change **Then** no recomputation happens.
- **Given** a stacked output **When** the excluded set changes **Then** the output is recomputed, and its revision increases.

**Bin — happy path**
- **Given** values [1, 2, 2, 3, 9], domain [0, 10] and thresholds [5] **When** binned **Then** there are two bins, [0, 5) with count 4 and [5, 10] with count 1.
- **Given** values and no options **When** binned **Then** the thresholds match what d3-array `bin()` produces for the same values.
- **Given** an explicit domain [0, 10] and a value 15 **When** binned **Then** 15 is not counted in any bin.

**Bin — incremental**
- **Given** fixed thresholds and domain, with bins already computed over 1M values **When** 1,000 values are appended **Then** counts change only by those 1,000 values, without reprocessing the earlier 1M.
- **Given** fixed thresholds and domain **When** 1,000 values are trimmed from the head **Then** the affected bins' counts decrease accordingly.
- **Given** automatic thresholds **When** values are appended **Then** all bins are recomputed over the full data.
- **Given** a bin output **When** the viewport changes, for example a zoom on the consuming chart **Then** the bin transform does no work.

**Validation**
- **Given** stack layers of lengths 100 and 99 **When** stacked **Then** `ChartGLError('INVALID_DATA')` is thrown.
- **Given** bin options with thresholds not in ascending order **When** binned **Then** `ChartGLError('INVALID_DATA')` is thrown.

**Edge cases**
- **Given** zero layers **When** stacked **Then** the output is empty, without error.
- **Given** an empty value column **When** binned with automatic options **Then** the output has no bins, without error.
- **Given** every layer excluded **When** stacked **Then** every bound is 0.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/transforms/`: the stack and bin transforms. Their derived stores reuse FEAT-002's store kinds and change tracking.
- d3-array is added as a dependency if bin semantics are implemented with it. It's one of the permitted D3 submodules (Architecture §6, §11).
- Public exports from `chart-gl/src/index.ts`, as building blocks for custom chart types (Architecture §9, Surface).
- TSDoc on every export, including defaults and the d3-array semantics. The narrative docs for these building blocks belong to FEAT-015's custom-chart-type guide and to the chart pages that use them.
- **Unit tests (Vitest), required by AD-011:**
  - both offsets;
  - exclusion;
  - incremental append, prepend and trim for stack;
  - bin parity with d3-array;
  - incremental counts with fixed thresholds;
  - full recompute with automatic thresholds;
  - revision-based caching;
  - validation.
- **Type tests** for the exported transform input and output types.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

Exports added to the package root. Identifiers are the implementer's call.

| Export | Capability | Defaults |
|---|---|---|
| Stack transform | Aligned `y` layers → per-layer lower/upper derived store. Options: offset (zero-based or diverging), excluded layers, order | Order as given, nothing excluded. The default offset is documented by the implementer; stacked charts set their own |
| Bin transform | Numeric column → bins (lower edge, upper edge, count). Options: count, thresholds, domain | Data extent and Sturges thresholds (d3-array default) |

Both transforms expose their output as stores with revision and head/tail change tracking (FEAT-002), and can be disposed.

## 11. Data requirements

- Inputs are FEAT-002 columns stores. Outputs are derived columns stores owned by the transform (Architecture §8, §10).
- Stack output: one lower and one upper column per layer, sharing the input `x`.
- Bin output: lower edge, upper edge and count per bin. Whether a midpoint column is also provided is the implementer's call.

## 12. Security requirements

- Loops, not spread arguments, over per-point data. Output size is computed from the input and checked before allocation (Architecture §11, Resource exhaustion).
- Error messages identify the transform and the offending input, never data values (Architecture §15).

## 13. Performance requirements

- O(n) full computation on the main thread (Architecture §12). Binning or stacking about 10M values blocking for a noticeable fraction of a second is an accepted v1 ceiling; moving to a Web Worker is the named next step (Architecture §12, Ceilings).
- Appending k points costs O(k · layers) for stack, and O(k) for bin with fixed thresholds (Architecture §4 Streaming, §10).
- Bins never recompute on zoom (Architecture §12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Stack layers of unequal length | `ChartGLError('INVALID_DATA')` |
| Bin thresholds not ascending, or an inverted domain | `ChartGLError('INVALID_DATA')` |
| Input store disposed while the transform is alive | The transform's output is cleared, or the transform reports the input as gone. It never reads freed data |

## 15. Edge cases

- Zero layers, every layer excluded, and empty inputs are valid and produce empty or zero output.
- A full replacement of an input store between frames triggers a full recompute, never an incremental append.
- Prepends to stacked inputs are handled like appends at the head.
- Non-finite values (`NaN`, `±Infinity`) in inputs: see open question.

## 16. Dependencies

- **FEAT-002** — hard. Transforms consume and produce FEAT-002 stores, and rely on their revision and head/tail change tracking.

## 17. Out of scope

- Rendering stacked layers or bins (FEAT-018, FEAT-020, FEAT-021).
- How hiding a series in a stacked chart is presented (re-stack versus leaving a gap), and each chart's default offset. Those are decided in FEAT-018 and FEAT-020. This feature only provides the exclusion and offset capabilities.
- The nucleotide logo's per-position stacking (FEAT-030).
- Running transforms in a Web Worker (Architecture §12 Ceilings, later).
- Smoothing, cumulative histograms, kernel density and other transforms not named in Architecture §8.

## 18. Test scenarios

- Zero-based and diverging stacks on positive, negative and mixed-sign data.
- Exclusion of the first, middle, last and all layers.
- Incremental append, prepend and trim on stacked output, checking that only new indices change and that head/tail changes are reported.
- Bin parity with d3-array for default, count, thresholds and domain options.
- Incremental counts on append and trim with fixed thresholds. Full recompute with automatic options.
- A cached output is returned unchanged for an unchanged input revision.
- Validation errors for unequal layers and bad thresholds.

## 19. Definition of done

- [ ] Functional requirements 1–20 implemented
- [ ] Acceptance criteria all satisfied
- [ ] Unit tests and type tests written and passing in CI (AD-011)
- [ ] TSDoc on every export, with defaults and d3-array semantics stated
- [ ] Lint (boundaries §7) and typecheck pass; `transforms/` imports nothing beyond `data/` and permitted D3 modules
- [ ] No unconditional console output; no data values in errors

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| How are non-finite values treated? Stack: treat as 0, or propagate `NaN` to that index and the layers above? Bin: d3-array ignores `NaN`, but `±Infinity` with an automatic domain gives an infinite extent | No. The implementer documents the chosen behaviour and flags it in `docs/features/things-to-flag.md` | User decision before FEAT-018 and FEAT-021 ship |
| The default offset for the transform itself (zero-based or diverging), independent of what the stacked charts choose | No | Implementer, documented. Charts override it |
