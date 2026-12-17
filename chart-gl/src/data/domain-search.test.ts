import { describe, expect, it } from 'vitest';

import { createColumnsStore } from './columns-store.js';
import { indexRangeInDomain, lowerBound, upperBound } from './domain-search.js';

/** Wraps a column so that every element read, that is every comparison, is counted. */
function counted(values: Float64Array) {
  const counter = { reads: 0 };
  const array = new Proxy(values, {
    get(target, property) {
      if (typeof property === 'string' && /^\d+$/.test(property)) counter.reads += 1;
      return Reflect.get(target, property);
    },
  });
  return { array, counter };
}

const ramp = (length: number) => Float64Array.from({ length }, (_, index) => index);

describe('indexRangeInDomain', () => {
  it('finds indices 101 to 200 inclusive for domain [100.5, 200] over x = 0 … 999', () => {
    const store = createColumnsStore({ x: ramp(1_000), y: new Float32Array(1_000) }, { ordered: true });

    expect(indexRangeInDomain(store.x, 100.5, 200)).toEqual({ start: 101, end: 201 });
  });

  it('returns an empty range for an empty store, without error', () => {
    const store = createColumnsStore({ x: [], y: [] }, { ordered: true });

    expect(indexRangeInDomain(store.x, -Infinity, Infinity)).toEqual({ start: 0, end: 0 });
    expect(indexRangeInDomain(store.x, 5, 10)).toEqual({ start: 0, end: 0 });
  });

  it('returns a one-element or empty range on a single-point store', () => {
    const x = new Float64Array([5]);

    expect(indexRangeInDomain(x, 0, 10)).toEqual({ start: 0, end: 1 });
    expect(indexRangeInDomain(x, 5, 5)).toEqual({ start: 0, end: 1 });
    expect(indexRangeInDomain(x, 0, 4)).toEqual({ start: 0, end: 0 });
    expect(indexRangeInDomain(x, 6, 10)).toEqual({ start: 1, end: 1 });
  });

  it('includes every duplicate of a boundary x', () => {
    const x = new Float64Array([1, 2, 2, 2, 3]);

    expect(indexRangeInDomain(x, 2, 2)).toEqual({ start: 1, end: 4 });
    expect(indexRangeInDomain(x, 1.5, 2.5)).toEqual({ start: 1, end: 4 });
    expect(indexRangeInDomain(x, 2, 3)).toEqual({ start: 1, end: 5 });
  });

  it('covers everything for a domain wider than the data', () => {
    expect(indexRangeInDomain(ramp(10), -100, 100)).toEqual({ start: 0, end: 10 });
  });

  it('is empty for an inverted domain or a NaN bound', () => {
    const x = ramp(10);

    expect(indexRangeInDomain(x, 7, 3)).toEqual({ start: 0, end: 0 });
    expect(indexRangeInDomain(x, Number.NaN, 5)).toEqual({ start: 0, end: 0 });
    expect(indexRangeInDomain(x, 2, Number.NaN)).toEqual({ start: 0, end: 0 });
  });
});

describe('lowerBound and upperBound', () => {
  it('find the first index not below, and the first index above, a value', () => {
    const x = new Float64Array([1, 2, 2, 2, 3]);

    expect([lowerBound(x, 0), lowerBound(x, 2), lowerBound(x, 2.5), lowerBound(x, 4)]).toEqual([0, 1, 4, 5]);
    expect([upperBound(x, 0), upperBound(x, 2), upperBound(x, 2.5), upperBound(x, 4)]).toEqual([0, 4, 4, 5]);
  });

  it('search only within [start, end)', () => {
    const x = ramp(10);

    expect(lowerBound(x, 2, 5, 8)).toBe(5);
    expect(lowerBound(x, 9, 5, 8)).toBe(8);
    expect(upperBound(x, 6, 5, 8)).toBe(7);
  });
});

describe('search cost', () => {
  const count = 100_000;
  const bound = Math.ceil(Math.log2(count + 1));
  const inputs = {
    uniform: ramp(count),
    // 2^(i / 100): consecutive gaps grow by a factor of about 1e301 across the column.
    exponential: Float64Array.from({ length: count }, (_, index) => 2 ** (index / 100)),
    duplicates: Float64Array.from({ length: count }, (_, index) => Math.floor(index / 1_000)),
  };

  for (const [name, values] of Object.entries(inputs)) {
    it(`makes at most ⌈log₂(n + 1)⌉ comparisons per search on ${name} x`, () => {
      const { array, counter } = counted(values);
      const targets = [values[0] - 1, values[1], values[count / 2], values[count - 2], values[count - 1] + 1];
      for (let index = 0; index < 200; index++) targets.push(values[Math.floor((index * count) / 200)] * 1.0000001);

      for (const target of targets) {
        counter.reads = 0;
        const expected = values.findIndex((value) => value >= target);
        expect(lowerBound(array, target)).toBe(expected === -1 ? count : expected);
        expect(counter.reads).toBeLessThanOrEqual(bound);

        counter.reads = 0;
        upperBound(array, target);
        expect(counter.reads).toBeLessThanOrEqual(bound);
      }
    });
  }
});
