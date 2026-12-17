import { describe, expect, it } from 'vitest';

import { createMatrixStore, type MatrixStore } from './matrix-store.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

const cells = (count: number) => Float32Array.from({ length: count }, (_, index) => index);

function snapshot(store: MatrixStore) {
  return {
    revision: store.revision,
    rows: store.rows,
    columns: store.columns,
    values: store.values,
    rowLabels: store.rowLabels,
    columnLabels: store.columnLabels,
    pendingChanges: store.pendingChanges,
  };
}

describe('createMatrixStore', () => {
  it('reads cell (row 2, column 3) of a 3 × 4 matrix at row-major offset 11', () => {
    const values = cells(12);

    const store = createMatrixStore({
      values,
      rows: 3,
      columns: 4,
      rowLabels: ['q0', 'q1', 'q2'],
      columnLabels: ['k0', 'k1', 'k2', 'k3'],
    });

    expect(store.kind).toBe('matrix');
    expect(store.get(2, 3)).toBe(values[11]);
    expect(store.get(0, 1)).toBe(values[1]);
    expect(store.rows).toBe(3);
    expect(store.columns).toBe(4);
    expect(store.rowLabels).toEqual(['q0', 'q1', 'q2']);
    expect(store.columnLabels).toEqual(['k0', 'k1', 'k2', 'k3']);
  });

  it('adopts a Float32Array by reference and copies other numeric input', () => {
    const values = cells(4);

    expect(createMatrixStore({ values, rows: 2, columns: 2 }).values).toBe(values);

    const copied = createMatrixStore({ values: [1, 2, 3, 4], rows: 2, columns: 2 }).values;
    expect(copied).toBeInstanceOf(Float32Array);
    expect([...copied]).toEqual([1, 2, 3, 4]);
  });

  it('copies the labels, so later changes to them do not reach the store', () => {
    const rowLabels = ['a', 'b'];
    const store = createMatrixStore({ values: cells(2), rows: 2, columns: 1, rowLabels });

    rowLabels[0] = 'changed';

    expect(store.rowLabels).toEqual(['a', 'b']);
    expect(Object.isFrozen(store.rowLabels)).toBe(true);
  });

  it('has no labels by default', () => {
    const store = createMatrixStore({ values: cells(1), rows: 1, columns: 1 });

    expect(store.rowLabels).toBeUndefined();
    expect(store.columnLabels).toBeUndefined();
    expect(store.id).toBeUndefined();
  });

  it('accepts an empty matrix', () => {
    expect(createMatrixStore({ values: [], rows: 0, columns: 5 }).values).toHaveLength(0);
  });
});

describe('createMatrixStore validation', () => {
  it('rejects a 3 × 4 matrix with only 3 column labels', () => {
    expect(() =>
      createMatrixStore({ values: cells(12), rows: 3, columns: 4, columnLabels: ['k0', 'k1', 'k2'] }),
    ).toThrow(INVALID_DATA);
  });

  it('rejects row labels that do not match the row count', () => {
    expect(() => createMatrixStore({ values: cells(12), rows: 3, columns: 4, rowLabels: ['q0'] })).toThrow(
      INVALID_DATA,
    );
  });

  it('rejects values whose length is not rows × columns', () => {
    expect(() => createMatrixStore({ values: cells(11), rows: 3, columns: 4 })).toThrow(INVALID_DATA);
    expect(() => createMatrixStore({ values: cells(13), rows: 3, columns: 4 })).toThrow(INVALID_DATA);
  });

  it('rejects counts that are not non-negative integers', () => {
    expect(() => createMatrixStore({ values: cells(0), rows: -1, columns: 0 })).toThrow(INVALID_DATA);
    expect(() => createMatrixStore({ values: cells(6), rows: 1.5, columns: 4 })).toThrow(INVALID_DATA);
    expect(() => createMatrixStore({ values: cells(6), rows: '2' as never, columns: 3 })).toThrow(INVALID_DATA);
  });

  it('rejects labels that are not strings, without echoing the label', () => {
    const error = (() => {
      try {
        createMatrixStore({ values: cells(2), rows: 2, columns: 1, rowLabels: ['secret-token', 42 as never] });
      } catch (caught) {
        return caught as Error;
      }
      return undefined;
    })();

    expect(error).toMatchObject({ code: 'INVALID_DATA' });
    expect(error?.message).toContain('rowLabels[1]');
    expect(error?.message).not.toContain('secret-token');
  });

  it('rejects values that are not numeric', () => {
    expect(() => createMatrixStore({ values: 'abcd' as never, rows: 2, columns: 2 })).toThrow(INVALID_DATA);
  });

  it('rejects reading a cell outside the matrix', () => {
    const store = createMatrixStore({ values: cells(12), rows: 3, columns: 4 });

    expect(() => store.get(3, 0)).toThrow(INVALID_DATA);
    expect(() => store.get(0, 4)).toThrow(INVALID_DATA);
    expect(() => store.get(-1, 0)).toThrow(INVALID_DATA);
    expect(() => store.get(0.5, 0)).toThrow(INVALID_DATA);
  });
});

describe('MatrixStore.replace', () => {
  it('replaces the contents wholesale, possibly with a new shape, and increases the revision', () => {
    const store = createMatrixStore({ values: cells(4), rows: 2, columns: 2 });
    store.acknowledgeSync();
    const { revision } = store;
    const values = cells(6);

    store.replace({ values, rows: 2, columns: 3, columnLabels: ['a', 'b', 'c'] });

    expect(store.revision).toBeGreaterThan(revision);
    expect(store.values).toBe(values);
    expect(store.columns).toBe(3);
    expect(store.columnLabels).toEqual(['a', 'b', 'c']);
    expect(store.get(1, 2)).toBe(5);
  });

  it('reports a new or replaced matrix as a full replacement until the sync is acknowledged', () => {
    const store = createMatrixStore({ values: cells(1), rows: 1, columns: 1 });
    expect(store.pendingChanges).toEqual({ replaced: true });

    store.acknowledgeSync();
    expect(store.pendingChanges).toEqual({ replaced: false });

    store.replace({ values: cells(1), rows: 1, columns: 1 });
    expect(store.pendingChanges).toEqual({ replaced: true });
  });

  it('leaves the store unchanged when the replacement is invalid', () => {
    const store = createMatrixStore({ values: cells(4), rows: 2, columns: 2, rowLabels: ['a', 'b'] });
    store.acknowledgeSync();
    const before = snapshot(store);

    expect(() => store.replace({ values: cells(5), rows: 2, columns: 2 })).toThrow(INVALID_DATA);
    expect(snapshot(store)).toEqual(before);
  });
});
