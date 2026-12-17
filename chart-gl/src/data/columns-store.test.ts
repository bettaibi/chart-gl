import { describe, expect, it } from 'vitest';

import { ChartGLError } from './chart-gl-error.js';
import { createColumnsStore } from './columns-store.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

const ramp = (length: number, start = 0) => Float64Array.from({ length }, (_, index) => start + index);

describe('createColumnsStore: adoption', () => {
  it('adopts 10M-point typed arrays by reference, without copying them', () => {
    const x = new Float64Array(10_000_000);
    const y = new Float32Array(10_000_000);

    const store = createColumnsStore({ x, y });

    expect(store.x).toBe(x);
    expect(store.y[0]).toBe(y);
    expect(store.length).toBe(10_000_000);
  });

  it('adopts extra columns of their declared element types', () => {
    const y0 = new Float32Array(3);
    const category = new Uint32Array(3);
    const size = new Float32Array(3);
    const color = new Float32Array(3);

    const store = createColumnsStore({ x: ramp(3), y: new Float32Array(3), y0, category, size, color });

    expect(store.y0).toBe(y0);
    expect(store.category).toBe(category);
    expect(store.size).toBe(size);
    expect(store.color).toBe(color);
  });

  it('copies other numeric input once into the declared element types', () => {
    const x = new Float32Array([1, 2, 3]);
    const y = new Float64Array([0.5, 1.5, 2.5]);

    const store = createColumnsStore({ x, y, category: [0, 1, 2], size: [1, 2, 3] });

    expect(store.x).toBeInstanceOf(Float64Array);
    expect(store.x).not.toBe(x);
    expect([...store.x]).toEqual([1, 2, 3]);
    expect(store.y[0]).toBeInstanceOf(Float32Array);
    expect([...store.y[0]]).toEqual([0.5, 1.5, 2.5]);
    expect(store.category).toBeInstanceOf(Uint32Array);
    expect([...store.category!]).toEqual([0, 1, 2]);
    expect(store.size).toBeInstanceOf(Float32Array);
  });

  it('leaves absent extra columns undefined', () => {
    const store = createColumnsStore({ x: [1], y: [1] });

    expect(store.y0).toBeUndefined();
    expect(store.category).toBeUndefined();
    expect(store.size).toBeUndefined();
    expect(store.color).toBeUndefined();
  });

  it('defaults to unordered, with no id', () => {
    const store = createColumnsStore({ x: [1], y: [1] });

    expect(store.kind).toBe('columns');
    expect(store.ordered).toBe(false);
    expect(store.id).toBeUndefined();
  });

  it('accepts an empty store', () => {
    const store = createColumnsStore({ x: [], y: [] });

    expect(store.length).toBe(0);
    expect(store.x).toHaveLength(0);
    expect(store.y).toHaveLength(1);
  });
});

describe('createColumnsStore: several y columns', () => {
  it('reads three y columns against one shared x', () => {
    const x = ramp(4);
    const layers = [new Float32Array([1, 2, 3, 4]), new Float32Array([5, 6, 7, 8]), new Float32Array([9, 8, 7, 6])];

    const store = createColumnsStore({ x, y: layers });

    expect(store.y).toHaveLength(3);
    layers.forEach((layer, index) => expect(store.y[index]).toBe(layer));
    expect(store.y.every((column) => column.length === store.x.length)).toBe(true);
  });

  it('reads a number[] as one column and an array of columns as several', () => {
    expect(createColumnsStore({ x: [1, 2], y: [3, 4] }).y).toHaveLength(1);
    expect(
      createColumnsStore({
        x: [1, 2],
        y: [
          [3, 4],
          [5, 6],
        ],
      }).y,
    ).toHaveLength(2);
  });

  it('keeps every y column the same length through appends and trims', () => {
    const store = createColumnsStore({ x: ramp(3), y: [new Float32Array(3), new Float32Array(3)] });

    store.append({ x: [3, 4], y: [new Float32Array(2), new Float32Array(2)] });
    store.trimHead(1);

    expect(store.length).toBe(4);
    expect(store.y.map((column) => column.length)).toEqual([4, 4]);
  });
});

describe('createColumnsStore: structural validation', () => {
  it('rejects columns of unequal length, naming the store and column but no values', () => {
    let error: unknown;
    try {
      createColumnsStore({ x: ramp(100, 1234.5), y: new Float32Array(99).fill(98.25) }, { id: 'loss' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ChartGLError);
    expect(error).toMatchObject({ code: 'INVALID_DATA' });
    const { message } = error as ChartGLError;
    expect(message).toContain('"loss"');
    expect(message).toContain('"y"');
    expect(message).not.toMatch(/1234|98\.25/);
  });

  it('rejects an extra column of the wrong length', () => {
    expect(() => createColumnsStore({ x: ramp(3), y: new Float32Array(3), size: [1, 2] })).toThrow(INVALID_DATA);
  });

  it('rejects one of several y columns with the wrong length', () => {
    expect(() => createColumnsStore({ x: ramp(3), y: [new Float32Array(3), new Float32Array(2)] })).toThrow(
      /column "y\[1\]"/,
    );
  });

  it('rejects missing required columns', () => {
    expect(() => createColumnsStore({ y: [1] } as never)).toThrow(INVALID_DATA);
    expect(() => createColumnsStore({ x: [1] } as never)).toThrow(INVALID_DATA);
    expect(() => createColumnsStore(null as never)).toThrow(INVALID_DATA);
  });

  it('rejects columns that are not numeric arrays', () => {
    expect(() => createColumnsStore({ x: '123' as never, y: [1, 2, 3] })).toThrow(INVALID_DATA);
    expect(() => createColumnsStore({ x: [1], y: new BigInt64Array(1) as never })).toThrow(INVALID_DATA);
    expect(() => createColumnsStore({ x: [1], y: [1], color: {} as never })).toThrow(INVALID_DATA);
    expect(() => createColumnsStore({ x: [1], y: [[1], null] as never })).toThrow(INVALID_DATA);
  });

  it('accepts non-monotonic x in an unordered (scatter) store', () => {
    const store = createColumnsStore({ x: [5, 1, 3], y: [1, 2, 3] });

    expect([...store.x]).toEqual([5, 1, 3]);
  });
});

describe('ColumnsStore column views', () => {
  it('serves trimmed adopted columns as views of the caller arrays, without copying', () => {
    const x = ramp(10);
    const y = new Float32Array(10).map((_, index) => index * 2);
    const store = createColumnsStore({ x, y });

    store.trimHead(2);
    store.trimTail(3);

    expect(store.x.buffer).toBe(x.buffer);
    expect(store.y[0].buffer).toBe(y.buffer);
    expect([...store.x]).toEqual([2, 3, 4, 5, 6]);
    expect([...store.y[0]]).toEqual([4, 6, 8, 10, 12]);
  });

  it('serves views covering exactly the current points after growth', () => {
    const store = createColumnsStore({ x: [0, 1], y: [0, 1] });

    store.append({ x: [2], y: [2] });

    expect(store.x).toHaveLength(3);
    expect([...store.x]).toEqual([0, 1, 2]);
  });
});

describe('ColumnsStore.relativeX', () => {
  it('returns x minus the origin as Float32 values', () => {
    const store = createColumnsStore({ x: [1000, 1001, 1003], y: [0, 0, 0] });

    expect(store.origin).toBe(1002);
    expect([...store.relativeX()]).toEqual([-2, -1, 1]);
    expect([...store.relativeX(1, 3)]).toEqual([-1, 1]);
  });

  it('writes into a target from index 0', () => {
    const store = createColumnsStore({ x: [10, 20, 30], y: [0, 0, 0] });
    const target = new Float32Array(5).fill(-1);

    const result = store.relativeX(1, 3, target);

    expect(result).toBe(target);
    expect([...target]).toEqual([0, 10, -1, -1, -1]);
  });

  it('reads the current points after trims and growth', () => {
    const store = createColumnsStore({ x: [0, 1, 2], y: [0, 0, 0] });
    store.trimHead(1);
    store.append({ x: [3], y: [0] });

    expect([...store.relativeX()]).toEqual([0, 1, 2]);
  });

  it('rejects ranges outside the store and targets that are too short', () => {
    const store = createColumnsStore({ x: [0, 1, 2], y: [0, 0, 0] });

    expect(() => store.relativeX(0, 4)).toThrow(INVALID_DATA);
    expect(() => store.relativeX(2, 1)).toThrow(INVALID_DATA);
    expect(() => store.relativeX(-1)).toThrow(INVALID_DATA);
    expect(() => store.relativeX(0, 3, new Float32Array(2))).toThrow(INVALID_DATA);
  });
});
