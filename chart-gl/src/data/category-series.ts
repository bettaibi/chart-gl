// What chart types that draw one value per category on the `index` x scale (bar, stacked bar) check
// and read, moved here from the bar chart (FEAT-019) when the stacked bar chart (FEAT-020) needed
// the same rules, as `ordered-series.ts` was for the line and area charts. A series' `x` is the
// category index of each value, so it must hold whole numbers in strictly ascending order: the
// visible range and the hit test search it, and two values at one category would draw over each
// other. Its first `y` column is the value, which must be finite: a NaN corner leaves what the GPU
// draws undefined.
//
// Development builds only, as for the line and area charts (Architecture §9: per-point checks are
// skipped in production); the callers guard the call. The category-count check (FEAT-019 FR 15) is
// O(1) and runs in every build: it's in each chart.
import type { ReadonlyColumnsStore } from './columns-store.js';
import { lowerBound } from './domain-search.js';
import type { ColumnsPendingChanges } from './pending-changes.js';

/** The first problem among the points in `[start, end)`, naming the column and index, never a value. */
function checkRange(store: ReadonlyColumnsStore, start: number, end: number): string | undefined {
  const { x } = store;
  const values = store.y[0];
  for (let index = Math.max(start, 0); index < end; index++) {
    const category = x[index];
    if (!Number.isInteger(category)) {
      return `column "x" must hold whole category indices; index ${index} doesn't`;
    }
    // From `start`, which compares with the point before it: the joint with the kept points.
    if (index > 0 && !(category > x[index - 1])) {
      return `column "x" must be strictly ascending, one value per category; it isn't at index ${index}`;
    }
    if (values !== undefined && !Number.isFinite(values[index])) {
      return `column "y" holds a non-finite value (NaN or ±Infinity) at index ${index}`;
    }
  }
  return undefined;
}

/**
 * Checks what a category chart is about to draw from `store`: whole, strictly ascending category
 * indices in `x`, and finite values in its first `y` column. Covers the whole store without
 * `changes` (or when it was replaced), otherwise only the points added at each end, with the joint
 * to the points already checked: O(k) for k new points.
 *
 * Development builds only: callers guard the call with `process.env.NODE_ENV`.
 *
 * @returns The problem, naming the column and index but no value, or `undefined` if the points
 *   are valid.
 */
export function findCategoryDataProblem(
  store: ReadonlyColumnsStore,
  changes?: ColumnsPendingChanges,
): string | undefined {
  const { length } = store;
  if (changes === undefined || changes.replaced) return checkRange(store, 0, length);
  const { addedAtHead, addedAtTail } = changes;
  let problem: string | undefined;
  // The new head points, and the first kept point, which must be above them.
  if (addedAtHead > 0) problem = checkRange(store, 0, Math.min(addedAtHead + 1, length));
  if (problem === undefined && addedAtTail > 0) problem = checkRange(store, length - addedAtTail, length);
  return problem;
}

/**
 * The index of the point at category `category` among the first `length` values of `x`, or -1.
 * O(1) when the categories are consecutive from the first point's, as they are for one value per
 * category; otherwise a binary search, O(log n), for series with gaps. `x` must be ascending.
 */
export function categoryPointIndex(x: Float64Array, length: number, category: number): number {
  if (length === 0) return -1;
  const guess = category - x[0];
  if (guess >= 0 && guess < length && x[guess] === category) return guess;
  const index = lowerBound(x, category, 0, length);
  return index < length && x[index] === category ? index : -1;
}
