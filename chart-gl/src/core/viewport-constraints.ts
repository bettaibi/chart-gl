// The viewport's constraint arithmetic (FEAT-006 FR 14–17), refactored from time-chart's
// `applyNewDomain()` in chartZoom/utils.ts. Pure functions over domains, so every rule is unit
// tested on its own and the Viewport only decides when each applies.
import { scaleLinear } from 'd3-scale';

import type { Domain, ScaleType } from './viewport-types.js';

/** A change smaller than this fraction of the extent counts as no change (time-chart's `1e-6`). */
export const NO_CHANGE_FRACTION = 1e-6;

/** Unbounded: what data-tracking bounds become where the data and the domain already agree. */
export const UNBOUNDED: Domain = Object.freeze([-Infinity, Infinity]) as Domain;

/** Half the width a zero-width `time` extent is widened by: one day, in milliseconds. */
const DEGENERATE_TIME_HALF_WIDTH = 86_400_000;

/** The extent limits and bounds one axis' domain is held to. */
export interface AxisLimits {
  /** The bounds, already resolved: data-tracking bounds become a concrete range first. */
  readonly bounds: Domain;
  readonly minExtent: number;
  readonly maxExtent: number;
}

/** Whether `domain` has two finite numbers with `lower < upper`. */
export function isValidDomain(domain: Domain): boolean {
  return Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1];
}

/**
 * Whether `next` points the other way from `previous`, or has no width: time-chart's "forbidden
 * reverse direction". Such a request is rejected and nothing changes.
 */
export function reversesDirection(previous: Domain, next: Domain): boolean {
  return (previous[1] - previous[0]) * (next[1] - next[0]) <= 0;
}

/** The smallest range covering `a` and `b`, either of which may be absent. */
export function unionDomains(a: Domain | undefined, b: Domain | undefined): Domain | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * Applies extent limits and bounds to a domain, as time-chart's `applyNewDomain()` did:
 * 1. the extent is clamped to `[minExtent, min(maxExtent, bounds' width)]`, keeping the centre;
 * 2. the domain is then shifted, not resized, to lie inside the bounds.
 *
 * The bounds' width caps the extent ahead of `minExtent`, so the result always fits the bounds.
 * Infinite bounds and limits are allowed.
 */
export function constrainDomain(domain: Domain, limits: AxisLimits): Domain {
  const [minBound, maxBound] = limits.bounds;
  const requestedExtent = domain[1] - domain[0];
  const extent = Math.min(limits.maxExtent, maxBound - minBound, Math.max(limits.minExtent, requestedExtent));
  const grow = (extent - requestedExtent) / 2;
  let lower = domain[0] - grow;
  let upper = domain[1] + grow;

  const shift = Math.min(Math.max(minBound - lower, 0), maxBound - upper);
  // Infinite bounds give a finite shift (0 on an unbounded side); this only guards against NaN.
  if (Number.isFinite(shift)) {
    lower += shift;
    upper += shift;
  }
  return [lower, upper];
}

/**
 * Whether `next` differs from `previous` by more than {@link NO_CHANGE_FRACTION} of `next`'s
 * extent at either bound (time-chart's change test).
 */
export function movedBeyondThreshold(previous: Domain, next: Domain): boolean {
  const epsilon = (next[1] - next[0]) * NO_CHANGE_FRACTION;
  return Math.abs(next[0] - previous[0]) > epsilon || Math.abs(next[1] - previous[1]) > epsilon;
}

/** Whether two domains are exactly equal. */
export function sameDomain(a: Domain, b: Domain): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Widens a zero-width extent `[v, v]` into a valid domain around `v` (FEAT-006 §15): half a
 * category either side on an `index` axis, a day either side on a `time` axis, and 5% of `|v|`
 * either side otherwise, or 1 when `v` is 0. Extents with width are returned unchanged.
 */
export function widenDegenerate(extent: Domain, type: ScaleType): Domain {
  if (extent[1] > extent[0]) return extent;
  const value = extent[0];
  let halfWidth: number;
  if (type === 'index') halfWidth = 0.5;
  else if (type === 'time') halfWidth = DEGENERATE_TIME_HALF_WIDTH;
  else halfWidth = Math.abs(value) * 0.05;
  const widened: Domain = [value - halfWidth, value + halfWidth];
  // 0, or a value so small that 5% of it vanishes: fall back to ±1.
  return widened[1] > widened[0] ? widened : [value - 1, value + 1];
}

/** `domain` rounded outward to nice values, as d3's `scale.nice()` does (time-chart's auto y). */
export function niceDomain(domain: Domain): Domain {
  const [lower, upper] = scaleLinear().domain(domain).nice().domain();
  return [lower, upper];
}

/** Data units per pixel of a domain shown over `pixels` pixels. */
function unitsPerPixel(domain: Domain, pixels: number): number {
  return (domain[1] - domain[0]) / pixels;
}

/** A domain of `extent` centred on `domain`'s centre. */
function recentre(domain: Domain, extent: number): Domain {
  const centre = (domain[0] + domain[1]) / 2;
  return [centre - extent / 2, centre + extent / 2];
}

/** Plot-area size in CSS pixels. */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Makes one data unit on x cover as many pixels as one data unit on y (FEAT-006 FR 17).
 *
 * - With `keepScaleFrom`, the previous plot-area size, the data units per pixel the domains had at
 *   that size are kept and both extents follow the new size around their centres. A resize thus
 *   keeps the zoom level instead of drifting.
 * - Otherwise the axis showing more data units per pixel is kept, and the other is widened around
 *   its centre, so everything the domains asked for stays visible.
 *
 * @returns The adjusted domains, or the same ones when they already have the ratio. Unchanged when
 *   the plot area has no size.
 */
export function lockAspect(
  x: Domain,
  y: Domain,
  size: PixelSize,
  keepScaleFrom?: PixelSize,
): { readonly x: Domain; readonly y: Domain } {
  const { width, height } = size;
  if (!(width > 0 && height > 0)) return { x, y };
  const xUnits = unitsPerPixel(x, width);
  const yUnits = unitsPerPixel(y, height);
  if (Math.abs(xUnits - yUnits) <= Math.max(xUnits, yUnits) * 1e-9) return { x, y };

  let units = Math.max(xUnits, yUnits);
  if (keepScaleFrom !== undefined && keepScaleFrom.width > 0 && keepScaleFrom.height > 0) {
    units = Math.max(unitsPerPixel(x, keepScaleFrom.width), unitsPerPixel(y, keepScaleFrom.height));
  }
  return { x: recentre(x, units * width), y: recentre(y, units * height) };
}
