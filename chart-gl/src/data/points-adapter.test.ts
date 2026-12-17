import { describe, expect, it } from 'vitest';

import { createColumnsStoreFromPoints, type XYPoint } from './points-adapter.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

describe('createColumnsStoreFromPoints', () => {
  it('copies { x, y } objects into a Float64 x column and a Float32 y column', () => {
    const store = createColumnsStoreFromPoints([
      { x: 1, y: 2 },
      { x: 2, y: 3 },
    ]);

    expect(store.kind).toBe('columns');
    expect(store.x).toBeInstanceOf(Float64Array);
    expect([...store.x]).toEqual([1, 2]);
    expect(store.y).toHaveLength(1);
    expect(store.y[0]).toBeInstanceOf(Float32Array);
    expect([...store.y[0]]).toEqual([2, 3]);
  });

  it('keeps no reference to the input points', () => {
    const points: { x: number; y: number }[] = [{ x: 1, y: 2 }];
    const store = createColumnsStoreFromPoints(points);

    points[0].x = 99;
    points.push({ x: 100, y: 0 });

    expect([...store.x]).toEqual([1]);
  });

  it('passes the options through', () => {
    const store = createColumnsStoreFromPoints([{ x: 1, y: 2 }], { ordered: true, id: 'loss' });

    expect(store.ordered).toBe(true);
    expect(store.id).toBe('loss');
  });

  it('creates an empty store from no points', () => {
    expect(createColumnsStoreFromPoints([]).length).toBe(0);
  });

  it('rejects input that is not an array of objects', () => {
    expect(() => createColumnsStoreFromPoints('points' as never)).toThrow(INVALID_DATA);
    expect(() => createColumnsStoreFromPoints([{ x: 1, y: 1 }, null] as unknown as XYPoint[])).toThrow(
      /index 1/,
    );
  });

  it('validates the order of an ordered store', () => {
    expect(() =>
      createColumnsStoreFromPoints(
        [
          { x: 2, y: 0 },
          { x: 1, y: 0 },
        ],
        { ordered: true },
      ),
    ).toThrow(INVALID_DATA);
  });
});
