---
id: FEAT-002
title: Columnar data stores
status: done
implementation:
  frontend: required
  backend: not-required
---

# FEAT-002 — Columnar data stores

## 1. Summary

This feature delivers the data layer every chart draws from: `columns`, `matrix` and `records` stores. They hold millions of points in typed arrays, adopt the caller's arrays without copying, and grow cheaply as live data streams in. They track exactly what changed at the head and tail since the last sync, so a frame uploads only new or removed ranges. The feature replaces time-chart's `{x, y}` object arrays (AD-002), which can't meet the 10M-point target or express the extra columns the new chart types need. It also introduces `ChartGLError`, the library's single error type.

## 2. User story

> As an **application developer**, I want to hand the chart my typed arrays, and later append or trim them, without the library copying them or re-processing everything, so that charts over millions of points load fast and stream live data at the cost of only the new points.

## 3. Context

- This is a **rewrite** of legacy code, keeping its bookkeeping idea (Architecture §7 extraction map):
  - `time-chart/chart/src/core/dataPointsBuffer.ts`: an `Array` subclass of `{x, y}` objects. It tracks `pushed_front`, `pushed_back`, `poped_front` and `poped_back` counters, reset by `_synced()`, and throws `RangeError` on insertion or deletion in the middle of synced data. Those delta semantics carry over, over typed arrays.
  - `time-chart/chart/src/utils.ts`: `domainSearch`, a lower-bound search over ordered x, moves to `data/`.
  - `time-chart/chart/src/core/renderModel.ts`: `calcMinMaxY`, a looped min/max over an index range. Its looped approach carries over.
  - `time-chart/chart/src/options.ts`: `baseTime` (manual x origin) is dropped and becomes the automatic x origin (Architecture §7, §10 Precision).
- Governing sections:
  - Architecture §8 — store kinds, `columns` / `matrix` / `records`, Series vs DataStore.
  - Architecture §10 — authority, ownership of caller arrays, growth and streaming, precision, per-point metadata.
  - Architecture §9 — Validation and Errors.
  - Architecture §11 — Resource exhaustion: loops, not spread.
  - Architecture §15 — never log data values.
  - AD-002.
- This code lives in `chart-gl/src/data/`. That module may not import DOM APIs, WebGL, React or `core/` (Architecture §7).
- **Note for the Architect:** Architecture §21 lists `ChartGLError` under the Core area, but `data/` must throw it and may not import `core/`. This feature therefore introduces the class somewhere both `data/` and `core/` can import within the §7 rules. Where exactly is the implementer's call.

## 5. Functional requirements

**Columns store**

1. An application developer can create a `columns` store from:
   - an `x` column (Float64);
   - one or more `y` columns (Float32). Several `y` columns can share one `x`, which is how stacked charts supply data (Architecture §8);
   - optional extra columns: `y0` baseline, `category` index, `size`, and `color` value.

   The element types of the extra columns are the implementer's call and must be documented in TSDoc.
2. Typed arrays of the declared element type are adopted by reference, not copied. Loading 10M points creates no second copy (Architecture §10, Ownership).
3. The TSDoc and docs state that the caller must not mutate an adopted array in place afterwards, and that all mutation goes through the store API (Architecture §10).
4. Plain `{x, y}[]` input is accepted through an adapter that copies into typed columns once (AD-002).
   - *Assumption:* numeric input of any other type (a `number[]`, or a typed array of a different element type) is also copied once into the declared type rather than rejected.
5. A columns store can be marked *ordered*, meaning its `x` must be non-decreasing. The chart type that consumes it decides whether order is required: line, area and bar data are ordered; scatter data is not (Architecture §8).
   - *Assumption:* consecutive equal `x` values are allowed ("non-decreasing" rather than strictly ascending), as the legacy code imposed no strictness.

**Validation**

6. Structural checks run in every build:
   - all columns of a store have equal length;
   - required columns are present;
   - an appended or prepended batch has the same set of columns as the store, with equal lengths;
   - for an ordered store, an appended batch's first `x` is not below the store's last `x`, and a prepended batch's last `x` is not above the store's first `x` (an O(1) boundary check).
7. Per-point checks run only in development builds, guarded by `process.env.NODE_ENV !== 'production'`, and are skipped in production (Architecture §9, Validation). They cover:
   - `x` non-decreasing across a whole ordered store or batch, where `NaN` fails;
   - a matrix's values length equals rows × columns.
8. Every validation failure raises `ChartGLError` with code `INVALID_DATA`. The message identifies the store and column or batch, never the data values (Architecture §15).

**Growth and streaming**

9. A columns store supports append, prepend and trimming of either end (Architecture §10, Growth). How trimming is expressed — by count, or up to an `x` threshold — is the implementer's call and is documented.
10. Capacity grows with amortized doubling, so appending n points over many calls costs amortized O(n) copying. The first growth of an adopted array copies it into a store-owned buffer. From then on the store no longer references the caller's array.
11. Insertion or deletion in the middle of a store is rejected with `INVALID_DATA`, as time-chart did with `RangeError`. The caller replaces the store instead (Architecture §10).

**Change tracking**

12. Since the last acknowledged sync, a store reports its pending changes:
    - points added at the head;
    - points added at the tail;
    - points removed from the head of already-synced data;
    - points removed from the tail of already-synced data.

    These are the legacy `pushed_front`, `pushed_back`, `poped_front` and `poped_back` semantics. Acknowledging a sync resets them to zero.
13. Removing points that were added since the last sync reduces the pending-add count instead of counting as a removal of synced data. This matches `dataPointsBuffer.ts`'s `pop`/`shift` logic, so append-then-trim within one frame uploads only what survives.
14. Each store has a revision number that increases on every data mutation: append, prepend, trim, or full replacement of its contents. Caches and transforms use it to tell whether their input changed (Architecture §10, Caching).
15. Replacing a store's contents wholesale is reported as a full replacement, so consumers re-sync that store entirely rather than applying deltas.

**Precision**

16. A columns store chooses an `x` origin when its data is loaded: at creation or full replacement. It exposes `x` values relative to that origin for Float32 GPU upload, which generalizes time-chart's manual `baseTime` (Architecture §10, Precision).
17. In v1 the origin stays fixed across appends and prepends. Re-origining is the named later step (Architecture §12 Ceilings, open question below).
18. Integer-spaced `x` values within 2²⁴ units of the origin produce distinct, exactly represented Float32 relative values. For example, epoch-millisecond timestamps at 1 ms spacing within about 4.6 hours of the origin.

**Matrix store**

19. An application developer can create a `matrix` store from:
    - a row-major Float32 grid with a row count and a column count;
    - optional row labels and column labels (strings).

    Label array lengths must equal the row and column counts (Architecture §8).
20. A matrix store can be replaced wholesale, as when the host app switches attention head or layer (Architecture §19). Replacement increases its revision.
21. Checking a matrix's size against `MAX_TEXTURE_SIZE` needs WebGL, so it is not this feature's job. It belongs to the GPU layer and the heatmap renderer (FEAT-007, FEAT-027).

**Records store**

22. An application developer can create a `records` store from a small array of `{ label, value }` items (pie) or `{ label, values }` items (radar). It's the only store kind that holds per-item JavaScript objects (Architecture §8).
23. A records store is replaced wholesale. Replacement increases its revision. It has no append or prepend.

**Queries**

24. For an ordered store, the visible index range for an `x` domain can be found by a lower-bound search with worst-case O(log n) comparisons (Architecture §12, Hit-testing).
    - The legacy `domainSearch` is an interpolation search, which degrades towards O(n) on strongly non-uniform `x`. The worst-case bound must hold.
25. The minimum and maximum of a column over an index range can be computed with loops, never spread arguments (Architecture §11, Resource exhaustion). `NaN` values are ignored, matching the legacy `calcMinMaxY`.

**Errors and diagnostics**

26. `ChartGLError` is a single error class with a string `code` (Architecture §9, Errors). This feature defines the class and the `INVALID_DATA` code. Later features add their own codes.
27. The library writes nothing to the console from this module outside development-only diagnostics (Architecture §11, Build hygiene).

## 6. Acceptance criteria

**Happy path**
- **Given** a `Float64Array` of 10M `x` values and a `Float32Array` of 10M `y` values **When** a columns store is created from them **Then** the store's `x` and `y` columns are the same array objects passed in (identity check), and no copy is made.
- **Given** `[{x: 1, y: 2}, {x: 2, y: 3}]` **When** passed through the `{x, y}` adapter **Then** the result is a columns store whose `x` is a Float64 column `[1, 2]` and whose `y` is a Float32 column `[2, 3]`.
- **Given** one `x` column and three `y` columns of equal length **When** a columns store is created **Then** all three `y` columns are readable against the shared `x`.
- **Given** a store with 1,000 points, all synced **When** 10 points are appended **Then** the pending changes report 10 added at the tail and nothing else.
- **Given** a store with 1,000 synced points **When** 5 points are trimmed from the head **Then** the pending changes report 5 removed from the head of synced data.
- **Given** a store with pending changes **When** a sync is acknowledged **Then** all four pending counts read zero.
- **Given** a store **When** it's appended to, prepended to, trimmed or replaced **Then** its revision is higher than before each operation.
- **Given** a store **When** its contents are fully replaced **Then** it reports a full replacement, not deltas.
- **Given** an ordered store of `x = [0..999]` **When** the visible index range for domain `[100.5, 200]` is requested **Then** it identifies indices 101 through 200 inclusive, the points whose `x` lies within the domain. Callers that draw one extra point on each side, as the legacy line chart did, extend it themselves.
- **Given** a matrix of 3 rows × 4 columns with 3 row labels and 4 column labels **When** a matrix store is created **Then** cell (row 2, column 3) reads the value at row-major offset 11.
- **Given** five `{label, value}` items **When** a records store is created **Then** it exposes the five items in order.

**Streaming bookkeeping**
- **Given** a synced store **When** 10 points are appended and then 4 are trimmed from the tail before the next sync **Then** the pending changes report 6 added at the tail and 0 removed from the tail.
- **Given** a synced store **When** 3 points are prepended and then 3 are trimmed from the head before the next sync **Then** the pending changes report nothing added or removed at the head.
- **Given** a store created from an adopted array with no spare capacity **When** points are appended repeatedly **Then** the number of reallocations grows logarithmically with the number of points appended, not linearly.

**Precision**
- **Given** `x` values that are epoch milliseconds near 1.7 × 10¹² at 1 ms spacing **When** the store exposes origin-relative values **Then** the first 100,000 relative values are distinct, exactly representable in Float32, and in the same order as the input.
- **Given** a store whose origin was chosen at load **When** later points are appended **Then** the origin is unchanged.

**Validation**
- **Given** an `x` column of length 100 and a `y` column of length 99 **When** a columns store is created **Then** `ChartGLError` with code `INVALID_DATA` is thrown, in development and production builds alike.
- **Given** an ordered store whose last `x` is 50 **When** a batch starting at `x = 40` is appended **Then** `ChartGLError('INVALID_DATA')` is thrown, and the store is unchanged.
- **Given** a development build and an ordered store **When** `x = [1, 3, 2]` is supplied **Then** `ChartGLError('INVALID_DATA')` is thrown with a message naming the store/column, not the values.
- **Given** a production build and an ordered store **When** `x = [1, 3, 2]` is supplied **Then** no per-point check runs and no error is thrown.
- **Given** a scatter (unordered) store **When** non-monotonic `x` is supplied **Then** it's accepted.
- **Given** a store **When** an operation tries to insert or delete in the middle **Then** `ChartGLError('INVALID_DATA')` is thrown, and the store and its pending changes are unchanged.
- **Given** a matrix of 3 × 4 with only 3 column labels **When** a matrix store is created **Then** `ChartGLError('INVALID_DATA')` is thrown.
- **Given** an appended batch missing one of the store's `y` columns **When** it's appended **Then** `ChartGLError('INVALID_DATA')` is thrown.

**Edge cases**
- **Given** an empty columns store **When** the visible range for any domain is requested **Then** an empty range is returned, without error.
- **Given** a column over 5M points that includes `NaN` values **When** its min and max are computed over the whole range **Then** `NaN`s are ignored, and the computation completes without a stack overflow.
- **Given** an ordered store with strongly non-uniform `x` (for example exponentially spaced) **When** visible ranges are searched **Then** each search performs at most O(log n) comparisons. This can be observed in a unit test by counting comparisons.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/data/`:
  - the three store kinds;
  - the `{x, y}` adapter;
  - growth, append, prepend and trim;
  - pending-change bookkeeping and sync acknowledgement;
  - revision tracking;
  - origin and relative-value exposure;
  - the visible-range search;
  - looped range min/max;
  - validation (structural checks always, per-point checks in development only).
- `ChartGLError` with code `INVALID_DATA`, placed where both `data/` and `core/` can import it without breaking the Architecture §7 import rules.
- Public exports from `chart-gl/src/index.ts`: the store constructors, the adapter, `ChartGLError`, and the store read types custom chart types need (Architecture §9, Surface).
- TSDoc on every export. It states the adopt-by-reference rule, the ordered-store rule, and every option's default. The narrative "Series and stores" Concepts page is owned by FEAT-015.
- **Unit tests (Vitest), required by AD-011:**
  - store creation and adoption identity;
  - adapter copying;
  - growth and reallocation count;
  - every pending-change transition, including the legacy append-then-trim and prepend-then-shift cases;
  - mid-store rejection;
  - revision;
  - origin and precision;
  - each validation rule in development and production mode;
  - matrix and records validation;
  - visible-range search, including worst-case comparison counts;
  - range min/max with `NaN`s.
- **Type tests (`expectTypeOf`)** for the store constructors' input and output types.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

Exports added to the package root. Identifiers are the implementer's call unless noted.

| Export | Capability | Defaults |
|---|---|---|
| Columns store constructor | Builds a store from `x`, one or more `y`, and optional extra columns. Can be marked ordered | Not ordered unless marked. Origin chosen automatically at load |
| `{x, y}[]` adapter | Copies object arrays into a columns store once | — |
| Matrix store constructor | Builds a store from a row-major Float32 grid, row and column counts, and optional labels | Labels absent |
| Records store constructor | Builds a store from `{label, value}` or `{label, values}` items | — |
| Store read types | Read access to columns, length, revision, pending changes, origin-relative `x` | — |
| `ChartGLError` | Error class with a string `code`. This feature defines `INVALID_DATA` | — |

Store mutation from host apps normally goes through the chart's series API (FEAT-004, exposed on the handle by FEAT-009). Whether stores also expose public mutation methods directly is the implementer's call. The behaviour above must hold either way.

Whether the visible-range search is a public export for custom chart types or stays internal to built-in modules is an open question.

## 11. Data requirements

- Store kinds and fields are as in Architecture §8. Typed arrays: `x` Float64, `y` Float32, matrix Float32. The extra columns' element types are documented by the implementer.
- No persistence. Everything is in memory and owned by the chart for its lifetime (Architecture §10).
- CPU stores are the source of truth. GPU resources are caches rebuilt from them (Architecture §10, Authority). This feature therefore must not discard data that a later GPU rebuild needs.

## 12. Security requirements

- Error messages and diagnostics identify the store and column, never data values or labels (Architecture §15). Series data can be sensitive in the host app.
- Code paths over per-point data use loops, never spread arguments, so large inputs can't overflow the call stack (Architecture §11, Resource exhaustion).
- Labels (matrix row/column labels, record labels) are stored as plain strings. Rendering them as text only is the job of the consumers that display them.
- No unconditional console output (Architecture §11).

## 13. Performance requirements

- Adoption is O(1) in data size. No copy of adopted typed arrays (Architecture §10).
- Appending k points costs O(k) amortized CPU work. Pending changes let the frame upload only the new range (Architecture §4, Streaming).
- The visible-range search is O(log n) worst case (Architecture §12).
- The store layer must hold 10M points per chart (Architecture §4) without per-point JavaScript objects, except in `records` stores.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Column length mismatch | `ChartGLError('INVALID_DATA')` in every build. Store not created |
| Out-of-order batch boundary on an ordered store | `ChartGLError('INVALID_DATA')` in every build. Store unchanged |
| Non-monotonic `x` inside an ordered store or batch | Development: `ChartGLError('INVALID_DATA')`. Production: not checked |
| Mid-store insertion or deletion | `ChartGLError('INVALID_DATA')`. Store and pending changes unchanged |
| Matrix shape or label-count mismatch | `ChartGLError('INVALID_DATA')` |
| Caller mutates an adopted array in place | Unsupported and documented. Behaviour undefined; no detection required |

## 15. Edge cases

- **Empty stores** are valid: zero length, and an empty visible range.
- **A single-point ordered store** is valid, and every search returns a correct one-element or empty range.
- **Several `y` columns sharing one `x`:** trimming or appending affects all columns together, so lengths stay equal.
- **A full replacement while deltas are pending** discards them, and consumers see a full replacement.
- **Trimming more points than the store holds** empties the store without error. *Assumption:* clamping rather than throwing.

## 16. Dependencies

- **FEAT-001** — hard. The workspace, the `data/` module folder, the lint boundaries that keep `data/` free of DOM/WebGL/React/`core/`, and Vitest must exist first.

## 17. Out of scope

- Stack and bin transforms and their derived stores (FEAT-003).
- Series identity (name, colour, visibility), the series registry, and the frame that acknowledges syncs (FEAT-004).
- GPU upload, `MAX_TEXTURE_SIZE` checks, and `DATA_TOO_LARGE` (FEAT-007 and the renderer features).
- Re-origining `x` on deep zoom (Architecture §12 Ceilings, a named later step).
- An Apache Arrow adapter (AD-002, possible later).
- Per-point metadata (labels, IDs). These are looked up by index through caller callbacks owned by the tooltip feature (FEAT-013).

## 18. Test scenarios

- Adoption identity, and no copy, for 10M-point columns.
- Adapter round trip from `{x, y}[]`.
- Every pending-change transition: append, prepend, trim head, trim tail, append-then-trim-tail, prepend-then-trim-head, trim synced data, acknowledge.
- Revision increases on each mutation kind.
- Rejection of mid-store mutation, with the store unchanged.
- Each validation rule, in development and production modes.
- Origin-relative precision for epoch-millisecond inputs.
- Visible-range search on uniform, duplicate-`x` and exponentially spaced inputs, and empty stores.
- Range min/max on large columns with `NaN`s.
- Matrix and records creation and validation.

## 19. Definition of done

- [ ] Functional requirements 1–27 implemented
- [ ] Acceptance criteria all satisfied
- [ ] Unit tests and type tests written and passing in CI (AD-011)
- [ ] TSDoc on every export, including the adopt-by-reference and ordered-store rules
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Development-only checks guarded so consumer production builds strip them
- [ ] No unconditional console output; no data values in error messages

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Where `ChartGLError` lives, so `data/` can throw it without importing `core/`, given that Architecture §21 lists it under Core | No. The implementer places it within the §7 rules | Implementer; Architect to reconcile §21's wording |
| A store with several `y` columns sharing one `x`: does it surface as one series or several (one per `y` column) in the series registry and legend? | No for this feature. It shapes FEAT-004 and the stacked charts (FEAT-018, FEAT-020) | User/Architect before FEAT-018 is implemented. The alternative is several stores that share one adopted `x` array |
| Should the origin be re-chosen when appends or prepends move far from it, or does v1 keep it fixed? | No. v1 keeps it fixed (Architecture §12 names re-origining as a later step) | User decision if precision loss shows up in long live streams |
| Is the visible-range search a public export for custom chart types, or internal to built-in modules? | No | Decided with FEAT-015's custom-chart-type guide; the default is internal |
| Trimming API granularity: by count or up to an `x` threshold | No. The implementer chooses and documents it | Implementer |
