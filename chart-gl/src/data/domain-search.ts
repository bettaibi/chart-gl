/**
 * Searches over a non-decreasing `x` column, such as an ordered columns store's. Plain binary
 * search: at most ⌈log₂(n + 1)⌉ comparisons per call, however the values are spaced
 * (Architecture §12). time-chart's `domainSearch` interpolated between the ends instead, which
 * degrades towards O(n) on strongly non-uniform x.
 *
 * Internal to the package for now: whether custom chart types get it is an open question
 * (FEAT-002 §20).
 */

/** A half-open index range: `start` inclusive, `end` exclusive. Empty when they're equal. */
export interface IndexRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The first index in `[start, end)` whose value is not below `target`, or `end` if there is
 * none. `values` must be non-decreasing over that range.
 */
export function lowerBound(values: ArrayLike<number>, target: number, start = 0, end = values.length): number {
  let low = start;
  let high = end;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The first index in `[start, end)` whose value is above `target`, or `end` if there is none.
 * `values` must be non-decreasing over that range.
 */
export function upperBound(values: ArrayLike<number>, target: number, start = 0, end = values.length): number {
  let low = start;
  let high = end;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The indices of the points whose x lies within the domain `[min, max]`, both ends inclusive.
 * Callers that also draw the point just outside each end, as line charts do, widen the range
 * themselves.
 *
 * Empty for an empty column, an inverted domain (`min > max`) or a `NaN` bound.
 *
 * @param x - A non-decreasing column. For unordered data the result is meaningless.
 */
export function indexRangeInDomain(x: ArrayLike<number>, min: number, max: number): IndexRange {
  // Fails for an inverted domain and for NaN, which the searches would otherwise treat as -∞.
  if (!(min <= max)) return { start: 0, end: 0 };
  const start = lowerBound(x, min);
  const end = Math.max(start, upperBound(x, max, start));
  return { start, end };
}
