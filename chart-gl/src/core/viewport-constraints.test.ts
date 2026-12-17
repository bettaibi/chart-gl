import { describe, expect, it } from 'vitest';

import {
  constrainDomain,
  isValidDomain,
  lockAspect,
  movedBeyondThreshold,
  niceDomain,
  reversesDirection,
  UNBOUNDED,
  unionDomains,
  widenDegenerate,
  type AxisLimits,
} from './viewport-constraints.js';
import type { Domain } from './viewport-types.js';

function limits(overrides: Partial<AxisLimits> = {}): AxisLimits {
  return { bounds: UNBOUNDED, minExtent: 0, maxExtent: Infinity, ...overrides };
}

describe('constrainDomain (time-chart applyNewDomain)', () => {
  it('shifts a domain inside the bounds without resizing it', () => {
    expect(constrainDomain([90, 130], limits({ bounds: [0, 100] }))).toEqual([60, 100]);
    expect(constrainDomain([-30, 10], limits({ bounds: [0, 100] }))).toEqual([0, 40]);
  });

  it('widens an extent below the minimum around the requested centre', () => {
    expect(constrainDomain([50, 52], limits({ minExtent: 10 }))).toEqual([46, 56]);
  });

  it('narrows an extent above the maximum around the requested centre, then shifts it', () => {
    expect(constrainDomain([0, 200], limits({ maxExtent: 50, bounds: [0, 1000] }))).toEqual([75, 125]);
    expect(constrainDomain([-100, 20], limits({ maxExtent: 50, bounds: [0, 1000] }))).toEqual([0, 50]);
  });

  it('clamps the extent first, then shifts: the bounds cap the extent ahead of the minimum', () => {
    // Extent 2 → minimum 10 → capped by the bounds' width 8, centred on 99, then shifted inside.
    expect(constrainDomain([98, 100], limits({ minExtent: 10, bounds: [92, 100] }))).toEqual([92, 100]);
  });

  it('leaves a domain inside every limit as it is', () => {
    expect(constrainDomain([10, 20], limits({ bounds: [0, 100], minExtent: 5, maxExtent: 50 }))).toEqual([10, 20]);
  });

  it('works with bounds infinite on one side', () => {
    expect(constrainDomain([-20, 10], limits({ bounds: [0, Infinity] }))).toEqual([0, 30]);
    expect(constrainDomain([90, 130], limits({ bounds: [-Infinity, 100] }))).toEqual([60, 100]);
    expect(constrainDomain([-5e9, 5e9], limits())).toEqual([-5e9, 5e9]);
  });
});

describe('reversesDirection', () => {
  it('rejects a reversed or zero-width domain', () => {
    expect(reversesDirection([0, 1], [5, 3])).toBe(true);
    expect(reversesDirection([0, 1], [4, 4])).toBe(true);
    expect(reversesDirection([0, 1], [3, 5])).toBe(false);
  });
});

describe('movedBeyondThreshold (one millionth of the extent)', () => {
  it('ignores moves up to a millionth of the extent', () => {
    expect(movedBeyondThreshold([0, 100], [0.00005, 100.00005])).toBe(false);
    expect(movedBeyondThreshold([0, 100], [0, 100.0001])).toBe(false);
  });

  it('counts a move beyond it at either bound', () => {
    expect(movedBeyondThreshold([0, 100], [0.0002, 100])).toBe(true);
    expect(movedBeyondThreshold([0, 100], [0, 100.0002])).toBe(true);
  });
});

describe('widenDegenerate', () => {
  it('leaves an extent with width unchanged', () => {
    const extent: Domain = [1, 2];
    expect(widenDegenerate(extent, 'linear')).toBe(extent);
  });

  it('widens a zero-width extent into a valid domain for every scale type', () => {
    expect(widenDegenerate([10, 10], 'linear')).toEqual([9.5, 10.5]);
    expect(widenDegenerate([-10, -10], 'linear')).toEqual([-10.5, -9.5]);
    expect(widenDegenerate([0, 0], 'linear')).toEqual([-1, 1]);
    expect(widenDegenerate([3, 3], 'index')).toEqual([2.5, 3.5]);
    expect(widenDegenerate([1_700_000_000_000, 1_700_000_000_000], 'time')).toEqual([
      1_700_000_000_000 - 86_400_000,
      1_700_000_000_000 + 86_400_000,
    ]);
    expect(isValidDomain(widenDegenerate([5e-324, 5e-324], 'linear'))).toBe(true);
  });
});

describe('niceDomain', () => {
  it('rounds outward to nice values as d3 does', () => {
    expect(niceDomain([-3.2, 7.9])).toEqual([-4, 8]);
    expect(niceDomain([0.12, 0.87])).toEqual([0.1, 0.9]);
  });
});

describe('unionDomains', () => {
  it('covers both domains, either of which may be absent', () => {
    expect(unionDomains([0, 5], [3, 9])).toEqual([0, 9]);
    expect(unionDomains(undefined, [3, 9])).toEqual([3, 9]);
    expect(unionDomains([0, 5], undefined)).toEqual([0, 5]);
    expect(unionDomains(undefined, undefined)).toBeUndefined();
  });
});

describe('lockAspect', () => {
  const unitsPerPixel = (domain: Domain, pixels: number) => (domain[1] - domain[0]) / pixels;

  it('widens the axis showing fewer units per pixel around its centre (landscape)', () => {
    const { x, y } = lockAspect([0, 10], [0, 10], { width: 800, height: 400 });

    expect(y).toEqual([0, 10]);
    expect(x).toEqual([-5, 15]);
    expect(unitsPerPixel(x, 800)).toBeCloseTo(unitsPerPixel(y, 400), 12);
  });

  it('widens y on a portrait plot area', () => {
    const { x, y } = lockAspect([0, 10], [0, 10], { width: 400, height: 800 });

    expect(x).toEqual([0, 10]);
    expect(y).toEqual([-5, 15]);
  });

  it('returns domains that already have the ratio unchanged', () => {
    const x: Domain = [0, 20];
    const y: Domain = [0, 10];
    const locked = lockAspect(x, y, { width: 800, height: 400 });

    expect(locked.x).toBe(x);
    expect(locked.y).toBe(y);
  });

  it('keeps the previous units per pixel on a resize, so the zoom level does not drift', () => {
    // Locked at 800 × 400 with 0.025 units per pixel, resized to 400 × 400.
    const { x, y } = lockAspect([-5, 15], [0, 10], { width: 400, height: 400 }, { width: 800, height: 400 });

    expect(x).toEqual([0, 10]);
    expect(y).toEqual([0, 10]);
  });

  it('does nothing without a plot area', () => {
    const x: Domain = [0, 10];
    expect(lockAspect(x, [0, 1], { width: 0, height: 400 }).x).toBe(x);
  });
});
