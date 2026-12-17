import { describe, expectTypeOf, test } from 'vitest';

import {
  ChartGLError,
  createColumnsStore,
  createColumnsStoreFromPoints,
  createMatrixStore,
  createRecordsStore,
  type ChartGLErrorCode,
  type ColumnsInput,
  type ColumnsPendingChanges,
  type ColumnsStore,
  type MatrixStore,
  type ReadonlyColumnsStore,
  type ReadonlyMatrixStore,
  type ReadonlyRecordsStore,
  type RecordsStore,
  type StorePendingChanges,
  type ValueRecord,
  type ValuesRecord,
  type XYPoint,
} from '../index.js';

describe('createColumnsStore', () => {
  test('takes typed arrays or numeric arrays, one y or several, and optional extras', () => {
    expectTypeOf(createColumnsStore).toBeCallableWith({ x: new Float64Array(1), y: new Float32Array(1) });
    expectTypeOf(createColumnsStore).toBeCallableWith({ x: [1], y: [[1], new Float32Array(1)] });
    expectTypeOf(createColumnsStore).toBeCallableWith(
      { x: [1], y: [1], y0: [0], category: new Uint32Array(1), size: [1], color: [1] },
      { ordered: true, id: 'loss' },
    );
    expectTypeOf(createColumnsStore).parameter(0).toEqualTypeOf<ColumnsInput>();
    expectTypeOf(createColumnsStore).returns.toEqualTypeOf<ColumnsStore>();
  });

  test('requires x and y', () => {
    // @ts-expect-error y is required
    createColumnsStore({ x: [1] });
    // @ts-expect-error x is required
    createColumnsStore({ y: [1] });
    // @ts-expect-error columns hold numbers
    createColumnsStore({ x: ['1'], y: [1] });
  });

  test('exposes typed columns, revision, origin and pending changes', () => {
    const store = createColumnsStore({ x: [1], y: [1] });

    expectTypeOf(store.kind).toEqualTypeOf<'columns'>();
    expectTypeOf(store.x).toEqualTypeOf<Float64Array>();
    expectTypeOf(store.y).toEqualTypeOf<readonly Float32Array[]>();
    expectTypeOf(store.y0).toEqualTypeOf<Float32Array | undefined>();
    expectTypeOf(store.category).toEqualTypeOf<Uint32Array | undefined>();
    expectTypeOf(store.size).toEqualTypeOf<Float32Array | undefined>();
    expectTypeOf(store.color).toEqualTypeOf<Float32Array | undefined>();
    expectTypeOf(store.revision).toEqualTypeOf<number>();
    expectTypeOf(store.origin).toEqualTypeOf<number>();
    expectTypeOf(store.pendingChanges).toEqualTypeOf<ColumnsPendingChanges>();
    expectTypeOf(store.relativeX).returns.toEqualTypeOf<Float32Array>();
    expectTypeOf(store.append).parameter(0).toEqualTypeOf<ColumnsInput>();
  });

  test('is readable through its read-only type, which has no mutation methods', () => {
    expectTypeOf<ColumnsStore>().toExtend<ReadonlyColumnsStore>();
    expectTypeOf<ReadonlyColumnsStore>().not.toHaveProperty('append');
    expectTypeOf<ReadonlyColumnsStore>().not.toHaveProperty('acknowledgeSync');
  });
});

describe('createColumnsStoreFromPoints', () => {
  test('takes { x, y } points and returns a columns store', () => {
    expectTypeOf(createColumnsStoreFromPoints).parameter(0).toEqualTypeOf<readonly XYPoint[]>();
    expectTypeOf(createColumnsStoreFromPoints).returns.toEqualTypeOf<ColumnsStore>();
    // @ts-expect-error points need a y
    createColumnsStoreFromPoints([{ x: 1 }]);
  });
});

describe('createMatrixStore', () => {
  test('takes values with their shape and optional labels', () => {
    const store = createMatrixStore({ values: new Float32Array(4), rows: 2, columns: 2, rowLabels: ['a', 'b'] });

    expectTypeOf(store).toEqualTypeOf<MatrixStore>();
    expectTypeOf(store.values).toEqualTypeOf<Float32Array>();
    expectTypeOf(store.get(0, 0)).toEqualTypeOf<number>();
    expectTypeOf(store.rowLabels).toEqualTypeOf<readonly string[] | undefined>();
    expectTypeOf(store.pendingChanges).toEqualTypeOf<StorePendingChanges>();
    expectTypeOf<MatrixStore>().toExtend<ReadonlyMatrixStore>();
    // @ts-expect-error rows and columns are required
    createMatrixStore({ values: [1] });
    // @ts-expect-error labels are strings
    createMatrixStore({ values: [1], rows: 1, columns: 1, rowLabels: [1] });
  });
});

describe('createRecordsStore', () => {
  test('infers the item shape from the input', () => {
    const pie = createRecordsStore([{ label: 'A', value: 1 }]);
    const multi = createRecordsStore([{ label: 'A', values: [1, 2] }]);

    expectTypeOf(pie).toEqualTypeOf<RecordsStore<ValueRecord>>();
    expectTypeOf(pie.items).toEqualTypeOf<readonly ValueRecord[]>();
    expectTypeOf(multi).toEqualTypeOf<RecordsStore<ValuesRecord>>();
    expectTypeOf<RecordsStore<ValueRecord>>().toExtend<ReadonlyRecordsStore<ValueRecord>>();
  });

  test('rejects items that mix value and values, or lack a label', () => {
    // @ts-expect-error one item shape per store
    createRecordsStore([{ label: 'A', value: 1 }, { label: 'B', values: [1] }]);
    // @ts-expect-error a label is required
    createRecordsStore([{ value: 1 }]);
    // @ts-expect-error replacement items keep the store's shape
    createRecordsStore([{ label: 'A', value: 1 }]).replace([{ label: 'A', values: [1] }]);
  });
});

describe('ChartGLError', () => {
  test('carries a typed code', () => {
    const error = new ChartGLError('INVALID_DATA', 'message');

    expectTypeOf(error).toExtend<Error>();
    expectTypeOf(error.code).toEqualTypeOf<ChartGLErrorCode>();
    expectTypeOf<'INVALID_DATA'>().toExtend<ChartGLErrorCode>();
    // @ts-expect-error unknown codes are rejected
    new ChartGLError('NOT_A_CODE', 'message');
  });
});
