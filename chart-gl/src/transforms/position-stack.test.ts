import { describe, expect, it } from 'vitest';

import { isStackedValue, positionStackExtent, stackPosition } from './position-stack.js';

const everything = () => true;

describe('isStackedValue', () => {
  it('stacks finite values other than 0', () => {
    expect(isStackedValue(0.4)).toBe(true);
    expect(isStackedValue(-0.3)).toBe(true);
  });

  it('treats 0, NaN and ±Infinity as nothing at the position', () => {
    expect(isStackedValue(0)).toBe(false);
    expect(isStackedValue(-0)).toBe(false);
    expect(isStackedValue(Number.NaN)).toBe(false);
    expect(isStackedValue(Infinity)).toBe(false);
    expect(isStackedValue(-Infinity)).toBe(false);
  });
});

describe('stackPosition', () => {
  it('puts the smallest positive value on the baseline and stacks the larger above it', () => {
    // A = 0.4, C = 0.1, G = T = 0.
    const entries = stackPosition([0.4, 0.1, 0, 0], everything);

    expect(entries).toEqual([
      { column: 1, value: 0.1, lower: 0, upper: 0.1 },
      { column: 0, value: 0.4, lower: 0.1, upper: 0.1 + 0.4 },
    ]);
  });

  it('hangs a negative value below the baseline', () => {
    expect(stackPosition([0, 0, 0, -0.3], everything)).toEqual([{ column: 3, value: -0.3, lower: -0.3, upper: 0 }]);
  });

  it('hangs the smallest negative magnitude directly below the baseline', () => {
    // A = -0.1, T = -0.3.
    const entries = stackPosition([-0.1, 0, 0, -0.3], everything);

    expect(entries).toEqual([
      { column: 0, value: -0.1, lower: -0.1, upper: 0 },
      { column: 3, value: -0.3, lower: -0.1 - 0.3, upper: -0.1 },
    ]);
  });

  it('stacks positives up and negatives down at one position, positives first', () => {
    const entries = stackPosition([0.2, -0.5, 0.3, -0.1], everything);

    expect(entries.map((entry) => entry.column)).toEqual([0, 2, 3, 1]);
    expect(entries[1]).toEqual({ column: 2, value: 0.3, lower: 0.2, upper: 0.5 });
    expect(entries[3].lower).toBeCloseTo(-0.6, 12);
    expect(entries[3].upper).toBeCloseTo(-0.1, 12);
  });

  it('keeps column order for equal magnitudes', () => {
    expect(stackPosition([0.2, 0.2, -0.2, -0.2], everything).map((entry) => entry.column)).toEqual([0, 1, 2, 3]);
  });

  it('leaves out non-finite values and closes up the stack', () => {
    const entries = stackPosition([Number.NaN, 0.1, Infinity, 0.2], everything);

    expect(entries).toEqual([
      { column: 1, value: 0.1, lower: 0, upper: 0.1 },
      { column: 3, value: 0.2, lower: 0.1, upper: 0.1 + 0.2 },
    ]);
  });

  it('leaves out hidden columns, so the values above them move down', () => {
    // A = 0.4, C = 0.1, G = 0.2: hiding C puts G on the baseline and A on G.
    const entries = stackPosition([0.4, 0.1, 0.2, 0], (column) => column !== 1);

    expect(entries).toEqual([
      { column: 2, value: 0.2, lower: 0, upper: 0.2 },
      { column: 0, value: 0.4, lower: 0.2, upper: 0.2 + 0.4 },
    ]);
  });

  it('is empty when every value is 0, and when there are no values', () => {
    expect(stackPosition([0, 0, 0, 0], everything)).toEqual([]);
    expect(stackPosition([], everything)).toEqual([]);
  });

  it('gives every entry a span above 0 whose height is its magnitude', () => {
    for (const entry of stackPosition([0.7, -0.25, 0.05, -1.5], everything)) {
      expect(entry.upper).toBeGreaterThan(entry.lower);
      expect(entry.upper - entry.lower).toBeCloseTo(Math.abs(entry.value), 12);
    }
  });
});

describe('positionStackExtent', () => {
  it('covers the highest positive total and the lowest negative total', () => {
    const a = [0.4, -0.1, 0.2];
    const c = [0.1, 0, 0.5];
    const g = [0, -0.3, 0];
    const t = [-0.2, -0.4, 0];

    const [min, max] = positionStackExtent([a, c, g, t], everything);

    expect(min).toBeCloseTo(-0.8, 12);
    expect(max).toBeCloseTo(0.7, 12);
  });

  it('always includes 0', () => {
    expect(positionStackExtent([[0.2, 0.3]], everything)).toEqual([0, 0.3]);
    expect(positionStackExtent([[-0.2, -0.3]], everything)).toEqual([-0.3, 0]);
  });

  it('is [0, 0] for empty columns, all zeros, and no visible column', () => {
    expect(positionStackExtent([new Float32Array(0)], everything)).toEqual([0, 0]);
    expect(positionStackExtent([[0, 0], [0, 0]], everything)).toEqual([0, 0]);
    expect(positionStackExtent([[1, 2]], () => false)).toEqual([0, 0]);
    expect(positionStackExtent([], everything)).toEqual([0, 0]);
  });

  it('leaves out hidden columns', () => {
    expect(positionStackExtent([[0.5], [0.25], [-1]], (column) => column === 1)).toEqual([0, 0.25]);
  });

  it('skips NaN and ±Infinity', () => {
    expect(positionStackExtent([[Number.NaN, 0.5], [Infinity, -Infinity]], everything)).toEqual([0, 0.5]);
  });

  it('reads only the rows in [start, end)', () => {
    const column = [5, 1, 2, -7];
    expect(positionStackExtent([column], everything, 1, 3)).toEqual([0, 2]);
    expect(positionStackExtent([column], everything, 2)).toEqual([-7, 2]);
  });

  it('stops at the shortest column', () => {
    expect(positionStackExtent([[1, 2, 3], [1]], everything)).toEqual([0, 2]);
  });

  it('reads typed arrays', () => {
    const [min, max] = positionStackExtent([Float32Array.of(0.5, -0.25), Float32Array.of(0.25, -0.5)], everything);
    expect(min).toBeCloseTo(-0.75, 6);
    expect(max).toBeCloseTo(0.75, 6);
  });
});
