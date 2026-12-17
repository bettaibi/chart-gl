import { describe, expect, it } from 'vitest';

import { createColumnsStore } from './columns-store.js';
import { chooseXOrigin } from './x-origin.js';

const EPOCH_MS = 1.7e12;

describe('chooseXOrigin', () => {
  it('chooses the integer nearest the midpoint of the first and last values', () => {
    expect(chooseXOrigin([10, 11, 20])).toBe(15);
    expect(chooseXOrigin([1, 2])).toBe(2);
    expect(chooseXOrigin([0.25, 0.5])).toBe(0);
    expect(chooseXOrigin([-3, -2])).toBe(-2);
    expect(Object.is(chooseXOrigin([-0.75, 0]), 0)).toBe(true);
  });

  it('skips non-finite values at either end', () => {
    expect(chooseXOrigin([Number.NaN, 100, 200, Infinity])).toBe(150);
  });

  it('has no origin to offer without a finite value', () => {
    expect(chooseXOrigin([])).toBeUndefined();
    expect(chooseXOrigin([Number.NaN, Number.NaN])).toBeUndefined();
  });
});

describe('ColumnsStore origin and precision', () => {
  it('gives distinct, exact Float32 relative values for epoch milliseconds at 1 ms spacing', () => {
    const count = 100_000;
    const x = Float64Array.from({ length: count }, (_, index) => EPOCH_MS + index);
    const store = createColumnsStore({ x, y: new Float32Array(count) }, { ordered: true });

    const relative = store.relativeX();

    for (let index = 0; index < count; index++) {
      // Exactly representable: the Float32 value equals the exact Float64 difference.
      expect(relative[index]).toBe(x[index] - store.origin);
      if (index > 0) expect(relative[index]).toBeGreaterThan(relative[index - 1]);
    }
  });

  it('keeps integer x exact within 2^24 of the origin on either side', () => {
    const origin = EPOCH_MS;
    const x = new Float64Array([origin - 2 ** 24, origin - 2 ** 24 + 1, origin, origin + 2 ** 24 - 1, origin + 2 ** 24]);
    const store = createColumnsStore({ x, y: new Float32Array(5) }, { ordered: true });

    expect(store.origin).toBe(origin);
    expect([...store.relativeX()]).toEqual([-(2 ** 24), -(2 ** 24) + 1, 0, 2 ** 24 - 1, 2 ** 24]);
  });

  it('keeps the origin chosen at load across appends, prepends and trims', () => {
    const store = createColumnsStore({ x: [EPOCH_MS, EPOCH_MS + 10], y: [0, 0] }, { ordered: true });
    const { origin } = store;

    store.append({ x: [EPOCH_MS + 1e9], y: [0] });
    store.prepend({ x: [EPOCH_MS - 1e9], y: [0] });
    store.trimHead(2);

    expect(store.origin).toBe(origin);
    // Beyond 2^24 from the origin, Float32 rounds: 1e9 - 5 becomes 1e9.
    expect([...store.relativeX()]).toEqual([5, Math.fround(1e9 - 5)]);
  });

  it('chooses the origin again on a full replacement', () => {
    const store = createColumnsStore({ x: [0, 10], y: [0, 0] });

    store.replace({ x: [EPOCH_MS, EPOCH_MS + 2], y: [0, 0] });

    expect(store.origin).toBe(EPOCH_MS + 1);
  });

  it('takes the origin from the first batch when created empty, and reports a full replacement', () => {
    const store = createColumnsStore({ x: [], y: [] }, { ordered: true });
    store.acknowledgeSync();
    expect(store.origin).toBe(0);

    store.append({ x: [EPOCH_MS, EPOCH_MS + 1], y: [0, 0] });

    expect(store.origin).toBe(EPOCH_MS + 1);
    expect(store.pendingChanges.replaced).toBe(true);
    expect([...store.relativeX()]).toEqual([-1, 0]);
  });

  it('keeps the origin once chosen, even after the store is trimmed empty', () => {
    const store = createColumnsStore({ x: [100, 200], y: [0, 0] }, { ordered: true });
    store.trimHead(Infinity);
    store.acknowledgeSync();

    store.append({ x: [EPOCH_MS], y: [0] });

    expect(store.origin).toBe(150);
    expect(store.pendingChanges).toMatchObject({ replaced: false, addedAtTail: 1 });
  });

  it('waits for a finite x when the data has none', () => {
    const store = createColumnsStore({ x: [Number.NaN], y: [0] });
    expect(store.origin).toBe(0);

    store.append({ x: [40, 60], y: [0, 0] });

    expect(store.origin).toBe(50);
  });
});
