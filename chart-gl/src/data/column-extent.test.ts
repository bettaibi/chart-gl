import { describe, expect, it } from 'vitest';

import {
  columnExtent,
  extendColumnSummary,
  finiteColumnExtent,
  mergeExtents,
  summarizeColumn,
} from './column-extent.js';
import { createColumnsStore } from './columns-store.js';

describe('columnExtent', () => {
  it('finds the minimum and maximum over an index range', () => {
    const values = new Float32Array([5, -2, 9, 4, 1]);

    expect(columnExtent(values)).toEqual({ min: -2, max: 9 });
    expect(columnExtent(values, 3, 5)).toEqual({ min: 1, max: 4 });
  });

  it('ignores NaN', () => {
    expect(columnExtent([Number.NaN, 3, Number.NaN, -1, Number.NaN])).toEqual({ min: -1, max: 3 });
  });

  it('keeps infinite values', () => {
    expect(columnExtent([Infinity])).toEqual({ min: Infinity, max: Infinity });
    expect(columnExtent([-Infinity, 2])).toEqual({ min: -Infinity, max: 2 });
  });

  it('returns undefined for an empty or all-NaN range', () => {
    expect(columnExtent([])).toBeUndefined();
    expect(columnExtent([1, 2, 3], 2, 2)).toBeUndefined();
    expect(columnExtent([Number.NaN, Number.NaN])).toBeUndefined();
  });

  it('clamps the range to the column', () => {
    expect(columnExtent([1, 2, 3], -5, 50)).toEqual({ min: 1, max: 3 });
  });

  it('handles a 5M-point column with NaNs without overflowing the stack', () => {
    const values = new Float32Array(5_000_000);
    for (let index = 0; index < values.length; index++) values[index] = index % 7 === 0 ? Number.NaN : index;

    expect(columnExtent(values)).toEqual({ min: 1, max: 4_999_999 });
  });
});

describe('finiteColumnExtent', () => {
  it('finds the minimum and maximum of the finite values over an index range', () => {
    const values = new Float32Array([5, -2, 9, 4, 1]);

    expect(finiteColumnExtent(values)).toEqual({ min: -2, max: 9 });
    expect(finiteColumnExtent(values, 3, 5)).toEqual({ min: 1, max: 4 });
  });

  it('skips NaN and infinite values', () => {
    expect(finiteColumnExtent([Infinity, 3, Number.NaN, -Infinity, -1])).toEqual({ min: -1, max: 3 });
  });

  it('returns undefined for a range without a finite value', () => {
    expect(finiteColumnExtent([])).toBeUndefined();
    expect(finiteColumnExtent([Infinity, -Infinity, Number.NaN])).toBeUndefined();
    expect(finiteColumnExtent([1, 2, 3], 2, 2)).toBeUndefined();
  });

  it('clamps the range to the column', () => {
    expect(finiteColumnExtent([1, 2, 3], -5, 50)).toEqual({ min: 1, max: 3 });
  });
});

describe('summarizeColumn', () => {
  it('finds the finite extent and flags non-finite values', () => {
    expect(summarizeColumn([3, Number.NaN, -1, Infinity, 7])).toEqual({ extent: { min: -1, max: 7 }, nonFinite: true });
    expect(summarizeColumn(new Float32Array([2, 2]))).toEqual({ extent: { min: 2, max: 2 }, nonFinite: false });
  });

  it('has no extent without a finite value', () => {
    expect(summarizeColumn([])).toEqual({ extent: undefined, nonFinite: false });
    expect(summarizeColumn([-Infinity, Number.NaN])).toEqual({ extent: undefined, nonFinite: true });
  });

  it('reads only the clamped range', () => {
    expect(summarizeColumn([Number.NaN, 5, 6, Number.NaN], 1, 3)).toEqual({ extent: { min: 5, max: 6 }, nonFinite: false });
    expect(summarizeColumn([1, 2], -4, 40)).toEqual({ extent: { min: 1, max: 2 }, nonFinite: false });
  });
});

describe('mergeExtents', () => {
  it('spans both extents, or returns the one given', () => {
    expect(mergeExtents({ min: 0, max: 2 }, { min: -1, max: 1 })).toEqual({ min: -1, max: 2 });
    expect(mergeExtents(undefined, { min: 3, max: 4 })).toEqual({ min: 3, max: 4 });
    expect(mergeExtents({ min: 3, max: 4 }, undefined)).toEqual({ min: 3, max: 4 });
    expect(mergeExtents(undefined, undefined)).toBeUndefined();
  });
});

describe('extendColumnSummary', () => {
  const columns = (values: number[]) => ({
    x: Float64Array.from(values, (_, index) => index),
    y: new Float32Array(values.length),
    color: Float32Array.from(values),
  });

  it('summarizes the whole column without a previous summary or changes', () => {
    const store = createColumnsStore(columns([4, 1, 9]));

    expect(extendColumnSummary(undefined, store.color!, store.length, store.pendingChanges)).toEqual({
      extent: { min: 1, max: 9 },
      nonFinite: false,
    });
    expect(extendColumnSummary({ extent: { min: 100, max: 200 }, nonFinite: true }, store.color!, store.length)).toEqual({
      extent: { min: 1, max: 9 },
      nonFinite: false,
    });
  });

  it('widens the previous summary by appended and prepended points only', () => {
    const store = createColumnsStore(columns([4, 1, 9]));
    store.acknowledgeSync();
    store.append(columns([12, Number.NaN]));
    store.prepend(columns([-3]));
    // A previous summary narrower than the data shows that the kept points aren't read again.
    const previous = { extent: { min: 4, max: 4 }, nonFinite: false };
    const summary = extendColumnSummary(previous, store.color!, store.length, store.pendingChanges);

    expect(summary).toEqual({ extent: { min: -3, max: 12 }, nonFinite: true });
  });

  it('keeps the extent when points are trimmed', () => {
    const store = createColumnsStore(columns([4, 1, 9, 2]));
    const summary = extendColumnSummary(undefined, store.color!, store.length);
    store.acknowledgeSync();
    store.trimHead(2);
    store.trimTail(1);

    expect(extendColumnSummary(summary, store.color!, store.length, store.pendingChanges)).toEqual(summary);
  });

  it('summarizes the whole column again after a replacement', () => {
    const store = createColumnsStore(columns([4, 1, 9]));
    const summary = extendColumnSummary(undefined, store.color!, store.length);
    store.acknowledgeSync();
    store.replace(columns([50, 60]));

    expect(extendColumnSummary(summary, store.color!, store.length, store.pendingChanges)).toEqual({
      extent: { min: 50, max: 60 },
      nonFinite: false,
    });
  });
});
