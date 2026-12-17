// What chart types that draw ordered columns stores (line, area) check and read, moved here from
// the line chart (FEAT-010) when the area chart (FEAT-017) needed the same rules:
// - development builds check that x is non-decreasing, since the visible range and hit tests use
//   binary search. An ordered store already checks this itself (FEAT-002), but series given as
//   columns or points get an unordered store, so the chart checks those;
// - development builds check that the columns the chart draws are finite: NaN and ±Infinity are
//   rejected rather than drawn as gaps (FEAT-010 §20, settled by the user).
//
// These rules belong to the chart types, not to the stores: other consumers of the same stores
// accept non-finite y (the stack transform leaves a gap, the bin transform skips it, FEAT-003) and
// unordered x (scatter). Production builds run none of the checks (Architecture §9: per-point
// checks are skipped in production); the callers guard them.
import type { ReadonlyColumnsStore } from './columns-store.js';
import type { ColumnsPendingChanges } from './pending-changes.js';

/** A column an ordered chart draws, besides `x`: a `y` column's index, or `'y0'`. */
export type DrawnColumn = number | 'y0';

/** `"y"` for the first y column, `"y[2]"` for another, `"y0"`: as error messages name them. */
function describeDrawnColumn(column: DrawnColumn): string {
  if (column === 'y0') return '"y0"';
  return column === 0 ? '"y"' : `"y[${column}]"`;
}

/** The first index in `[start, end)` where `x` decreases from the point before, or NaN appears. */
function firstDecrease(x: Float64Array, start: number, end: number): number {
  for (let index = Math.max(start, 0); index < end; index++) {
    const value = x[index];
    // Negated so that NaN, which fails every comparison, is caught too.
    if (!(index === 0 ? !Number.isNaN(value) : value >= x[index - 1])) return index;
  }
  return -1;
}

/** The first index in `[start, end)` whose value is NaN or ±Infinity. */
function firstNonFinite(values: Float32Array, start: number, end: number): number {
  for (let index = start; index < end; index++) {
    if (!Number.isFinite(values[index])) return index;
  }
  return -1;
}

/** Checks the points in `[start, end)`. Returns the problem, without any value, or `undefined`. */
function checkRange(
  store: ReadonlyColumnsStore,
  columns: readonly DrawnColumn[],
  start: number,
  end: number,
): string | undefined {
  // An ordered store has checked its own x already.
  if (!store.ordered) {
    // From `start`, which compares with the point before it: the joint with the kept points.
    const index = firstDecrease(store.x, start, end);
    if (index >= 0) return `column "x" must be non-decreasing; the first decrease or NaN is at index ${index}`;
  }
  for (const column of columns) {
    const values = column === 'y0' ? store.y0 : store.y[column];
    if (values === undefined) continue;
    const index = firstNonFinite(values, start, end);
    if (index >= 0) {
      return `column ${describeDrawnColumn(column)} holds a non-finite value (NaN or ±Infinity) at index ${index}`;
    }
  }
  return undefined;
}

/**
 * Checks what an ordered chart is about to draw from `store`: x non-decreasing, and every one of
 * `columns` finite. Covers the whole store without `changes` (or when it was replaced), otherwise
 * only the points added at each end, with the joint to the points already checked: O(k) for k new
 * points. Columns the store doesn't have are skipped.
 *
 * Development builds only: callers guard the call with `process.env.NODE_ENV`.
 *
 * @returns The problem, naming the column and index but no value, or `undefined` if the points
 *   are valid.
 */
export function findOrderedDataProblem(
  store: ReadonlyColumnsStore,
  columns: readonly DrawnColumn[],
  changes?: ColumnsPendingChanges,
): string | undefined {
  const { length } = store;
  if (changes === undefined || changes.replaced) return checkRange(store, columns, 0, length);
  const { addedAtHead, addedAtTail } = changes;
  let problem: string | undefined;
  // The new head points, and the first kept point, which must not be below them.
  if (addedAtHead > 0) problem = checkRange(store, columns, 0, Math.min(addedAtHead + 1, length));
  if (problem === undefined && addedAtTail > 0) problem = checkRange(store, columns, length - addedAtTail, length);
  return problem;
}

/**
 * The first and last finite x of an ordered columns store: its x extent, in O(1) unless its ends
 * hold NaN or ±Infinity, which only production builds let through. Follows trims at either end.
 *
 * @returns `[first, last]`, or `undefined` when the store has no finite x or its ends are out of
 *   order.
 */
export function orderedXExtent(store: ReadonlyColumnsStore): [number, number] | undefined {
  const { x, length } = store;
  let first = 0;
  while (first < length && !Number.isFinite(x[first])) first++;
  if (first === length) return undefined;
  let last = length - 1;
  while (!Number.isFinite(x[last])) last--;
  return x[first] <= x[last] ? [x[first], x[last]] : undefined;
}
