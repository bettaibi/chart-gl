import { createColumnsStore, type ColumnsStore, type ColumnsStoreOptions } from './columns-store.js';
import { describeStore, invalidData } from './validation.js';

/** One point of the plain-object input format that time-chart used. */
export interface XYPoint {
  /** The point's x value. */
  readonly x: number;
  /** The point's y value. */
  readonly y: number;
}

/**
 * Creates a columns store from plain `{ x, y }` objects, copying them once into a Float64 `x`
 * column and a Float32 `y` column. The store keeps no reference to `points`.
 *
 * Prefer {@link createColumnsStore} with typed arrays for large data: one JavaScript object per
 * point costs several times the memory and is slow to create.
 *
 * @param points - The points, in store order.
 * @param options - See {@link ColumnsStoreOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if `points` is not an array or an entry is not an
 *   object, or, for an ordered store in a development build, the x values aren't non-decreasing.
 */
export function createColumnsStoreFromPoints(
  points: readonly XYPoint[],
  options: ColumnsStoreOptions = {},
): ColumnsStore {
  const subject = describeStore('columns', options.id);
  if (!Array.isArray(points)) throw invalidData(subject, 'expected an array of { x, y } points.');
  const x = new Float64Array(points.length);
  const y = new Float32Array(points.length);
  for (let index = 0; index < points.length; index++) {
    const point: unknown = points[index];
    if (typeof point !== 'object' || point === null) {
      throw invalidData(subject, `the point at index ${index} is not an { x, y } object.`);
    }
    x[index] = (point as XYPoint).x;
    y[index] = (point as XYPoint).y;
  }
  return createColumnsStore({ x, y }, options);
}
