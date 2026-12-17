import { curveLinearClosed, lineRadial } from 'd3-shape';
import { describe, expect, it } from 'vitest';

import { radialPolygonPath } from './radial-polygon-path.js';

/** The path d3-shape draws for the same polygon: what `radialPolygonPath` replaces. */
function d3Path(angles: readonly number[], radii: readonly number[]): string | null {
  return lineRadial<number>()
    .angle((_, index) => angles[index])
    .radius((radius) => radius)
    .curve(curveLinearClosed)(radii);
}

/** `count` spokes evenly spaced, clockwise from 12 o'clock, as the radar chart lays them out. */
const spokes = (count: number) => Array.from({ length: count }, (_, index) => (index * 2 * Math.PI) / count);

describe('radialPolygonPath', () => {
  it('draws no path without a point, as d3-shape does', () => {
    expect(radialPolygonPath([], [])).toBeNull();
    expect(d3Path([], [])).toBeNull();
  });

  it('closes a polygon through each spoke, clockwise from 12 o’clock', () => {
    expect(radialPolygonPath(spokes(4), [10, 10, 10, 10])).toBe('M0,-10L10,0L0,10L-10,0Z');
  });

  it('matches d3-shape character for character', () => {
    // Fixed pseudo-random radii: deterministic, with fractions that exercise the rounding.
    let seed = 7;
    const random = () => ((seed = (seed * 16_807) % 2_147_483_647) - 1) / 2_147_483_646;
    const cases: [readonly number[], readonly number[]][] = [
      [[0], [5]],
      [[0, Math.PI], [3, 7]],
      [spokes(3), [0, 0, 0]],
      [spokes(5), [1e-4, -2.5, 0.0005, 123.4567, 1e6]],
      [spokes(6), [Number.NaN, 1, 2, Infinity, 3, -Infinity]],
      ...Array.from({ length: 50 }, (_, index): [readonly number[], readonly number[]] => {
        const angles = spokes(3 + (index % 12));
        return [angles, angles.map(() => random() * 400)];
      }),
    ];
    for (const [angles, radii] of cases) expect(radialPolygonPath(angles, radii)).toBe(d3Path(angles, radii));
  });
});
