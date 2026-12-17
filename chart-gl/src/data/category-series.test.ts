import { describe, expect, it } from 'vitest';

import { categoryPointIndex, findCategoryDataProblem } from './category-series.js';
import { createColumnsStore } from './columns-store.js';
import type { ColumnsPendingChanges } from './pending-changes.js';

function changes(delta: Partial<ColumnsPendingChanges>): ColumnsPendingChanges {
  return { replaced: false, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0, ...delta };
}

describe('findCategoryDataProblem', () => {
  it('accepts whole, strictly ascending category indices with gaps, and finite values', () => {
    const store = createColumnsStore({ x: [0, 1, 3, 4], y: [5, -2, 0, 7] });

    expect(findCategoryDataProblem(store)).toBeUndefined();
  });

  it('names a fractional or non-finite category index by index, never by value', () => {
    expect(findCategoryDataProblem(createColumnsStore({ x: [0, 1.5, 2], y: [0, 0, 0] }))).toBe(
      `column "x" must hold whole category indices; index 1 doesn't`,
    );
    expect(findCategoryDataProblem(createColumnsStore({ x: [Number.NaN, 1], y: [0, 0] }))).toMatch(/index 0 doesn't$/);
  });

  it('names a repeated or descending category index', () => {
    expect(findCategoryDataProblem(createColumnsStore({ x: [0, 1, 1], y: [0, 0, 0] }))).toBe(
      `column "x" must be strictly ascending, one value per category; it isn't at index 2`,
    );
    expect(findCategoryDataProblem(createColumnsStore({ x: [3, 2], y: [0, 0] }))).toMatch(/at index 1$/);
  });

  it('names a non-finite value in the first y column only', () => {
    expect(findCategoryDataProblem(createColumnsStore({ x: [0, 1, 2], y: [0, Infinity, 0] }))).toBe(
      'column "y" holds a non-finite value (NaN or ±Infinity) at index 1',
    );
    expect(findCategoryDataProblem(createColumnsStore({ x: [0, 1], y: [[0, 0], [Number.NaN, 0]] }))).toBeUndefined();
  });

  it('checks only the added points and their joint with the kept ones, unless the store was replaced', () => {
    // A bad point in the middle, which an incremental check doesn't revisit.
    const store = createColumnsStore({ x: [0, 1, 2, 3, 4], y: [0, 0, Number.NaN, 0, 0] });

    expect(findCategoryDataProblem(store, changes({ addedAtTail: 2 }))).toBeUndefined();
    expect(findCategoryDataProblem(store, changes({ addedAtHead: 1 }))).toBeUndefined();
    expect(findCategoryDataProblem(store, changes({ replaced: true }))).toMatch(/at index 2$/);
  });

  it('catches an appended point that repeats the last kept category, and a prepended one above the first', () => {
    const tail = createColumnsStore({ x: [0, 1, 1], y: [0, 0, 0] });
    const head = createColumnsStore({ x: [5, 2, 3], y: [0, 0, 0] });

    expect(findCategoryDataProblem(tail, changes({ addedAtTail: 1 }))).toMatch(/strictly ascending.*index 2$/);
    expect(findCategoryDataProblem(head, changes({ addedAtHead: 1 }))).toMatch(/strictly ascending.*index 1$/);
  });
});

describe('categoryPointIndex', () => {
  it('finds a category among consecutive indices', () => {
    const x = Float64Array.from([10, 11, 12, 13]);

    expect(categoryPointIndex(x, 4, 12)).toBe(2);
    expect(categoryPointIndex(x, 4, 10)).toBe(0);
  });

  it('finds a category after a gap, and returns -1 for a skipped or out-of-range one', () => {
    const x = Float64Array.from([0, 1, 4, 6]);

    expect(categoryPointIndex(x, 4, 4)).toBe(2);
    expect(categoryPointIndex(x, 4, 6)).toBe(3);
    expect(categoryPointIndex(x, 4, 2)).toBe(-1);
    expect(categoryPointIndex(x, 4, -1)).toBe(-1);
    expect(categoryPointIndex(x, 4, 7)).toBe(-1);
  });

  it('reads only the first `length` values, and returns -1 for none', () => {
    const x = Float64Array.from([0, 1, 2, 3]);

    expect(categoryPointIndex(x, 2, 3)).toBe(-1);
    expect(categoryPointIndex(x, 0, 0)).toBe(-1);
  });
});
