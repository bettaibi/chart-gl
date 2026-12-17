import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from './chart-gl-error.js';
import { createColumnsStore } from './columns-store.js';
import { createMatrixStore } from './matrix-store.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

function thrownBy(action: () => unknown): ChartGLError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ChartGLError);
    return error as ChartGLError;
  }
  throw new Error('expected the action to throw');
}

/** A Float64Array that counts how many of its elements are read. */
function countingArray(values: number[]) {
  const target = Float64Array.from(values);
  const counter = { reads: 0 };
  const array = new Proxy(target, {
    get(object, property) {
      if (typeof property === 'string' && /^\d+$/.test(property)) counter.reads += 1;
      return Reflect.get(object, property);
    },
  });
  return { array, counter };
}

// Structural checks that run in every build (FEAT-002 FR 6).
function structuralChecks() {
  it('rejects columns of unequal length', () => {
    expect(() => createColumnsStore({ x: new Float64Array(100), y: new Float32Array(99) })).toThrow(INVALID_DATA);
  });

  it('rejects an out-of-order batch boundary on an ordered store', () => {
    const store = createColumnsStore({ x: [10, 50], y: [0, 0] }, { ordered: true });

    expect(() => store.append({ x: [40], y: [0] })).toThrow(INVALID_DATA);
    expect(() => store.prepend({ x: [60], y: [0] })).toThrow(INVALID_DATA);
  });

  it('rejects a batch with different columns', () => {
    const store = createColumnsStore({ x: [0], y: [[0], [0]] });

    expect(() => store.append({ x: [1], y: [1] })).toThrow(INVALID_DATA);
  });

  it('rejects a mid-store insertion or deletion', () => {
    const store = createColumnsStore({ x: [0, 1, 2], y: [0, 0, 0] });

    expect(() => store.insert(1, { x: [0.5], y: [0] })).toThrow(INVALID_DATA);
    expect(() => store.remove(1, 2)).toThrow(INVALID_DATA);
  });

  it('rejects a matrix whose values do not fill rows × columns, or whose labels do not match', () => {
    expect(() => createMatrixStore({ values: new Float32Array(11), rows: 3, columns: 4 })).toThrow(INVALID_DATA);
    expect(() =>
      createMatrixStore({ values: new Float32Array(12), rows: 3, columns: 4, columnLabels: ['a', 'b', 'c'] }),
    ).toThrow(INVALID_DATA);
  });

  it('accepts non-monotonic x in an unordered store', () => {
    expect(createColumnsStore({ x: [1, 3, 2], y: [0, 0, 0] }).length).toBe(3);
  });
}

describe('development build', () => {
  structuralChecks();

  it('rejects a non-monotonic x in an ordered store, naming the store and column but no values', () => {
    const error = thrownBy(() =>
      createColumnsStore({ x: [1.25, 3.5, 2.75], y: [0, 0, 0] }, { ordered: true, id: 'accuracy' }),
    );

    expect(error.code).toBe('INVALID_DATA');
    expect(error.message).toContain('columns store "accuracy"');
    expect(error.message).toContain('column "x"');
    expect(error.message).toContain('index 2');
    expect(error.message).not.toMatch(/1\.25|3\.5|2\.75/);
  });

  it('treats NaN as a violation of the order', () => {
    expect(() => createColumnsStore({ x: [1, Number.NaN, 3], y: [0, 0, 0] }, { ordered: true })).toThrow(INVALID_DATA);
    expect(() => createColumnsStore({ x: [Number.NaN], y: [0] }, { ordered: true })).toThrow(INVALID_DATA);
  });

  it('allows equal neighbours', () => {
    expect(createColumnsStore({ x: [1, 1, 2, 2], y: [0, 0, 0, 0] }, { ordered: true }).length).toBe(4);
  });

  it('rejects a non-monotonic appended or prepended batch, naming the batch', () => {
    const store = createColumnsStore({ x: [10, 20], y: [0, 0] }, { ordered: true, id: 'loss' });

    expect(() => store.append({ x: [30, 25], y: [0, 0] })).toThrow('columns store "loss", appended batch');
    expect(() => store.prepend({ x: [5, 1], y: [0, 0] })).toThrow('columns store "loss", prepended batch');
    expect([...store.x]).toEqual([10, 20]);
  });

  it('rejects a non-monotonic replacement', () => {
    const store = createColumnsStore({ x: [10, 20], y: [0, 0] }, { ordered: true });

    expect(() => store.replace({ x: [3, 1], y: [0, 0] })).toThrow(INVALID_DATA);
  });

  it('reads every x value of an ordered store at creation', () => {
    const { array, counter } = countingArray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    createColumnsStore({ x: array, y: new Float32Array(10) }, { ordered: true });

    expect(counter.reads).toBeGreaterThanOrEqual(10);
  });
});

describe('production build', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  structuralChecks();

  it('skips the per-point order check and throws nothing', () => {
    const store = createColumnsStore({ x: [1, 3, 2], y: [0, 0, 0] }, { ordered: true });

    expect([...store.x]).toEqual([1, 3, 2]);
  });

  it('skips the per-point check on batches but keeps the boundary check', () => {
    const store = createColumnsStore({ x: [10, 20], y: [0, 0] }, { ordered: true });

    store.append({ x: [30, 25], y: [0, 0] });

    expect([...store.x]).toEqual([10, 20, 30, 25]);
    expect(() => store.append({ x: [24], y: [0] })).toThrow(INVALID_DATA);
  });

  it('reads O(1) x values when creating an ordered store', () => {
    const { array, counter } = countingArray(Array.from({ length: 1_000 }, (_, index) => index));

    createColumnsStore({ x: array, y: new Float32Array(1_000) }, { ordered: true });

    // Only the first and last values, to choose the origin.
    expect(counter.reads).toBeLessThanOrEqual(4);
  });
});
