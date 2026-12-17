import { bin as d3Bin } from 'd3-array';
import { describe, expect, it } from 'vitest';

import { createColumnsStore, type ColumnsStore } from '../data/columns-store.js';
import { createBinTransform, type BinOptions, type BinTransform } from './bin-transform.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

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

const generate = <T>(length: number, value: (index: number) => T): T[] =>
  Array.from({ length }, (_, index) => value(index));

/** Named data sets that exercise d3-array's different threshold and assignment paths. */
function datasets(): Record<string, number[]> {
  const next = random(1);
  return {
    'roughly normal': generate(5_000, () => (next() + next() + next() + next() - 2) * 30),
    'uniform integers': generate(2_000, () => Math.floor(next() * 100)),
    'small decimals': generate(3_000, () => next() * 0.0137 + 0.002),
    negative: generate(1_000, () => -1_000 - next() * 500),
    'epoch milliseconds': generate(1_000, () => 1.7e12 + Math.floor(next() * 3_600_000)),
    'one repeated value': generate(50, () => 5),
    'two values': [3, 7],
    'values on round edges': [0, 10, 20, 20, 30, 40, 50, 50],
  };
}

/** A store whose Float64 `x` column holds `values` exactly, for binning with `column: 'x'`. */
const storeOf = (values: ArrayLike<number>): ColumnsStore =>
  createColumnsStore({ x: Float64Array.from(values), y: new Float32Array(values.length) });

function binWithD3(values: readonly number[], options: BinOptions) {
  const histogram = d3Bin();
  if (options.domain !== undefined) histogram.domain([options.domain[0], options.domain[1]]);
  if (options.count !== undefined) histogram.thresholds(options.count);
  if (options.thresholds !== undefined) histogram.thresholds(Array.from(options.thresholds));
  return histogram(values);
}

/** Every bin as [lower edge, upper edge, count]. */
const binsOf = (transform: BinTransform) =>
  generate(transform.output.length, (bin) => [transform.lowerEdge(bin), transform.upperEdge(bin), transform.count(bin)]);

const d3BinsOf = (values: readonly number[], options: BinOptions) =>
  binWithD3(values, options).map((bin) => [bin.x0, bin.x1, bin.length]);

/** Exact bin counts of `values` under `options`, by d3-array. */
const d3Counts = (values: readonly number[], options: BinOptions) => binWithD3(values, options).map((bin) => bin.length);

describe('bin transform', () => {
  it('counts values into bins between explicit thresholds over an explicit domain', () => {
    const store = storeOf([1, 2, 2, 3, 9]);

    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds: [5] });

    expect(binsOf(bins)).toEqual([
      [0, 5, 4],
      [5, 10, 1],
    ]);
  });

  it('lays the output out as lower edge, count and width per bin, in ascending order', () => {
    const store = storeOf([1, 2, 2, 3, 9]);

    const { output } = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds: [4] });

    expect(Array.from(output.x)).toEqual([0, 4]);
    expect(output.y.map((column) => Array.from(column))).toEqual([
      [4, 1],
      [4, 6],
    ]);
    expect(output.ordered).toBe(true);
  });

  it('includes the domain maximum in the last bin, and excludes values outside the domain', () => {
    const store = storeOf([-1, 0, 10, 15]);

    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds: [5] });

    expect(binsOf(bins)).toEqual([
      [0, 5, 1],
      [5, 10, 1],
    ]);
  });

  it('bins the first y column by default', () => {
    const store = createColumnsStore({ x: [0, 1, 2], y: [1, 6, 7] });

    const bins = createBinTransform({ store }, { domain: [0, 10], thresholds: [5] });

    expect(binsOf(bins)).toEqual([
      [0, 5, 1],
      [5, 10, 2],
    ]);
  });

  it('gives exact upper edges from the domain for the last bin', () => {
    const store = storeOf([0.1, 0.2, 0.7]);

    const bins = createBinTransform({ store, column: 'x' }, { domain: [0.1, 0.7], count: 3 });

    expect(bins.domain).toEqual([0.1, 0.7]);
    expect(bins.upperEdge(bins.output.length - 1)).toBe(0.7);
  });
});

describe('bin transform parity with d3-array bin()', () => {
  const optionSets: Record<string, (values: readonly number[]) => BinOptions> = {
    'no options': () => ({}),
    'a count': () => ({ count: 7 }),
    'a large count': () => ({ count: 40 }),
    'explicit thresholds': (values) => {
      const min = Math.min(...values.slice(0, 1_000));
      const span = Math.max(...values.slice(0, 1_000)) - min || 1;
      return { thresholds: [min + span * 0.25, min + span * 0.5, min + span * 0.9] };
    },
    'an explicit domain': (values) => ({ domain: [values[0] - 1, values[0] + 1] }),
    'a domain and a count': (values) => ({ domain: [values[0] - 10, values[0] + 10], count: 8 }),
    'a domain and thresholds': (values) => ({ domain: [values[0] - 1, values[0] + 3], thresholds: [values[0], values[0] + 2] }),
  };

  for (const [dataName, values] of Object.entries(datasets())) {
    for (const [optionsName, makeOptions] of Object.entries(optionSets)) {
      it(`matches for ${dataName} with ${optionsName}`, () => {
        const options = makeOptions(values);

        const bins = createBinTransform({ store: storeOf(values), column: 'x' }, options);

        expect(binsOf(bins)).toEqual(d3BinsOf(values, options));
      });
    }
  }

  it('matches for Float32 y values, as d3-array sees them once stored', () => {
    const next = random(2);
    const store = createColumnsStore({ x: new Float64Array(1_000), y: generate(1_000, () => next() * 17.3 - 4) });

    const bins = createBinTransform({ store });

    expect(binsOf(bins)).toEqual(d3BinsOf(Array.from(store.y[0]), {}));
  });

  it('matches with an explicit domain over an empty column', () => {
    const bins = createBinTransform({ store: storeOf([]), column: 'x' }, { domain: [0, 10] });

    expect(binsOf(bins)).toEqual(d3BinsOf([], { domain: [0, 10] }));
  });
});

describe('bin transform non-finite values', () => {
  it('ignores NaN and ±Infinity, taking the automatic domain from the finite values', () => {
    const store = storeOf([NaN, 1, Infinity, 2, -Infinity, 3]);

    const bins = createBinTransform({ store, column: 'x' });

    expect(binsOf(bins)).toEqual(d3BinsOf([1, 2, 3], {}));
  });

  it('gives no bins when no value is finite', () => {
    const bins = createBinTransform({ store: storeOf([NaN, Infinity]), column: 'x' });

    expect(bins.output.length).toBe(0);
    expect(bins.domain).toBeUndefined();
  });
});

describe('bin transform incremental counts', () => {
  const FIXED: BinOptions = { domain: [0, 100], thresholds: [10, 20, 30, 40, 50, 60, 70, 80, 90] };

  it('is incremental only with an explicit domain and either thresholds or a count', () => {
    const store = storeOf([1]);
    const binsWith = (options: BinOptions) => createBinTransform({ store, column: 'x' }, options).incremental;

    expect(binsWith(FIXED)).toBe(true);
    expect(binsWith({ domain: [0, 100], count: 10 })).toBe(true);
    expect(binsWith({ domain: [0, 100] })).toBe(false);
    expect(binsWith({ thresholds: [10] })).toBe(false);
    expect(binsWith({ count: 10 })).toBe(false);
    expect(binsWith({})).toBe(false);
  });

  it('adds appended values to the counts without re-reading the earlier values', () => {
    const next = random(3);
    const values = generate(1_000_000, () => next() * 100);
    const store = storeOf(values);
    const bins = createBinTransform({ store, column: 'x' }, FIXED);
    const before = d3Counts(values, FIXED);
    // Writing to an adopted array is unsupported; here it proves the old values aren't re-read.
    store.x.fill(95, 0, 100_000);
    const appended = generate(1_000, () => next() * 100);

    store.append({ x: appended, y: new Float32Array(1_000) });
    bins.update();

    const added = d3Counts(appended, FIXED);
    expect(generate(10, (bin) => bins.count(bin))).toEqual(before.map((count, bin) => count + added[bin]));
  });

  it('subtracts trimmed values from the counts, without re-reading the remaining values', () => {
    const next = random(4);
    const values = generate(100_000, () => next() * 100);
    const store = storeOf(values);
    const bins = createBinTransform({ store, column: 'x' }, FIXED);
    store.x.fill(95, 1_000, 2_000);

    store.trimHead(1_000);
    bins.update();

    expect(generate(10, (bin) => bins.count(bin))).toEqual(d3Counts(values.slice(1_000), FIXED));
  });

  it('keeps counts right through appends, prepends and trims at both ends', () => {
    const next = random(5);
    const values = generate(1_000, () => next() * 120 - 10);
    const store = storeOf(values);
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 100], count: 10 });
    let current = values;

    for (let step = 0; step < 20; step++) {
      const batch = generate(50 + step, () => next() * 120 - 10);
      if (step % 2 === 0) {
        store.append({ x: batch, y: new Float32Array(batch.length) });
        store.trimHead(40);
        current = [...current, ...batch].slice(40);
      } else {
        store.prepend({ x: batch, y: new Float32Array(batch.length) });
        store.trimTail(30);
        current = [...batch, ...current].slice(0, -30);
      }
      bins.update();

      expect(binsOf(bins)).toEqual(d3BinsOf(current, { domain: [0, 100], count: 10 }));
    }
  });

  it('re-bins every value on append when the thresholds are automatic', () => {
    const next = random(6);
    const values = generate(1_000, () => next() * 50);
    const store = storeOf(values);
    const bins = createBinTransform({ store, column: 'x' });
    store.x.fill(1, 0, 100);
    const appended = generate(500, () => 100 + next() * 50);

    store.append({ x: appended, y: new Float32Array(500) });
    bins.update();

    expect(binsOf(bins)).toEqual(d3BinsOf(Array.from(store.x), {}));
  });

  it('re-bins every value when the input store is replaced', () => {
    const store = storeOf([1, 2, 3]);
    const bins = createBinTransform({ store, column: 'x' }, FIXED);

    store.replace({ x: [55, 56, 99], y: [0, 0, 0] });
    bins.update();

    expect(binsOf(bins)).toEqual(d3BinsOf([55, 56, 99], FIXED));
  });

  it('reports changed counts as a full replacement of the bin store', () => {
    const store = storeOf([1, 2, 3]);
    const bins = createBinTransform({ store, column: 'x' }, FIXED);
    bins.output.acknowledgeSync();

    store.append({ x: [42], y: [0] });
    bins.update();

    expect(bins.output.pendingChanges.replaced).toBe(true);
    expect(bins.count(4)).toBe(1);
  });

  it('leaves the bin store untouched when the counts do not change', () => {
    const store = storeOf([1, 2, 3]);
    const bins = createBinTransform({ store, column: 'x' }, FIXED);
    bins.output.acknowledgeSync();
    const revision = bins.output.revision;

    store.append({ x: [150, -3, NaN], y: [0, 0, 0] });
    bins.update();

    expect(bins.output.revision).toBe(revision);
    expect(bins.inputRevision).toBe(store.revision);
  });
});

describe('bin transform caching', () => {
  it('does no work while the input revision and options are unchanged, as on zoom or pan', () => {
    const store = storeOf([1, 2, 3, 40]);
    const bins = createBinTransform({ store, column: 'x' });
    const revision = bins.output.revision;
    const counts = binsOf(bins);
    store.x.fill(1);

    expect(bins.update()).toBe(bins.output);
    expect(bins.update().revision).toBe(revision);
    expect(binsOf(bins)).toEqual(counts);
    expect(bins.inputRevision).toBe(store.revision);
  });

  it('re-bins when the options change, and not when they are set to equal values', () => {
    const store = storeOf([1, 2, 3, 40]);
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 50], thresholds: [10] });
    const revision = bins.output.revision;

    bins.setOptions({ domain: [0, 50], thresholds: Float64Array.of(10) });
    bins.update();
    expect(bins.output.revision).toBe(revision);

    bins.setOptions({ domain: [0, 50], count: 5 });
    bins.update();
    expect(bins.output.revision).toBeGreaterThan(revision);
    expect(binsOf(bins)).toEqual(d3BinsOf([1, 2, 3, 40], { domain: [0, 50], count: 5 }));
  });

  it('copies explicit thresholds, so later changes to the array have no effect', () => {
    const thresholds = [5];
    const store = storeOf([1, 6]);
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds });

    thresholds[0] = 8;
    store.append({ x: [7], y: [0] });
    bins.update();

    expect(binsOf(bins)).toEqual([
      [0, 5, 1],
      [5, 10, 2],
    ]);
  });
});

describe('bin transform validation', () => {
  const store = storeOf([1, 2, 3]);
  const create = (options: BinOptions) => () => createBinTransform({ store, column: 'x' }, options);

  it('rejects thresholds that are not ascending, finite numbers', () => {
    expect(create({ thresholds: [5, 3] })).toThrow(INVALID_DATA);
    expect(create({ thresholds: [5, 5] })).toThrow(INVALID_DATA);
    expect(create({ thresholds: [1, NaN] })).toThrow(INVALID_DATA);
    expect(create({ thresholds: [Infinity] })).toThrow(INVALID_DATA);
    expect(create({ thresholds: 'abc' as never })).toThrow(INVALID_DATA);
  });

  it('rejects an inverted or non-finite domain', () => {
    expect(create({ domain: [10, 0] })).toThrow(INVALID_DATA);
    expect(create({ domain: [0, NaN] })).toThrow(INVALID_DATA);
    expect(create({ domain: [0, Infinity] })).toThrow(INVALID_DATA);
    expect(create({ domain: [0] as never })).toThrow(INVALID_DATA);
  });

  it('rejects an invalid count, or a count with thresholds', () => {
    expect(create({ count: 0 })).toThrow(INVALID_DATA);
    expect(create({ count: 2.5 })).toThrow(INVALID_DATA);
    expect(create({ count: 1_000_001 })).toThrow(INVALID_DATA);
    expect(create({ count: 5, thresholds: [1] })).toThrow(INVALID_DATA);
  });

  it('rejects a source that is not a column of a columns store', () => {
    expect(() => createBinTransform({ store: {} as never })).toThrow(INVALID_DATA);
    expect(() => createBinTransform({ store, column: 3 })).toThrow(INVALID_DATA);
    expect(() => createBinTransform({ store, column: 'color' })).toThrow(INVALID_DATA);
  });

  it('keeps the previous options when setOptions rejects new ones', () => {
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds: [2] });

    expect(() => bins.setOptions({ thresholds: [3, 1] })).toThrow(INVALID_DATA);

    expect(binsOf(bins)).toEqual([
      [0, 2, 1],
      [2, 10, 2],
    ]);
  });

  it('rejects a bin index outside the bins', () => {
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], thresholds: [5] });

    expect(() => bins.count(2)).toThrow(INVALID_DATA);
    expect(() => bins.lowerEdge(-1)).toThrow(INVALID_DATA);
    expect(() => bins.upperEdge(0.5)).toThrow(INVALID_DATA);
  });

  it('never puts data values or thresholds in messages', () => {
    expect(create({ thresholds: [12345.5, 678.25] })).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/12345|678/) }),
    );
    expect(create({ domain: [98765.5, 4321.25] })).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/98765|4321/) }),
    );
  });
});

describe('bin transform edge cases and disposal', () => {
  it('gives no bins for an empty column with automatic options, without error', () => {
    const store = storeOf([]);
    const bins = createBinTransform({ store, column: 'x' });

    expect(bins.output.length).toBe(0);

    store.append({ x: [4, 5], y: [0, 0] });
    bins.update();

    expect(binsOf(bins)).toEqual(d3BinsOf([4, 5], {}));
  });

  it('empties its output and stops following the input once disposed', () => {
    const store = storeOf([1, 2, 3]);
    const bins = createBinTransform({ store, column: 'x' }, { domain: [0, 10], count: 2 });
    bins.output.acknowledgeSync();

    bins.dispose();
    bins.dispose();

    expect(bins.output.length).toBe(0);
    expect(bins.output.pendingChanges.replaced).toBe(true);
    expect(bins.domain).toBeUndefined();

    store.append({ x: [4], y: [0] });
    expect(bins.update().length).toBe(0);
  });
});
