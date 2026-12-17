import { nice, tickIncrement, ticks } from 'd3-array';

import { upperBound } from '../data/domain-search.js';

/**
 * Where a histogram's bins lie: the domain and the thresholds between bins. Bin `i` spans
 * `[thresholds[i - 1], thresholds[i])`, the first bin starts at `x0` and the last one ends at
 * `x1`, inclusive. There are `thresholds.length + 1` bins.
 */
export interface BinLayout {
  /** The lower edge of the first bin. */
  readonly x0: number;
  /** The upper edge of the last bin, which includes it. */
  readonly x1: number;
  /** The inner edges, ascending, all within `(x0, x1]`. */
  readonly thresholds: Float64Array;
  /**
   * The uniform bin width when values can be assigned by arithmetic, as d3-array does for ticks
   * aligned with the domain. A negative step is d3-array's encoding of `1 / -step` for steps
   * below 1. `NaN` when values are assigned by binary search over the thresholds.
   */
  readonly step: number;
}

/** How thresholds are chosen: an approximate count, rounded to nice values, or explicit values. */
export type ThresholdRule = number | ArrayLike<number>;

/**
 * Sturges' rule, d3-array's default threshold count, for `count` values: ⌈log₂ count⌉ + 1, and
 * at least 1.
 */
export function sturges(count: number): number {
  return Math.max(1, Math.ceil(Math.log(count) / Math.LN2) + 1);
}

/**
 * Lays out bins as d3-array 3's `bin()` does, from its domain and threshold rule. This follows
 * `bin.js` line for line, so the bins match d3-array's for the same input; only the counting is
 * done by the caller, into typed arrays rather than one JavaScript array per bin.
 *
 * - A count is turned into thresholds by `ticks`. With an automatic domain (`niceDomain`), the
 *   domain is first extended to nice values with `nice`, and the upper bound extended by one
 *   step when the last tick lands on it, so every bin has the same width.
 * - With an explicit domain, a tick on the upper bound is dropped instead.
 * - Thresholds outside the domain are dropped.
 *
 * @param x0 - The domain's lower bound: the data minimum, or the explicit domain's.
 * @param x1 - The domain's upper bound, at or above `x0`.
 * @param rule - A threshold count (at least 1), or ascending thresholds.
 * @param niceDomain - Whether the domain is automatic (the data extent), which d3-array niceifies.
 */
export function layoutBins(x0: number, x1: number, rule: ThresholdRule, niceDomain: boolean): BinLayout {
  let thresholds: ArrayLike<number>;
  let step = NaN;

  if (typeof rule === 'number') {
    const max = x1;
    if (niceDomain) [x0, x1] = nice(x0, x1, rule);
    const tickValues = ticks(x0, x1, rule);
    // Ticks aligned with the domain let values be assigned by arithmetic rather than search.
    if (tickValues[0] <= x0) step = tickIncrement(x0, x1, rule);
    // A tick on the upper bound would leave a zero-width last bin.
    if (tickValues[tickValues.length - 1] >= x1) {
      if (max >= x1 && niceDomain) {
        const increment = tickIncrement(x0, x1, rule);
        if (Number.isFinite(increment)) {
          if (increment > 0) x1 = (Math.floor(x1 / increment) + 1) * increment;
          else if (increment < 0) x1 = (Math.ceil(x1 * -increment) + 1) / -increment;
        }
      } else {
        tickValues.pop();
      }
    }
    thresholds = tickValues;
  } else {
    thresholds = rule;
  }

  let first = 0;
  let end = thresholds.length;
  while (first < end && thresholds[first] <= x0) first++;
  while (end > first && thresholds[end - 1] > x1) end--;
  const inner = new Float64Array(end - first);
  for (let index = first; index < end; index++) inner[index - first] = thresholds[index];
  return { x0, x1, thresholds: inner, step };
}

/**
 * The bin `value` falls in, or -1 when it's outside the domain or `NaN`. Matches d3-array's
 * assignment, including its arithmetic shortcut for uniform bins and the rounding correction that
 * comes with it.
 */
export function binIndex(layout: BinLayout, value: number): number {
  const { x0, x1, thresholds, step } = layout;
  // Fails for NaN, as d3-array's own test does.
  if (!(x0 <= value && value <= x1)) return -1;
  const last = thresholds.length;
  if (Number.isFinite(step)) {
    if (step > 0) return Math.min(last, Math.floor((value - x0) / step));
    if (step < 0) {
      const estimate = Math.floor((x0 - value) * step);
      // Reading past the end gives undefined, which compares false, as in d3-array.
      return Math.min(last, estimate + (thresholds[estimate] <= value ? 1 : 0));
    }
    return -1;
  }
  return upperBound(thresholds, value);
}

/** The number of bins of a layout. */
export function binCount(layout: BinLayout): number {
  return layout.thresholds.length + 1;
}

/** Whether two layouts have the same bin edges. */
export function sameLayout(a: BinLayout | undefined, b: BinLayout | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (a.x0 !== b.x0 || a.x1 !== b.x1 || a.thresholds.length !== b.thresholds.length) return false;
  for (let index = 0; index < a.thresholds.length; index++) {
    if (a.thresholds[index] !== b.thresholds[index]) return false;
  }
  return true;
}
