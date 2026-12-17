import { describe, expectTypeOf, test } from 'vitest';

import {
  createBinTransform,
  createColumnsStore,
  createStackTransform,
  type BinOptions,
  type BinTransform,
  type ColumnKey,
  type ColumnsPendingChanges,
  type DerivedColumnsStore,
  type ReadonlyColumnsStore,
  type StackOffset,
  type StackOptions,
  type StackTransform,
  type StoreColumn,
} from '../index.js';

const store = createColumnsStore({ x: [0, 1], y: [[1, 2], [3, 4]], size: [1, 1] });

describe('StoreColumn', () => {
  test('names a y column by index, or another column by name, of a read-only store', () => {
    expectTypeOf<StoreColumn>().toEqualTypeOf<{
      readonly store: ReadonlyColumnsStore;
      readonly column?: ColumnKey;
    }>();
    expectTypeOf<ColumnKey>().toEqualTypeOf<number | 'x' | 'y0' | 'category' | 'size' | 'color'>();

    const readonly: ReadonlyColumnsStore = store;
    expectTypeOf({ store: readonly }).toExtend<StoreColumn>();
    expectTypeOf({ store, column: 'size' as const }).toExtend<StoreColumn>();
    // @ts-expect-error not a column name
    const unknownColumn: StoreColumn = { store, column: 'z' };
    void unknownColumn;
  });
});

describe('DerivedColumnsStore', () => {
  test('is a read-only columns store that can acknowledge a sync, and nothing more', () => {
    expectTypeOf<DerivedColumnsStore>().toExtend<ReadonlyColumnsStore>();
    expectTypeOf<DerivedColumnsStore['acknowledgeSync']>().toEqualTypeOf<() => void>();
    expectTypeOf<DerivedColumnsStore['pendingChanges']>().toEqualTypeOf<ColumnsPendingChanges>();
    expectTypeOf<DerivedColumnsStore>().not.toHaveProperty('append');
    expectTypeOf<DerivedColumnsStore>().not.toHaveProperty('replace');
    expectTypeOf<DerivedColumnsStore>().not.toHaveProperty('trimHead');
  });
});

describe('createStackTransform', () => {
  test('takes layers and optional options, and returns a stack transform', () => {
    expectTypeOf(createStackTransform).toBeCallableWith([{ store, column: 0 }, { store, column: 1 }]);
    expectTypeOf(createStackTransform).toBeCallableWith([], {
      offset: 'diverging',
      excluded: new Set([1]),
      order: [1, 0],
    });
    expectTypeOf(createStackTransform).parameter(0).toEqualTypeOf<readonly StoreColumn[]>();
    expectTypeOf(createStackTransform).parameter(1).toEqualTypeOf<StackOptions | undefined>();
    expectTypeOf(createStackTransform).returns.toEqualTypeOf<StackTransform>();
  });

  test('offers the zero-based and diverging offsets only', () => {
    expectTypeOf<StackOffset>().toEqualTypeOf<'zero-based' | 'diverging'>();
    // @ts-expect-error not an offset
    createStackTransform([], { offset: 'expand' });
  });

  test('exposes its output, input revision and per-layer bounds', () => {
    const stack = createStackTransform([{ store }]);

    expectTypeOf(stack.kind).toEqualTypeOf<'stack'>();
    expectTypeOf(stack.layerCount).toEqualTypeOf<number>();
    expectTypeOf(stack.output).toEqualTypeOf<DerivedColumnsStore>();
    expectTypeOf(stack.inputRevision).toEqualTypeOf<number>();
    expectTypeOf(stack.update).returns.toEqualTypeOf<DerivedColumnsStore>();
    expectTypeOf(stack.setOptions).parameter(0).toEqualTypeOf<StackOptions | undefined>();
    expectTypeOf(stack.lower).returns.toEqualTypeOf<Float32Array>();
    expectTypeOf(stack.upper).returns.toEqualTypeOf<Float32Array>();
    expectTypeOf(stack.dispose).returns.toEqualTypeOf<void>();
  });

  test('keeps its output and state read-only', () => {
    const stack = createStackTransform([{ store }]);

    // @ts-expect-error the output belongs to the transform
    stack.output = createStackTransform([]).output;
    // @ts-expect-error the input revision is read-only
    stack.inputRevision = 1;
  });
});

describe('createBinTransform', () => {
  test('takes one column and optional options, and returns a bin transform', () => {
    expectTypeOf(createBinTransform).toBeCallableWith({ store });
    expectTypeOf(createBinTransform).toBeCallableWith({ store, column: 'x' }, { domain: [0, 10], count: 5 });
    expectTypeOf(createBinTransform).toBeCallableWith({ store }, { thresholds: Float64Array.of(1, 2) });
    expectTypeOf(createBinTransform).parameter(0).toEqualTypeOf<StoreColumn>();
    expectTypeOf(createBinTransform).parameter(1).toEqualTypeOf<BinOptions | undefined>();
    expectTypeOf(createBinTransform).returns.toEqualTypeOf<BinTransform>();
  });

  test('types its options', () => {
    expectTypeOf<BinOptions>().toEqualTypeOf<{
      readonly count?: number;
      readonly thresholds?: ArrayLike<number>;
      readonly domain?: readonly [number, number];
    }>();
    // @ts-expect-error a domain is a pair
    createBinTransform({ store }, { domain: [0, 1, 2] });
  });

  test('exposes its output, input revision, domain and bins', () => {
    const bins = createBinTransform({ store });

    expectTypeOf(bins.kind).toEqualTypeOf<'bin'>();
    expectTypeOf(bins.output).toEqualTypeOf<DerivedColumnsStore>();
    expectTypeOf(bins.inputRevision).toEqualTypeOf<number>();
    expectTypeOf(bins.incremental).toEqualTypeOf<boolean>();
    expectTypeOf(bins.domain).toEqualTypeOf<readonly [number, number] | undefined>();
    expectTypeOf(bins.update).returns.toEqualTypeOf<DerivedColumnsStore>();
    expectTypeOf(bins.lowerEdge).toEqualTypeOf<(bin: number) => number>();
    expectTypeOf(bins.upperEdge).toEqualTypeOf<(bin: number) => number>();
    expectTypeOf(bins.count).toEqualTypeOf<(bin: number) => number>();
    expectTypeOf(bins.dispose).returns.toEqualTypeOf<void>();
  });
});
