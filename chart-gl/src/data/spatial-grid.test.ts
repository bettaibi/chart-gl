import { describe, expect, it } from 'vitest';

import { PolygonTester } from './polygon.js';
import { groupBit, SpatialGrid, type NearestPointQuery } from './spatial-grid.js';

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

/** Standard normal values from a uniform generator (Box–Muller). */
function gaussian(next: () => number) {
  return () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

interface Points {
  x: Float64Array;
  y: Float32Array;
}

function uniformPoints(length: number, seed: number, scale = 100): Points {
  const next = random(seed);
  const x = new Float64Array(length);
  const y = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    x[index] = next() * scale;
    y[index] = next() * scale;
  }
  return { x, y };
}

/** `clusters` Gaussian clusters with very different spreads: dense cores and sparse outliers. */
function clusteredPoints(length: number, seed: number, clusters = 10): Points {
  const next = random(seed);
  const normal = gaussian(next);
  const x = new Float64Array(length);
  const y = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const cluster = index % clusters;
    const spread = cluster === 0 ? 0.001 : 0.5 + cluster;
    x[index] = cluster * 20 + normal() * spread;
    y[index] = Math.sin(cluster) * 30 + normal() * spread;
  }
  return { x, y };
}

/** The reference answer: a scan of every point, lowest index on ties. */
function bruteNearest({ x, y }: Points, length: number, query: NearestPointQuery, from = 0): number {
  let best = -1;
  let bestSquared = query.radius * query.radius;
  for (let index = from; index < length; index++) {
    const px = x[index];
    const py = y[index];
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    const dx = (px - query.x) * query.scaleX;
    const dy = (py - query.y) * query.scaleY;
    const squared = dx * dx + dy * dy;
    if (squared > bestSquared || (best !== -1 && squared === bestSquared)) continue;
    if (query.accept !== undefined && !query.accept(index)) continue;
    best = index;
    bestSquared = squared;
  }
  return best;
}

function queriesAround(points: Points, length: number, count: number, seed: number): NearestPointQuery[] {
  const next = random(seed);
  const queries: NearestPointQuery[] = [];
  for (let query = 0; query < count; query++) {
    // Half near an existing point, half anywhere over (and a little beyond) the data.
    const anchor = Math.floor(next() * length);
    const near = query % 2 === 0;
    queries.push({
      x: near ? points.x[anchor] + (next() - 0.5) * 0.5 : -20 + next() * 240,
      y: near ? points.y[anchor] + (next() - 0.5) * 0.5 : -40 + next() * 120,
      scaleX: 4 + next() * 20,
      scaleY: 4 + next() * 20,
      radius: 2 + next() * 10,
    });
  }
  return queries;
}

function expectSameAsBrute(grid: SpatialGrid, points: Points, length: number, queries: readonly NearestPointQuery[]) {
  for (const query of queries) {
    expect(grid.nearest(points, query), JSON.stringify(query)).toBe(bruteNearest(points, length, query));
  }
}

describe('SpatialGrid', () => {
  it('answers -1, without error, when it holds no points', () => {
    const grid = new SpatialGrid();
    const empty = { x: new Float64Array(0), y: new Float32Array(0) };

    expect(grid.nearest(empty, { x: 0, y: 0, scaleX: 1, scaleY: 1, radius: 10 })).toBe(-1);
    grid.build(empty, 0);
    expect(grid.nearest(empty, { x: 0, y: 0, scaleX: 1, scaleY: 1, radius: 10 })).toBe(-1);
    expect(grid.length).toBe(0);
  });

  it('finds the same nearest point as a full scan over uniform points', () => {
    const points = uniformPoints(20_000, 1);
    const grid = new SpatialGrid();
    grid.build(points, 20_000);

    expectSameAsBrute(grid, points, 20_000, queriesAround(points, 20_000, 400, 2));
  });

  it('subdivides dense clusters and still matches a full scan', () => {
    const points = clusteredPoints(50_000, 3);
    const grid = new SpatialGrid();
    grid.build(points, 50_000);

    expect(grid.gridCount).toBeGreaterThan(1);
    expect(grid.depth).toBeGreaterThan(0);
    expectSameAsBrute(grid, points, 50_000, queriesAround(points, 50_000, 400, 4));
    // Into the densest core, at a high zoom.
    const core = { x: 0, y: 0, scaleX: 1e5, scaleY: 1e5, radius: 6 };
    expect(grid.nearest(points, core)).toBe(bruteNearest(points, 50_000, core));
  });

  it('includes a point exactly at the radius and excludes one just beyond it', () => {
    const points = { x: Float64Array.of(0, 10), y: Float32Array.of(0, 0) };
    const grid = new SpatialGrid();
    grid.build(points, 2);

    expect(grid.nearest(points, { x: 5, y: 0, scaleX: 1, scaleY: 1, radius: 5 })).toBe(0);
    expect(grid.nearest(points, { x: -5.001, y: 0, scaleX: 1, scaleY: 1, radius: 5 })).toBe(-1);
  });

  it('measures distance in pixels, so the axis scales decide which point is nearer', () => {
    // Point 0 is 1 unit away in x, point 1 is 2 units away in y.
    const points = { x: Float64Array.of(1, 0), y: Float32Array.of(0, 2) };
    const grid = new SpatialGrid();
    grid.build(points, 2);

    expect(grid.nearest(points, { x: 0, y: 0, scaleX: 1, scaleY: 1, radius: 10 })).toBe(0);
    expect(grid.nearest(points, { x: 0, y: 0, scaleX: 10, scaleY: 1, radius: 10 })).toBe(1);
  });

  it('breaks ties by the lowest index', () => {
    const points = { x: Float64Array.of(2, -2, 0, 0), y: Float32Array.of(0, 0, 2, -2) };
    const grid = new SpatialGrid();
    grid.build(points, 4);

    expect(grid.nearest(points, { x: 0, y: 0, scaleX: 1, scaleY: 1, radius: 5 })).toBe(0);
  });

  it('never indexes non-finite points', () => {
    const points = { x: Float64Array.of(NaN, 1, Infinity, 3), y: Float32Array.of(0, NaN, 0, 0) };
    const grid = new SpatialGrid();
    grid.build(points, 4);

    expect(grid.nearest(points, { x: 1, y: 0, scaleX: 1, scaleY: 1, radius: 100 })).toBe(3);
    const visited: number[] = [];
    grid.forEachInBox(points, { xMin: -Infinity, xMax: Infinity, yMin: -Infinity, yMax: Infinity }, (index) =>
      visited.push(index),
    );
    expect(visited).toEqual([3]);
  });

  it('skips points the query rejects', () => {
    const points = uniformPoints(5_000, 5);
    const grid = new SpatialGrid();
    grid.build(points, 5_000);
    const accept = (index: number) => index % 3 !== 0;

    for (const query of queriesAround(points, 5_000, 200, 6)) {
      const filtered = { ...query, accept };
      expect(grid.nearest(points, filtered)).toBe(bruteNearest(points, 5_000, filtered));
    }
  });

  describe('coincident points', () => {
    it('answers the lowest index for a million identical points, scanning one of them', () => {
      const length = 1_000_000;
      const points = { x: new Float64Array(length).fill(3), y: new Float32Array(length).fill(-7) };
      const grid = new SpatialGrid();
      grid.build(points, length);
      let calls = 0;
      const accept = () => {
        calls++;
        return true;
      };

      const started = performance.now();
      const hit = grid.nearest(points, { x: 3, y: -7, scaleX: 1, scaleY: 1, radius: 1, accept });
      const elapsed = performance.now() - started;

      expect(hit).toBe(0);
      expect(calls).toBe(1);
      // Generous for slow CI machines; the scan itself is microseconds.
      expect(elapsed).toBeLessThan(16);
      expect(grid.nearest(points, { x: 10, y: 10, scaleX: 1, scaleY: 1, radius: 1 })).toBe(-1);
    });

    it('answers the lowest accepted index when the first ones are rejected', () => {
      const points = { x: new Float64Array(10_000).fill(1), y: new Float32Array(10_000).fill(1) };
      const grid = new SpatialGrid();
      grid.build(points, 10_000);

      expect(
        grid.nearest(points, { x: 1, y: 1, scaleX: 1, scaleY: 1, radius: 1, accept: (index) => index >= 42 }),
      ).toBe(42);
    });

    it('separates identical points from one distinct point', () => {
      const length = 100_001;
      const x = new Float64Array(length).fill(5);
      const y = new Float32Array(length).fill(5);
      x[70_000] = 5.5;
      const grid = new SpatialGrid();
      grid.build({ x, y }, length);

      expect(grid.nearest({ x, y }, { x: 5.6, y: 5, scaleX: 10, scaleY: 10, radius: 3 })).toBe(70_000);
      expect(grid.nearest({ x, y }, { x: 5.1, y: 5, scaleX: 10, scaleY: 10, radius: 3 })).toBe(0);
    });

    it('stops treating a cell as coincident once a distinct point is appended to it', () => {
      const x = new Float64Array(200).fill(2);
      const y = new Float32Array(200).fill(2);
      const grid = new SpatialGrid();
      grid.build({ x, y }, 100);
      x[100] = 2.01;
      grid.append({ x, y }, 101);
      // Identical points appended after the distinct one.
      grid.append({ x, y }, 200);

      const near = { x: 2.02, y: 2, scaleX: 100, scaleY: 100, radius: 5 };
      expect(grid.nearest({ x, y }, near)).toBe(100);
      expect(grid.nearest({ x, y }, { ...near, x: 1.99 })).toBe(0);
    });
  });

  describe('append', () => {
    it('makes appended points findable at once, inside and beyond the original extent', () => {
      const total = 30_000;
      const points = uniformPoints(total, 7);
      // The last third lies far outside the first points' extent.
      for (let index = 20_000; index < total; index++) points.x[index] += 1_000;
      const grid = new SpatialGrid();
      grid.build(points, 10_000);

      grid.append(points, 15_000);
      expect(grid.length).toBe(15_000);
      expectSameAsBrute(grid, points, 15_000, queriesAround(points, 15_000, 200, 8));

      grid.append(points, 15_001);
      const last = { x: points.x[15_000], y: points.y[15_000], scaleX: 10, scaleY: 10, radius: 0 };
      expect(grid.nearest(points, last)).toBe(bruteNearest(points, 15_001, last));

      for (let end = 16_000; end <= total; end += 1_000) grid.append(points, end);
      const far = { x: 1_050, y: 50, scaleX: 5, scaleY: 5, radius: 10 };
      expect(grid.nearest(points, far)).toBe(bruteNearest(points, total, far));
      expectSameAsBrute(grid, points, total, queriesAround(points, total, 200, 9));
    });

    it('subdivides a cell that appends fill up', () => {
      const total = 5_000;
      const points = clusteredPoints(total, 10, 1);
      const grid = new SpatialGrid();
      grid.build(points, 1);
      for (let end = 2; end <= total; end++) grid.append(points, end);

      expect(grid.gridCount).toBeGreaterThan(1);
      expectSameAsBrute(grid, points, total, queriesAround(points, total, 200, 11));
    });

    it('starts the grid from the first finite points appended', () => {
      const x = Float64Array.of(NaN, NaN, 4, 5);
      const y = Float32Array.of(0, 0, 4, 5);
      const grid = new SpatialGrid();
      grid.build({ x, y }, 2);
      expect(grid.gridCount).toBe(0);

      grid.append({ x, y }, 4);
      expect(grid.nearest({ x, y }, { x: 4.9, y: 5, scaleX: 1, scaleY: 1, radius: 1 })).toBe(3);
    });
  });

  describe('trimHead', () => {
    it('never returns trimmed points, and shifts indices to the trimmed arrays', () => {
      const total = 10_000;
      const points = uniformPoints(total, 12);
      const grid = new SpatialGrid();
      grid.build(points, total);

      const trimmed = { x: points.x.subarray(3_000), y: points.y.subarray(3_000) };
      grid.trimHead(3_000, trimmed);
      expect(grid.length).toBe(7_000);
      expectSameAsBrute(grid, trimmed, 7_000, queriesAround(trimmed, 7_000, 300, 13));
      // A query right on a trimmed point finds a live one, or none.
      const onTrimmed = { x: points.x[10], y: points.y[10], scaleX: 1_000, scaleY: 1_000, radius: 1 };
      expect(grid.nearest(trimmed, onTrimmed)).toBe(bruteNearest(trimmed, 7_000, onTrimmed));
    });

    it('keeps a sliding window correct through the rebuilds trimming triggers', () => {
      const total = 40_000;
      const points = uniformPoints(total, 14);
      const grid = new SpatialGrid();
      const window = 4_000;
      grid.build(points, window);
      let start = 0;
      for (let end = window + 500; end <= total; end += 500) {
        // The store's view: the window's points from index 0.
        const view = { x: points.x.subarray(start, end), y: points.y.subarray(start, end) };
        grid.append(view, end - start);
        start += 500;
        const trimmed = { x: points.x.subarray(start, end), y: points.y.subarray(start, end) };
        grid.trimHead(500, trimmed);
        expect(grid.length).toBe(window);
        expectSameAsBrute(grid, trimmed, window, queriesAround(trimmed, window, 20, end));
      }
    });

    it('empties the grid when everything is trimmed', () => {
      const points = uniformPoints(100, 15);
      const grid = new SpatialGrid();
      grid.build(points, 100);
      grid.trimHead(Infinity, { x: points.x.subarray(100), y: points.y.subarray(100) });

      expect(grid.length).toBe(0);
      expect(grid.nearest(points, { x: 50, y: 50, scaleX: 1, scaleY: 1, radius: 1_000 })).toBe(-1);
    });
  });

  describe('groups', () => {
    it('skips the cells of excluded groups, so hovering a hidden dense cluster reads almost nothing', () => {
      const length = 100_000;
      const points = { ...clusteredPoints(length, 20), group: Uint32Array.from({ length }, (_, index) => index % 10) };
      const grid = new SpatialGrid();
      grid.build(points, length);
      let calls = 0;
      // Cluster 0, the densest, is hidden: group 0 is excluded from the mask and rejected exactly.
      const accept = (index: number) => {
        calls++;
        return points.group[index] !== 0;
      };
      const groups = ~groupBit(0);

      const core = { x: 0, y: 0, scaleX: 50, scaleY: 50, radius: 6, groups, accept };
      const hit = grid.nearest(points, core);
      // 10,000 points of cluster 0 lie within the radius; none of them is read.
      expect(calls).toBe(0);
      expect(hit).toBe(bruteNearest(points, length, core));

      for (const query of queriesAround(points, length, 200, 21)) {
        const filtered = { ...query, groups, accept };
        expect(grid.nearest(points, filtered)).toBe(bruteNearest(points, length, filtered));
      }
    });

    it('keeps group masks current through appends and subdivisions', () => {
      const length = 20_000;
      const points = { ...clusteredPoints(length, 22), group: Uint32Array.from({ length }, (_, index) => (index * 7) % 40) };
      const grid = new SpatialGrid();
      grid.build(points, 2_000);
      for (let end = 2_500; end <= length; end += 500) grid.append(points, end);
      // Groups 31 and up share bit 31, so `accept` decides between them.
      const accept = (index: number) => points.group[index] !== 3 && points.group[index] !== 35;
      const groups = ~groupBit(3);

      for (const query of queriesAround(points, length, 300, 23)) {
        const filtered = { ...query, groups, accept };
        expect(grid.nearest(points, filtered)).toBe(bruteNearest(points, length, filtered));
      }
    });

    it('returns nothing when every group is excluded', () => {
      const points = uniformPoints(1_000, 24);
      const grid = new SpatialGrid();
      grid.build(points, 1_000);

      expect(grid.nearest(points, { x: 50, y: 50, scaleX: 1, scaleY: 1, radius: 100, groups: 0 })).toBe(-1);
    });
  });

  describe('forEachInBox', () => {
    it('visits every point inside the box once, and none outside', () => {
      const points = clusteredPoints(20_000, 16);
      const grid = new SpatialGrid();
      grid.build(points, 10_000);
      grid.append(points, 20_000);
      const box = { xMin: 15, xMax: 75, yMin: -10, yMax: 40 };

      const visited: number[] = [];
      grid.forEachInBox(points, box, (index) => visited.push(index));
      const expected: number[] = [];
      for (let index = 0; index < 20_000; index++) {
        const px = points.x[index];
        const py = points.y[index];
        if (px >= box.xMin && px <= box.xMax && py >= box.yMin && py <= box.yMax) expected.push(index);
      }

      expect(visited.sort((a, b) => a - b)).toEqual(expected);
    });

    it('skips cells holding only excluded groups, without reading their points', () => {
      const length = 20_000;
      const points = clusteredPoints(length, 18);
      const group = Uint32Array.from({ length }, (_, index) => index % 10);
      const grid = new SpatialGrid();
      grid.build({ ...points, group }, length);
      const box = { xMin: -Infinity, xMax: Infinity, yMin: -Infinity, yMax: Infinity };
      const visited: number[] = [];
      // Groups match clusters here, so every group-3 point lies in cells of its own.
      grid.forEachInBox({ ...points, group }, box, (index) => visited.push(index), groupBit(3));

      expect(visited.length).toBeGreaterThanOrEqual(length / 10);
      expect(visited.length).toBeLessThan(length / 2);
      expect(visited.filter((index) => group[index] === 3)).toHaveLength(length / 10);
      const none: number[] = [];
      grid.forEachInBox(points, box, (index) => none.push(index), 0);
      expect(none).toEqual([]);
    });
  });

  describe('forEachInPolygon', () => {
    it('visits every point inside a lasso once, by the even-odd rule, and none outside', () => {
      const length = 30_000;
      const points = clusteredPoints(length, 19);
      const grid = new SpatialGrid();
      grid.build(points, length / 2);
      grid.append(points, length);
      grid.trimHead(1_000, { x: points.x.subarray(1_000), y: points.y.subarray(1_000) });
      const live = { x: points.x.subarray(1_000), y: points.y.subarray(1_000) };
      // A concave, self-crossing loop over clusters 1 to 4.
      const polygon = new PolygonTester([10, -40, 90, -40, 30, 0, 90, 40, 10, 40, 60, 0]);

      const visited: number[] = [];
      grid.forEachInPolygon(live, polygon, (index) => visited.push(index));
      const expected: number[] = [];
      for (let index = 0; index < length - 1_000; index++) {
        if (polygon.contains(live.x[index], live.y[index])) expected.push(index);
      }

      expect(expected.length).toBeGreaterThan(1_000);
      expect(visited.sort((a, b) => a - b)).toEqual(expected);
    });

    it('visits nothing for an empty polygon or an empty grid', () => {
      const points = uniformPoints(1_000, 20);
      const grid = new SpatialGrid();
      const visited: number[] = [];
      grid.forEachInPolygon(points, new PolygonTester([0, 0, 100, 100, 0, 100]), (index) => visited.push(index));
      grid.build(points, 1_000);
      grid.forEachInPolygon(points, new PolygonTester([0, 0, 100, 100]), (index) => visited.push(index));

      expect(visited).toEqual([]);
    });
  });

  describe('candidatesInRect', () => {
    it('bounds the points a region query reads, from zero for an empty grid to every point', () => {
      const points = uniformPoints(20_000, 21);
      const grid = new SpatialGrid();
      expect(grid.candidatesInRect({ xMin: 0, xMax: 100, yMin: 0, yMax: 100 })).toBe(0);
      grid.build(points, 20_000);
      const box = { xMin: 30, xMax: 45, yMin: 50, yMax: 70 };
      let read = 0;
      grid.forEachInBox(points, box, () => read++);

      const candidates = grid.candidatesInRect(box);

      expect(candidates).toBeGreaterThanOrEqual(read);
      expect(candidates).toBeLessThan(20_000 / 4);
      expect(grid.candidatesInRect({ xMin: -1, xMax: 101, yMin: -1, yMax: 101 })).toBe(20_000);
      expect(grid.candidatesInRect(box, 0)).toBe(0);
    });
  });

  it('copes with a very elongated extent', () => {
    const length = 20_000;
    const next = random(17);
    const x = new Float64Array(length);
    const y = new Float32Array(length);
    for (let index = 0; index < length; index++) {
      x[index] = next() * 1e9;
      y[index] = next() * 1e-3;
    }
    const grid = new SpatialGrid();
    grid.build({ x, y }, length);
    const points = { x, y };

    for (let query = 0; query < 200; query++) {
      const q = { x: next() * 1e9, y: next() * 1e-3, scaleX: 1e-6, scaleY: 1e5, radius: 8 };
      expect(grid.nearest({ x, y }, q)).toBe(bruteNearest(points, length, q));
    }
  });

  it('builds a million clustered points in linear time, and answers a query quickly', () => {
    const length = 1_000_000;
    const points = clusteredPoints(length, 18);
    const grid = new SpatialGrid();

    const started = performance.now();
    grid.build(points, length);
    const built = performance.now() - started;

    const queries = queriesAround(points, length, 200, 19);
    const queried = performance.now();
    for (const query of queries) grid.nearest(points, query);
    const perQuery = (performance.now() - queried) / queries.length;

    // Generous bounds for slow CI machines: a regression to O(n²) or a full scan per query is
    // orders of magnitude beyond them.
    expect(built).toBeLessThan(5_000);
    expect(perQuery).toBeLessThan(16);
    expectSameAsBrute(grid, points, length, queries.slice(0, 20));
  });
});
