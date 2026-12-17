import { describe, expect, it } from 'vitest';

import { ColumnsPointIndex } from './columns-point-index.js';
import { PolygonTester } from './polygon.js';
import { createColumnsStore, type ReadonlyColumnsStore } from './columns-store.js';
import { prepareRegion } from './selection-region.js';
import { groupBit, type NearestPointQuery } from './spatial-grid.js';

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

function batch(length: number, seed: number, offset = 0) {
  const next = random(seed);
  return {
    x: Float64Array.from({ length }, () => offset + next() * 100),
    y: Float32Array.from({ length }, () => next() * 100),
    category: Uint32Array.from({ length }, () => Math.floor(next() * 5)),
  };
}

/** The reference: a scan of the store's current points, lowest index on ties. */
function brute(store: ReadonlyColumnsStore, query: NearestPointQuery): number {
  let best = -1;
  let bestSquared = query.radius * query.radius;
  const y = store.y[0];
  for (let index = 0; index < store.length; index++) {
    const dx = (store.x[index] - query.x) * query.scaleX;
    const dy = (y[index] - query.y) * query.scaleY;
    const squared = dx * dx + dy * dy;
    if (!Number.isFinite(squared) || squared > bestSquared || (best !== -1 && squared === bestSquared)) continue;
    if (query.accept !== undefined && !query.accept(index)) continue;
    best = index;
    bestSquared = squared;
  }
  return best;
}

function queries(count: number, seed: number): NearestPointQuery[] {
  const next = random(seed);
  return Array.from({ length: count }, () => ({
    x: -10 + next() * 220,
    y: -10 + next() * 120,
    scaleX: 2 + next() * 10,
    scaleY: 2 + next() * 10,
    radius: 4 + next() * 8,
  }));
}

function expectMatches(index: ColumnsPointIndex, store: ReadonlyColumnsStore, seed: number) {
  index.sync(store);
  for (const query of queries(150, seed)) expect(index.nearest(query), JSON.stringify(query)).toBe(brute(store, query));
}

describe('ColumnsPointIndex', () => {
  it('indexes a store, and answers -1 before any sync', () => {
    const store = createColumnsStore(batch(5_000, 1));
    const index = new ColumnsPointIndex();

    expect(index.nearest({ x: 50, y: 50, scaleX: 1, scaleY: 1, radius: 10 })).toBe(-1);
    expectMatches(index, store, 2);
    expect(index.store).toBe(store);
  });

  it('follows appends, without waiting for the frame to acknowledge the store', () => {
    const store = createColumnsStore(batch(2_000, 3));
    const index = new ColumnsPointIndex();
    index.sync(store);

    store.append(batch(500, 4, 100));
    expectMatches(index, store, 5);
    // A frame acknowledging the store doesn't hide later changes from the index.
    store.acknowledgeSync();
    store.append(batch(1, 6, 50));
    index.sync(store);
    const last = { x: store.x[store.length - 1], y: store.y[0][store.length - 1], scaleX: 1e6, scaleY: 1e6, radius: 0.5 };
    expect(index.nearest(last)).toBe(store.length - 1);
  });

  it('never returns trimmed points, from either end', () => {
    const store = createColumnsStore(batch(4_000, 7));
    const index = new ColumnsPointIndex();
    index.sync(store);

    store.trimHead(1_000);
    expectMatches(index, store, 8);
    store.trimTail(1_000);
    expectMatches(index, store, 9);
    store.trimHead(Infinity);
    index.sync(store);
    expect(index.nearest({ x: 50, y: 50, scaleX: 1, scaleY: 1, radius: 1_000 })).toBe(-1);
  });

  it('keeps a streamed sliding window correct', () => {
    const store = createColumnsStore(batch(3_000, 10));
    const index = new ColumnsPointIndex();
    index.sync(store);

    for (let step = 0; step < 30; step++) {
      store.append(batch(400, 11 + step, step * 5));
      store.trimHead(400);
      if (step % 3 === 0) store.acknowledgeSync();
      expectMatches(index, store, 100 + step);
    }
  });

  it('rebuilds after a prepend, a replacement or a new store', () => {
    const store = createColumnsStore(batch(2_000, 12));
    const index = new ColumnsPointIndex();
    index.sync(store);

    store.prepend(batch(300, 13, 50));
    expectMatches(index, store, 14);
    store.replace(batch(1_000, 15, 30));
    expectMatches(index, store, 16);
    const other = createColumnsStore(batch(800, 17));
    expectMatches(index, other, 18);
  });

  it('follows a custom store, whose changes it can only see through its revision', () => {
    const real = createColumnsStore(batch(1_000, 19));
    let revision = 1;
    const custom: ReadonlyColumnsStore = {
      kind: 'columns',
      id: 'custom',
      ordered: false,
      get length() {
        return real.length;
      },
      get revision() {
        return revision;
      },
      get x() {
        return real.x;
      },
      get y() {
        return real.y;
      },
      y0: undefined,
      category: undefined,
      size: undefined,
      color: undefined,
      origin: 0,
      pendingChanges: { replaced: false, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0 },
      relativeX: () => new Float32Array(0),
    };
    const index = new ColumnsPointIndex();
    expectMatches(index, custom, 20);

    real.append(batch(200, 21, 100));
    revision = 2;
    expectMatches(index, custom, 22);
  });

  it('groups points by category when asked', () => {
    const data = batch(5_000, 23);
    const store = createColumnsStore(data);
    const index = new ColumnsPointIndex({ groupByCategory: true });
    index.sync(store);
    const accept = (point: number) => store.category![point] !== 2;

    for (const query of queries(150, 24)) {
      const filtered = { ...query, groups: ~groupBit(2), accept };
      expect(index.nearest(filtered)).toBe(brute(store, filtered));
    }
  });

  it('visits the points inside a box', () => {
    const store = createColumnsStore(batch(3_000, 25));
    const index = new ColumnsPointIndex();
    index.sync(store);
    const box = { xMin: 20, xMax: 40, yMin: 10, yMax: 70 };

    const visited: number[] = [];
    index.forEachInBox(box, (point) => visited.push(point));
    const expected: number[] = [];
    for (let point = 0; point < store.length; point++) {
      const x = store.x[point];
      const y = store.y[0][point];
      if (x >= box.xMin && x <= box.xMax && y >= box.yMin && y <= box.yMax) expected.push(point);
    }
    expect(visited.sort((a, b) => a - b)).toEqual(expected);
  });

  it('selects the points inside a box, ascending, with the filter applied', () => {
    const store = createColumnsStore(batch(3_000, 28));
    const index = new ColumnsPointIndex({ groupByCategory: true });
    index.sync(store);
    const box = { xMin: 20, xMax: 60, yMin: 10, yMax: 70 };
    const accept = (point: number) => store.category![point] !== 2;

    const selected = index.selectInBox(box, { groups: ~groupBit(2), accept });
    const expected: number[] = [];
    for (let point = 0; point < store.length; point++) {
      const x = store.x[point];
      const y = store.y[0][point];
      if (x >= box.xMin && x <= box.xMax && y >= box.yMin && y <= box.yMax && accept(point)) expected.push(point);
    }
    expect(selected).toBeInstanceOf(Uint32Array);
    expect([...selected]).toEqual(expected);
  });

  it('selects the points inside a polygon, ascending, after streaming', () => {
    const store = createColumnsStore(batch(4_000, 29));
    const index = new ColumnsPointIndex();
    index.sync(store);
    store.append(batch(1_000, 30));
    store.trimHead(700);
    index.sync(store);
    const polygon = new PolygonTester([10, 10, 90, 20, 50, 50, 90, 80, 10, 90]);

    const selected = index.selectInPolygon(polygon);
    const expected: number[] = [];
    for (let point = 0; point < store.length; point++) {
      if (polygon.contains(store.x[point], store.y[0][point])) expected.push(point);
    }
    expect(expected.length).toBeGreaterThan(100);
    expect([...selected]).toEqual(expected);
  });

  it('selects every point, in order, for a region around the whole cloud', () => {
    const store = createColumnsStore(batch(10_000, 31));
    const index = new ColumnsPointIndex();
    index.sync(store);

    const all = index.selectInPolygon(new PolygonTester([-1, -1, 101, -1, 101, 101, -1, 101]));
    expect(all).toHaveLength(10_000);
    expect(all.every((point, position) => point === position)).toBe(true);
  });

  it.each([
    ['a small box, through the grid', { xMin: 20, xMax: 35, yMin: 40, yMax: 52 }],
    ['a box over most points, by a linear pass', { xMin: 5, xMax: 95, yMin: -10, yMax: 90 }],
  ])('agrees with a scan for %s, skipping non-finite points and applying the filter after a trim', (_case, box) => {
    const data = batch(6_000, 33);
    for (let point = 0; point < data.x.length; point += 97) data.x[point] = Number.NaN;
    const store = createColumnsStore(data);
    const index = new ColumnsPointIndex({ groupByCategory: true });
    index.sync(store);
    store.trimHead(500);
    store.append(batch(800, 34));
    index.sync(store);
    const accept = (point: number) => store.category![point] !== 3;
    const lasso = new PolygonTester([box.xMin, box.yMin, box.xMax, box.yMin, (box.xMin + box.xMax) / 2, box.yMax]);

    const inBox = index.selectInBox(box, { groups: ~groupBit(3), accept });
    const inLasso = index.selectInPolygon(lasso, { groups: ~groupBit(3), accept });

    const boxExpected: number[] = [];
    const lassoExpected: number[] = [];
    for (let point = 0; point < store.length; point++) {
      const x = store.x[point];
      const y = store.y[0][point];
      if (!accept(point) || !Number.isFinite(x)) continue;
      if (x >= box.xMin && x <= box.xMax && y >= box.yMin && y <= box.yMax) boxExpected.push(point);
      if (lasso.contains(x, y)) lassoExpected.push(point);
    }
    expect(boxExpected.length).toBeGreaterThan(50);
    expect(lassoExpected.length).toBeGreaterThan(25);
    expect([...inBox]).toEqual(boxExpected);
    expect([...inLasso]).toEqual(lassoExpected);
  });

  it('selects nothing before a sync, or with an empty polygon', () => {
    const index = new ColumnsPointIndex();
    expect(index.selectInBox({ xMin: 0, xMax: 100, yMin: 0, yMax: 100 })).toHaveLength(0);
    index.sync(createColumnsStore(batch(100, 32)));
    expect(index.selectInPolygon(new PolygonTester([0, 0, 100, 100]))).toHaveLength(0);
  });

  it('selects in a prepared box or lasso region as selectInBox and selectInPolygon do', () => {
    const store = createColumnsStore(batch(5_000, 41));
    const index = new ColumnsPointIndex({ groupByCategory: true });
    index.sync(store);
    const category = store.category!;
    const filter = { groups: ~groupBit(1), accept: (at: number) => category[at] !== 1 };
    const box = { xMin: 20, xMax: 60, yMin: 10, yMax: 45 };
    const lasso = [
      { x: 10, y: 10 },
      { x: 80, y: 20 },
      { x: 50, y: 90 },
    ];

    expect(Array.from(index.selectInRegion(prepareRegion({ shape: 'box', ...box })!, filter))).toEqual(
      Array.from(index.selectInBox(box, filter)),
    );
    expect(Array.from(index.selectInRegion(prepareRegion({ shape: 'lasso', points: lasso })!, filter))).toEqual(
      Array.from(index.selectInPolygon(new PolygonTester([10, 10, 80, 20, 50, 90]), filter)),
    );
  });

  it('forgets the store on release', () => {
    const store = createColumnsStore(batch(1_000, 26));
    const index = new ColumnsPointIndex();
    index.sync(store);
    index.release();

    expect(index.store).toBeUndefined();
    expect(index.nearest({ x: 50, y: 50, scaleX: 1, scaleY: 1, radius: 1_000 })).toBe(-1);
    expectMatches(index, store, 27);
  });
});
