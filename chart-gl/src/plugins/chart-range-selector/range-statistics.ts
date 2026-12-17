// The range selector's statistics (FEAT-032 FR 6, 7, 13): per series, the count, min, max, mean
// and median of the y values whose point lies inside the selected box. Replaces time-chart's
// per-point object arrays and `Math.min(...values)` spread, which overflowed the call stack on large
// selections (Architecture §11):
// - ordered series locate the x range by binary search (FEAT-002), unordered ones scan every point;
// - count, min, max and sum come from one loop over the store's columns, with no allocation;
// - the median is exact: the y values inside the box are copied into one Float32Array, the y
//   column's own precision, and the middle is found by quickselect, O(n) on average, falling back
//   to the typed array's native sort on a pathological input, so it never degrades past
//   O(n log n). Ten million values take 40 MB for the duration of the computation.
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { indexRangeInDomain } from '../../data/domain-search.js';
import type { SelectedRange } from './chart-range-selector-options.js';

/** One series' statistics over the points inside the box. */
export interface RangeStatistics {
  /** How many points lie inside the box with a finite y. At least 1. */
  readonly count: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly median: number;
}

/**
 * A scratch buffer the median works in, shared by the series of one computation and grown as
 * needed, so the series of one selection allocate it at most a few times.
 */
export class MedianScratch {
  #buffer = new Float32Array(0);

  /** A buffer of at least `size` values. Its content is undefined. */
  take(size: number): Float32Array {
    if (this.#buffer.length < size) this.#buffer = new Float32Array(size);
    return this.#buffer;
  }
}

/** The median of the first three, by value, so sorted or reversed input partitions evenly. */
function medianOfThree(a: number, b: number, c: number): number {
  if (a < b) return b < c ? b : a < c ? c : a;
  return a < c ? a : b < c ? c : b;
}

/**
 * Rearranges `values[start, end)` so that `values[k]` holds the value it would hold if that range
 * were sorted, every value before it is not greater, and every value after it is not smaller.
 * Three-way partitioning keeps runs of equal values, such as a flat signal, linear. Iterative, so
 * no recursion depth grows with the input.
 *
 * @returns `values[k]`.
 */
export function selectKth(values: Float32Array, k: number, start: number, end: number): number {
  let low = start;
  let high = end - 1;
  // A generous bound on rounds: random data needs about 2·log₂(n). Past it, the input is adversarial
  // for this pivot rule, and the native sort finishes the remaining range in O(m log m).
  let rounds = 4 * Math.ceil(Math.log2(end - start + 1)) + 16;
  while (high > low) {
    if (rounds-- === 0) {
      values.subarray(low, high + 1).sort();
      return values[k];
    }
    const pivot = medianOfThree(values[low], values[low + ((high - low) >> 1)], values[high]);
    // Dutch national flag: [low, lt) < pivot, [lt, index) = pivot, (gt, high] > pivot.
    let lt = low;
    let gt = high;
    let index = low;
    while (index <= gt) {
      const value = values[index];
      if (value < pivot) {
        values[index] = values[lt];
        values[lt] = value;
        lt++;
        index++;
      } else if (value > pivot) {
        values[index] = values[gt];
        values[gt] = value;
        gt--;
      } else {
        index++;
      }
    }
    if (k < lt) high = lt - 1;
    else if (k > gt) low = gt + 1;
    else return pivot;
  }
  return values[k];
}

/** The median of `values[0, count)`, which it reorders. `count` is at least 1. */
export function medianOf(values: Float32Array, count: number): number {
  const upper = count >> 1;
  const upperValue = selectKth(values, upper, 0, count);
  if (count % 2 === 1) return upperValue;
  // Every value before `upper` is now not greater than it: the lower middle is their maximum.
  let lowerValue = values[0];
  for (let index = 1; index < upper; index++) if (values[index] > lowerValue) lowerValue = values[index];
  return (lowerValue + upperValue) / 2;
}

/**
 * The statistics of `store`'s first y column over the points inside `range`, both ends of each axis
 * inclusive. Points with a non-finite x or y are left out (§14). An ordered store finds its x range
 * by binary search; an unordered one, such as a scatter series, is scanned in full.
 *
 * @returns `undefined` when no point lies inside.
 */
export function computeRangeStatistics(
  store: ReadonlyColumnsStore,
  range: SelectedRange,
  scratch: MedianScratch,
): RangeStatistics | undefined {
  const { x, length } = store;
  const y = store.y[0];
  if (y === undefined || length === 0) return undefined;
  const { xMin, xMax, yMin, yMax } = range;
  // Ordered x: the points inside are one contiguous run, found in O(log n), and need no x check.
  const ordered = store.ordered;
  const { start, end } = ordered ? indexRangeInDomain(x, xMin, xMax) : { start: 0, end: length };

  // First pass: count, min, max and sum, with no allocation. The comparisons fail for NaN, and
  // ±Infinity lies outside the finite bounds of the box, so non-finite values never count.
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let index = start; index < end; index++) {
    const value = y[index];
    if (!(value >= yMin && value <= yMax)) continue;
    if (!ordered) {
      const xValue = x[index];
      if (!(xValue >= xMin && xValue <= xMax)) continue;
    }
    count++;
    sum += value;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (count === 0) return undefined;

  // Second pass: the same points' y values, copied for the median.
  const values = scratch.take(count);
  let written = 0;
  for (let index = start; index < end; index++) {
    const value = y[index];
    if (!(value >= yMin && value <= yMax)) continue;
    if (!ordered) {
      const xValue = x[index];
      if (!(xValue >= xMin && xValue <= xMax)) continue;
    }
    values[written++] = value;
  }

  return { count, min, max, mean: sum / count, median: medianOf(values, count) };
}
