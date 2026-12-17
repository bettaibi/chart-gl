import { describe, expect, it } from 'vitest';

import { createColumnsStore } from './columns-store.js';
import { findOrderedDataProblem, orderedXExtent } from './ordered-series.js';
import type { ColumnsPendingChanges } from './pending-changes.js';

function changes(delta: Partial<ColumnsPendingChanges>): ColumnsPendingChanges {
  return { replaced: false, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0, ...delta };
}

describe('findOrderedDataProblem', () => {
  it('accepts non-decreasing x, equal neighbours included, and finite columns', () => {
    const store = createColumnsStore({ x: [0, 1, 1, 2], y: [1, 2, 3, 4], y0: [0, 0, 0, 0] });

    expect(findOrderedDataProblem(store, [0, 'y0'])).toBeUndefined();
  });

  it('names the first decrease or NaN in x by index, never by value', () => {
    expect(findOrderedDataProblem(createColumnsStore({ x: [0, 5, 3], y: [0, 0, 0] }), [0])).toBe(
      'column "x" must be non-decreasing; the first decrease or NaN is at index 2',
    );
    expect(findOrderedDataProblem(createColumnsStore({ x: [Number.NaN, 1], y: [0, 0] }), [0])).toMatch(/at index 0$/);
  });

  it('leaves x to an ordered store, which checks it itself', () => {
    const store = createColumnsStore({ x: [0, 1], y: [0, 0] }, { ordered: true });

    expect(findOrderedDataProblem(store, [0])).toBeUndefined();
  });

  it('names a non-finite value in a checked column, and ignores columns not listed or absent', () => {
    const store = createColumnsStore({ x: [0, 1, 2], y: [[0, 1, 2], [0, Number.NaN, 0]], y0: [0, 0, Infinity] });

    expect(findOrderedDataProblem(store, [0])).toBeUndefined();
    expect(findOrderedDataProblem(store, [1])).toBe('column "y[1]" holds a non-finite value (NaN or ±Infinity) at index 1');
    expect(findOrderedDataProblem(store, [0, 'y0'])).toBe(
      'column "y0" holds a non-finite value (NaN or ±Infinity) at index 2',
    );
    expect(findOrderedDataProblem(createColumnsStore({ x: [0], y: [Number.NaN] }), [0, 'y0'])).toBe(
      'column "y" holds a non-finite value (NaN or ±Infinity) at index 0',
    );
    expect(findOrderedDataProblem(createColumnsStore({ x: [0], y: [0] }), ['y0'])).toBeUndefined();
  });

  it('checks only the added points and their joint when given deltas', () => {
    // Index 1 is bad, but it isn't new: only the tail and its joint are checked.
    const store = createColumnsStore({ x: [0, 1, 2, 3], y: [0, Number.NaN, 0, 0] });

    expect(findOrderedDataProblem(store, [0], changes({ addedAtTail: 2 }))).toBeUndefined();
    expect(findOrderedDataProblem(store, [0], changes({ addedAtHead: 1 }))).toMatch(/at index 1$/);
    expect(findOrderedDataProblem(store, [0], changes({ replaced: true }))).toMatch(/at index 1$/);
  });

  it('catches a batch that joins the kept points out of order', () => {
    const tail = createColumnsStore({ x: [0, 5, 4], y: [0, 0, 0] });
    const head = createColumnsStore({ x: [3, 2, 4], y: [0, 0, 0] });

    expect(findOrderedDataProblem(tail, [0], changes({ addedAtTail: 1 }))).toMatch(/"x".*index 2$/);
    expect(findOrderedDataProblem(head, [0], changes({ addedAtHead: 1 }))).toMatch(/"x".*index 1$/);
  });
});

describe('orderedXExtent', () => {
  it('is the first and last x', () => {
    expect(orderedXExtent(createColumnsStore({ x: [2, 3, 7], y: [0, 0, 0] }))).toEqual([2, 7]);
  });

  it('skips non-finite ends', () => {
    expect(orderedXExtent(createColumnsStore({ x: [Number.NaN, 2, 3, Infinity], y: [0, 0, 0, 0] }))).toEqual([2, 3]);
  });

  it('is undefined without finite x or with ends out of order', () => {
    expect(orderedXExtent(createColumnsStore({ x: [], y: [] }))).toBeUndefined();
    expect(orderedXExtent(createColumnsStore({ x: [Number.NaN], y: [0] }))).toBeUndefined();
    expect(orderedXExtent(createColumnsStore({ x: [5, 1], y: [0, 0] }))).toBeUndefined();
  });
});
