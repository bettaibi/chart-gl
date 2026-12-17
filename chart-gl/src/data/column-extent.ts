import type { ColumnsPendingChanges } from './pending-changes.js';

/** The smallest and largest value of a column range. */
export interface Extent {
  readonly min: number;
  readonly max: number;
}

/**
 * The minimum and maximum of `values` over `[start, end)`, ignoring `NaN`, as time-chart's
 * `calcMinMaxY` did. A plain loop, never spread arguments, so ranges of millions of points can't
 * overflow the call stack (Architecture §11).
 *
 * `start` and `end` are clamped to the column.
 *
 * @returns `undefined` when the range holds no value other than `NaN`.
 */
export function columnExtent(values: ArrayLike<number>, start = 0, end = values.length): Extent | undefined {
  const from = Math.max(0, start);
  const to = Math.min(values.length, end);
  let min = Infinity;
  let max = -Infinity;
  for (let index = from; index < to; index++) {
    const value = values[index];
    // NaN fails both comparisons, so it's skipped.
    if (value < min) min = value;
    if (value > max) max = value;
  }
  // Any value, ±Infinity included, leaves min ≤ max; only an empty or all-NaN range doesn't.
  return min <= max ? { min, max } : undefined;
}

/**
 * The minimum and maximum of the finite values of `values` over `[start, end)`: `NaN`, `Infinity`
 * and `-Infinity` are skipped, since none can bound a domain. A plain loop, as
 * {@link columnExtent}. `start` and `end` are clamped to the column.
 *
 * @returns `undefined` when the range holds no finite value.
 */
export function finiteColumnExtent(values: ArrayLike<number>, start = 0, end = values.length): Extent | undefined {
  const from = Math.max(0, start);
  const to = Math.min(values.length, end);
  let min = Infinity;
  let max = -Infinity;
  for (let index = from; index < to; index++) {
    const value = values[index];
    if (value === Infinity || value === -Infinity) continue;
    // NaN fails both comparisons, so it's skipped.
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? { min, max } : undefined;
}

/**
 * What a chart keeps about one value column to scale it, such as a metric mapped to colour: the
 * extent of its finite values and whether it holds any other value. {@link extendColumnSummary}
 * keeps it current as points stream in, in O(k) for k new points.
 */
export interface ColumnSummary {
  /** The smallest and largest finite value, or `undefined` when the column holds none. */
  readonly extent: Extent | undefined;
  /** Whether any value seen is `NaN`, `Infinity` or `-Infinity`. */
  readonly nonFinite: boolean;
}

/**
 * The {@link ColumnSummary} of `values` over `[start, end)`. A plain loop, as
 * {@link columnExtent}. `start` and `end` are clamped to the column.
 */
export function summarizeColumn(values: ArrayLike<number>, start = 0, end = values.length): ColumnSummary {
  const from = Math.max(0, start);
  const to = Math.min(values.length, end);
  let min = Infinity;
  let max = -Infinity;
  let nonFinite = false;
  for (let index = from; index < to; index++) {
    const value = values[index];
    // Only NaN and ±Infinity fail: their difference with themselves isn't 0.
    if (value - value !== 0) {
      nonFinite = true;
      continue;
    }
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { extent: min <= max ? { min, max } : undefined, nonFinite };
}

/** The smallest extent holding both, or the one given. */
export function mergeExtents(a: Extent | undefined, b: Extent | undefined): Extent | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/**
 * The summary of the column `values` of a columns store holding `length` points, after `changes`:
 * `previous` widened by the points `changes` added at the head and the tail, which are the first
 * `addedAtHead` and the last `addedAtTail` of the column. O(k) for k added points.
 *
 * Trimmed points are never taken out: an extent only grows, and `nonFinite` stays set, until a
 * whole-column summary. Without `previous`, without `changes`, or with `changes.replaced`, the
 * whole column is summarized, O(n).
 */
export function extendColumnSummary(
  previous: ColumnSummary | undefined,
  values: ArrayLike<number>,
  length: number,
  changes?: ColumnsPendingChanges,
): ColumnSummary {
  if (previous === undefined || changes === undefined || changes.replaced) return summarizeColumn(values, 0, length);
  const head = summarizeColumn(values, 0, Math.min(changes.addedAtHead, length));
  const tail = summarizeColumn(values, Math.max(length - changes.addedAtTail, 0), length);
  return {
    extent: mergeExtents(previous.extent, mergeExtents(head.extent, tail.extent)),
    nonFinite: previous.nonFinite || head.nonFinite || tail.nonFinite,
  };
}
