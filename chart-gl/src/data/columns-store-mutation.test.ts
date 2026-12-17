import { describe, expect, it } from 'vitest';

import { createColumnsStore, type ColumnsStore } from './columns-store.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

const ramp = (length: number, start = 0) => Float64Array.from({ length }, (_, index) => start + index);

/** Everything observable about a store, to prove a rejected operation changed nothing. */
function snapshot(store: ColumnsStore) {
  return {
    length: store.length,
    revision: store.revision,
    origin: store.origin,
    pendingChanges: store.pendingChanges,
    x: [...store.x],
    y: store.y.map((column) => [...column]),
  };
}

/** Counts how often the store's x buffer is replaced while `grow` runs. */
function countReallocations(store: ColumnsStore, grow: () => void): number {
  const buffers = new Set([store.x.buffer]);
  grow();
  buffers.add(store.x.buffer);
  return buffers.size - 1;
}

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

describe('ColumnsStore append and prepend', () => {
  it('appends after the last point and prepends before the first, in every column', () => {
    const store = createColumnsStore({ x: [10, 11], y: [1, 2], size: [5, 6] });

    store.append({ x: [12, 13], y: [3, 4], size: [7, 8] });
    store.prepend({ x: [8, 9], y: [-1, 0], size: [3, 4] });

    expect([...store.x]).toEqual([8, 9, 10, 11, 12, 13]);
    expect([...store.y[0]]).toEqual([-1, 0, 1, 2, 3, 4]);
    expect([...store.size!]).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('copies batches, so later changes to them do not reach the store', () => {
    const store = createColumnsStore({ x: [0], y: [0] });
    const batch = { x: new Float64Array([1]), y: new Float32Array([1]) };

    store.append(batch);
    batch.x[0] = 99;
    batch.y[0] = 99;

    expect([...store.x]).toEqual([0, 1]);
    expect([...store.y[0]]).toEqual([0, 1]);
  });

  it('never writes into an adopted array, even where trimming left room in it', () => {
    const x = ramp(6);
    const y = new Float32Array(6);
    const store = createColumnsStore({ x, y });

    store.trimTail(2);
    store.trimHead(2);
    store.append({ x: [100, 101], y: [1, 1] });
    store.prepend({ x: [-100], y: [1] });

    expect([...x]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...y]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(store.x.buffer).not.toBe(x.buffer);
    expect([...store.x]).toEqual([-100, 2, 3, 100, 101]);
  });

  it('treats an empty batch as no change', () => {
    const store = createColumnsStore({ x: [0], y: [0] });
    store.acknowledgeSync();
    const before = snapshot(store);

    store.append({ x: [], y: [] });
    store.prepend({ x: [], y: [] });

    expect(snapshot(store)).toEqual(before);
  });

  it('inserts at index 0 as a prepend and at the length as an append', () => {
    const store = createColumnsStore({ x: [1], y: [1] });

    store.insert(0, { x: [0], y: [0] });
    store.insert(2, { x: [2], y: [2] });

    expect([...store.x]).toEqual([0, 1, 2]);
  });
});

describe('ColumnsStore growth', () => {
  it('reallocates logarithmically, not linearly, when an adopted array with no spare capacity grows', () => {
    const store = createColumnsStore({ x: ramp(1_000), y: new Float32Array(1_000) }, { ordered: true });
    const appends = 100_000;

    const reallocations = countReallocations(store, () => {
      for (let index = 0; index < appends; index++) store.append({ x: [1_000 + index], y: [index] });
    });

    // Doubling from 1,000 points to 101,000 needs ⌈log₂ 101⌉ = 7 reallocations.
    expect(reallocations).toBeGreaterThan(0);
    expect(reallocations).toBeLessThanOrEqual(Math.ceil(Math.log2((1_000 + appends) / 1_000)) + 1);
    expect(store.length).toBe(101_000);
    expect(store.x[100_999]).toBe(100_999);
  });

  it('reallocates logarithmically when prepending repeatedly', () => {
    const store = createColumnsStore({ x: ramp(1_000), y: new Float32Array(1_000) }, { ordered: true });

    const reallocations = countReallocations(store, () => {
      for (let index = 1; index <= 100_000; index++) store.prepend({ x: [-index], y: [0] });
    });

    expect(reallocations).toBeLessThanOrEqual(8);
    expect(store.x[0]).toBe(-100_000);
    expect(store.x[100_999]).toBe(999);
  });

  it('keeps a sliding window in the same buffers, shifting points instead of reallocating', () => {
    const store = createColumnsStore({ x: ramp(1_000), y: new Float32Array(1_000) }, { ordered: true });
    store.append({ x: [1_000], y: [0] }); // first growth: the store now owns its buffers
    let next = 1_001;

    const reallocations = countReallocations(store, () => {
      for (let step = 0; step < 20_000; step++) {
        store.append({ x: [next, next + 1, next + 2], y: [0, 0, 0] });
        next += 3;
        store.trimHead(3);
      }
    });

    expect(reallocations).toBe(0);
    expect(store.length).toBe(1_001);
    expect(store.x[0]).toBe(next - 1_001);
    expect(store.x[1_000]).toBe(next - 1);
  });

  it('matches a plain array model through a random mix of appends, prepends and trims', () => {
    const next = random(7);
    const store = createColumnsStore({ x: [0, 1, 2], y: [[0, 1, 2], [0.5, 1.5, 2.5]], category: [0, 1, 2] });
    const model = [0, 1, 2];

    // Adds and trims are equally likely, so the store random-walks around a few hundred points
    // and repeatedly empties, shifts and regrows its buffers.
    for (let step = 0; step < 1_000; step++) {
      const count = Math.floor(next() * 40);
      const values = Array.from({ length: count }, () => Math.floor(next() * 1_000));
      const operation = next();
      if (operation < 0.25) {
        store.append({ x: values, y: [values, values.map((value) => value + 0.5)], category: values });
        model.push(...values);
      } else if (operation < 0.5) {
        store.prepend({ x: values, y: [values, values.map((value) => value + 0.5)], category: values });
        model.unshift(...values);
      } else if (operation < 0.75) {
        store.trimHead(count);
        model.splice(0, count);
      } else {
        store.trimTail(count);
        model.splice(Math.max(0, model.length - count), count);
      }

      expect(store.length).toBe(model.length);
      expect([...store.x]).toEqual(model);
      expect([...store.y[0]]).toEqual(model);
      expect([...store.y[1]]).toEqual(model.map((value) => value + 0.5));
      expect([...store.category!]).toEqual(model);
    }
  });
});

describe('ColumnsStore batch validation', () => {
  it('rejects a batch missing one of the store y columns', () => {
    const store = createColumnsStore({ x: [0], y: [[0], [0]] });

    expect(() => store.append({ x: [1], y: [1] })).toThrow(INVALID_DATA);
  });

  it('rejects a batch missing an extra column the store has, or adding one it lacks', () => {
    const store = createColumnsStore({ x: [0], y: [0], y0: [0] });

    expect(() => store.append({ x: [1], y: [1] })).toThrow(/"y0" is missing/);
    expect(() => store.append({ x: [1], y: [1], y0: [0], size: [1] })).toThrow(/"size"/);
  });

  it('rejects a batch whose columns differ in length, leaving the store unchanged', () => {
    const store = createColumnsStore({ x: [0], y: [0] });
    const before = snapshot(store);

    expect(() => store.append({ x: [1, 2], y: [1] })).toThrow(INVALID_DATA);
    expect(() => store.prepend({ x: [-1], y: [1, 2] })).toThrow(INVALID_DATA);
    expect(snapshot(store)).toEqual(before);
  });

  it('names the batch in its error messages', () => {
    const store = createColumnsStore({ x: [0], y: [0] }, { id: 'loss' });

    expect(() => store.append({ x: [1, 2], y: [1] })).toThrow('columns store "loss", appended batch');
    expect(() => store.prepend({ x: [1, 2], y: [1] })).toThrow('columns store "loss", prepended batch');
  });
});

describe('ColumnsStore ordered boundaries', () => {
  it('rejects an appended batch starting below the last x, leaving the store unchanged', () => {
    const store = createColumnsStore({ x: [30, 40, 50], y: [0, 0, 0] }, { ordered: true });
    const before = snapshot(store);

    expect(() => store.append({ x: [40, 60], y: [0, 0] })).toThrow(INVALID_DATA);
    expect(snapshot(store)).toEqual(before);
  });

  it('rejects a prepended batch ending above the first x', () => {
    const store = createColumnsStore({ x: [30, 40, 50], y: [0, 0, 0] }, { ordered: true });

    expect(() => store.prepend({ x: [10, 31], y: [0, 0] })).toThrow(INVALID_DATA);
    expect(() => store.append({ x: [Number.NaN], y: [0] })).toThrow(INVALID_DATA);
  });

  it('accepts batches that touch the boundary with an equal x', () => {
    const store = createColumnsStore({ x: [30, 40, 50], y: [0, 0, 0] }, { ordered: true });

    store.append({ x: [50, 51], y: [0, 0] });
    store.prepend({ x: [29, 30], y: [0, 0] });

    expect([...store.x]).toEqual([29, 30, 30, 40, 50, 50, 51]);
  });

  it('does not check boundaries on an unordered store', () => {
    const store = createColumnsStore({ x: [30, 40, 50], y: [0, 0, 0] });

    store.append({ x: [0], y: [0] });
    store.prepend({ x: [100], y: [0] });

    expect([...store.x]).toEqual([100, 30, 40, 50, 0]);
  });
});

describe('ColumnsStore trimming', () => {
  it('trims either end by count', () => {
    const store = createColumnsStore({ x: ramp(10), y: new Float32Array(10) });

    store.trimHead(3);
    store.trimTail(2);

    expect([...store.x]).toEqual([3, 4, 5, 6, 7]);
  });

  it('empties the store when trimming more points than it holds', () => {
    const head = createColumnsStore({ x: ramp(5), y: new Float32Array(5) });
    const tail = createColumnsStore({ x: ramp(5), y: new Float32Array(5) });
    const all = createColumnsStore({ x: ramp(5), y: new Float32Array(5) });

    head.trimHead(8);
    tail.trimTail(8);
    all.trimHead(Infinity);

    expect([head.length, tail.length, all.length]).toEqual([0, 0, 0]);
    expect(head.x).toHaveLength(0);
  });

  it('grows again after being emptied', () => {
    const store = createColumnsStore({ x: ramp(5), y: new Float32Array(5) }, { ordered: true });

    store.trimHead(5);
    store.append({ x: [1], y: [1] });
    store.prepend({ x: [0], y: [0] });

    expect([...store.x]).toEqual([0, 1]);
  });

  it('rejects negative and fractional counts', () => {
    const store = createColumnsStore({ x: ramp(5), y: new Float32Array(5) });

    expect(() => store.trimHead(-1)).toThrow(INVALID_DATA);
    expect(() => store.trimTail(1.5)).toThrow(INVALID_DATA);
    expect(() => store.trimTail(Number.NaN)).toThrow(INVALID_DATA);
    expect(store.length).toBe(5);
  });

  it('removes an index range that touches the head or the tail', () => {
    const store = createColumnsStore({ x: ramp(10), y: new Float32Array(10) });

    store.remove(0, 2);
    store.remove(6, 8);
    store.remove(5, 100);

    expect([...store.x]).toEqual([2, 3, 4, 5, 6]);
  });
});

describe('ColumnsStore mid-store operations', () => {
  it('rejects inserting in the middle, leaving the store and its pending changes unchanged', () => {
    const store = createColumnsStore({ x: ramp(10), y: new Float32Array(10) });
    store.acknowledgeSync();
    store.append({ x: [10], y: [0] });
    const before = snapshot(store);

    expect(() => store.insert(5, { x: [4.5], y: [0] })).toThrow(INVALID_DATA);
    expect(() => store.insert(5, { x: [4.5], y: [0] })).toThrow(/middle/);
    expect(snapshot(store)).toEqual(before);
  });

  it('rejects deleting from the middle, leaving the store and its pending changes unchanged', () => {
    const store = createColumnsStore({ x: ramp(10), y: new Float32Array(10) });
    store.acknowledgeSync();
    store.trimHead(1);
    const before = snapshot(store);

    expect(() => store.remove(2, 5)).toThrow(INVALID_DATA);
    expect(() => store.remove(2, 5)).toThrow(/middle/);
    expect(snapshot(store)).toEqual(before);
  });

  it('rejects indices outside the store or not integers', () => {
    const store = createColumnsStore({ x: ramp(3), y: new Float32Array(3) });

    expect(() => store.insert(4, { x: [9], y: [0] })).toThrow(INVALID_DATA);
    expect(() => store.insert(-1, { x: [9], y: [0] })).toThrow(INVALID_DATA);
    expect(() => store.remove(-1, 2)).toThrow(INVALID_DATA);
    expect(() => store.remove(2, 1)).toThrow(INVALID_DATA);
    expect(() => store.remove(0.5, 2)).toThrow(INVALID_DATA);
    expect(store.length).toBe(3);
  });
});

describe('ColumnsStore.replace', () => {
  it('adopts the new arrays and may change the columns', () => {
    const store = createColumnsStore({ x: [0, 1], y: [0, 1] });
    const x = ramp(3);
    const layers = [new Float32Array(3), new Float32Array(3)];
    const color = new Float32Array(3);

    store.replace({ x, y: layers, color });

    expect(store.x).toBe(x);
    expect(store.y[1]).toBe(layers[1]);
    expect(store.color).toBe(color);
    expect(store.length).toBe(3);
  });

  it('keeps the store ordered and validates the replacement the same way, leaving the store unchanged on error', () => {
    const store = createColumnsStore({ x: [0, 1], y: [0, 1] }, { ordered: true });
    const before = snapshot(store);

    expect(() => store.replace({ x: [0, 1, 2], y: [0, 1] })).toThrow(INVALID_DATA);
    expect(snapshot(store)).toEqual(before);
    expect(store.ordered).toBe(true);
  });

  it('accepts appends of the new shape afterwards', () => {
    const store = createColumnsStore({ x: [0, 1], y: [0, 1] });
    store.replace({ x: [0], y: [[0], [0]], size: [1] });

    store.append({ x: [1], y: [[1], [1]], size: [2] });

    expect(store.length).toBe(2);
    expect([...store.size!]).toEqual([1, 2]);
  });
});
