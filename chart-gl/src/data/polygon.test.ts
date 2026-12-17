import { describe, expect, it } from 'vitest';

import { clipPolygonToRect, PolygonTester } from './polygon.js';

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32). */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The reference even-odd test: every edge, no bands. */
function bruteContains(xy: ArrayLike<number>, x: number, y: number): boolean {
  const count = xy.length / 2;
  let inside = false;
  for (let vertex = 0, previous = count - 1; vertex < count; previous = vertex++) {
    const x1 = xy[previous * 2];
    const y1 = xy[previous * 2 + 1];
    const x2 = xy[vertex * 2];
    const y2 = xy[vertex * 2 + 1];
    if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
  }
  return inside;
}

/** A closed hand-drawn-like loop: a wobbly circle of `count` vertices around (50, 50). */
function wobblyLoop(count: number, seed: number): Float64Array {
  const next = random(seed);
  const xy = new Float64Array(count * 2);
  for (let vertex = 0; vertex < count; vertex++) {
    const angle = (vertex / count) * 2 * Math.PI;
    const radius = 30 + next() * 15;
    xy[vertex * 2] = 50 + Math.cos(angle) * radius;
    xy[vertex * 2 + 1] = 50 + Math.sin(angle) * radius;
  }
  return xy;
}

/** A "U": a concave shape whose bounding box includes the gap between its arms. */
const U_SHAPE = Float64Array.from([0, 0, 30, 0, 30, 30, 20, 30, 20, 10, 10, 10, 10, 30, 0, 30]);

describe('PolygonTester', () => {
  it('excludes points in a concave gap, inside the bounding box but outside the outline', () => {
    const polygon = new PolygonTester(U_SHAPE);

    expect(polygon.contains(5, 20)).toBe(true);
    expect(polygon.contains(25, 20)).toBe(true);
    expect(polygon.contains(15, 5)).toBe(true);
    expect(polygon.contains(15, 20)).toBe(false);
    expect(polygon.contains(-1, 5)).toBe(false);
    expect(polygon.contains(15, 31)).toBe(false);
  });

  it('follows the even-odd rule for a self-intersecting outline', () => {
    // A bow tie crossing itself at (10, 10): both lobes inside, beyond the crossing outside.
    const bowTie = new PolygonTester([0, 0, 20, 20, 20, 0, 0, 20]);

    expect(bowTie.contains(3, 10)).toBe(true);
    expect(bowTie.contains(17, 10)).toBe(true);
    expect(bowTie.contains(10, 3)).toBe(false);
    expect(bowTie.contains(10, 17)).toBe(false);
    // A pentagram's centre is covered twice by its outline, so it's outside under even-odd.
    const star: number[] = [];
    for (let vertex = 0; vertex < 5; vertex++) {
      const angle = Math.PI / 2 + (vertex * 4 * Math.PI) / 5;
      star.push(Math.cos(angle) * 10, Math.sin(angle) * 10);
    }
    expect(new PolygonTester(star).contains(0, 0)).toBe(false);
  });

  it('agrees with a scan of every edge, for many vertices and points', () => {
    for (const vertices of [3, 17, 400, 3_000]) {
      const xy = wobblyLoop(vertices, vertices);
      const polygon = new PolygonTester(xy);
      const next = random(vertices + 1);
      for (let test = 0; test < 2_000; test++) {
        const x = next() * 110 - 5;
        const y = next() * 110 - 5;
        expect(polygon.contains(x, y), `${vertices} vertices at ${x}, ${y}`).toBe(bruteContains(xy, x, y));
      }
    }
  });

  it('stays exact and bounded when every edge spans the whole height', () => {
    // A zig-zag comb: thousands of long edges, the worst case for banding.
    const teeth = 2_000;
    const xy: number[] = [];
    for (let tooth = 0; tooth < teeth; tooth++) xy.push(tooth, 0, tooth + 0.5, 100);
    xy.push(teeth, -10, 0, -10);
    const polygon = new PolygonTester(xy);
    const next = random(3);
    for (let test = 0; test < 2_000; test++) {
      const x = next() * teeth;
      const y = next() * 110 - 10;
      expect(polygon.contains(x, y)).toBe(bruteContains(xy, x, y));
    }
  });

  it('contains nothing with fewer than three vertices or a non-finite coordinate', () => {
    for (const vertices of [[], [0, 0, 1, 1], [0, 0, 10, 0, Number.NaN, 10], [0, 0, 10, 0, Infinity, 10]]) {
      const polygon = new PolygonTester(vertices);
      expect(polygon.empty).toBe(true);
      expect(polygon.contains(1, 1)).toBe(false);
    }
  });

  it('handles a flat polygon, whose bounding box has no height', () => {
    const polygon = new PolygonTester([0, 5, 10, 5, 20, 5]);

    expect(polygon.empty).toBe(false);
    expect(polygon.contains(5, 5)).toBe(false);
  });
});

describe('clipPolygonToRect', () => {
  const rect = { xMin: 0, xMax: 10, yMin: 0, yMax: 10 };

  it('keeps a polygon inside the rectangle as it is', () => {
    expect([...clipPolygonToRect([1, 1, 9, 1, 5, 9], rect)]).toEqual([1, 1, 9, 1, 5, 9]);
  });

  it('cuts a polygon reaching outside at the rectangle', () => {
    const clipped = new PolygonTester(clipPolygonToRect([-10, -10, 20, -10, 20, 20, -10, 20], rect));

    expect(clipped.xMin).toBe(0);
    expect(clipped.xMax).toBe(10);
    expect(clipped.yMin).toBe(0);
    expect(clipped.yMax).toBe(10);
    expect(clipped.contains(5, 5)).toBe(true);
    expect(clipped.contains(-5, 5)).toBe(false);
  });

  it('keeps what a concave polygon covers inside the rectangle, and nothing else', () => {
    // The U, shifted so its gap straddles the rectangle's right edge.
    const shifted = Float64Array.from(U_SHAPE, (value, index) => (index % 2 === 0 ? value - 12 : value - 5));
    const clipped = clipPolygonToRect(shifted, rect);
    const next = random(9);
    for (let test = 0; test < 2_000; test++) {
      const x = next() * 14 - 2;
      const y = next() * 14 - 2;
      const inRect = x >= 0 && x <= 10 && y >= 0 && y <= 10;
      expect(bruteContains(clipped, x, y), `${x}, ${y}`).toBe(inRect && bruteContains(shifted, x, y));
    }
  });

  it('returns nothing for a polygon entirely outside', () => {
    expect(clipPolygonToRect([20, 20, 30, 20, 25, 30], rect)).toHaveLength(0);
  });
});
