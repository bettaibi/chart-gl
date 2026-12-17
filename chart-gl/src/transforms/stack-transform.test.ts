import { describe, expect, it } from 'vitest';

import { createColumnsStore, type ColumnsStore, type ReadonlyColumnsStore } from '../data/columns-store.js';
import type { ColumnsPendingChanges } from '../data/pending-changes.js';
import { createStackTransform, type StackOffset, type StackTransform } from './stack-transform.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

const NO_CHANGES: ColumnsPendingChanges = {
  replaced: false,
  addedAtHead: 0,
  addedAtTail: 0,
  removedFromHead: 0,
  removedFromTail: 0,
};
const pending = (changes: Partial<ColumnsPendingChanges>): ColumnsPendingChanges => ({ ...NO_CHANGES, ...changes });

const ramp = (length: number, start = 0) => Float64Array.from({ length }, (_, index) => start + index);

/** Deterministic pseudo-random integers in [-50, 50] (mulberry32), so sums are exact in Float32. */
function randomIntegers(length: number, seed: number): Float32Array {
  let state = seed;
  const values = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    values[index] = (((t ^ (t >>> 14)) >>> 0) % 101) - 50;
  }
  return values;
}

/** One store with a y column per layer, on x = 0 … n - 1. */
function layeredStore(columns: readonly ArrayLike<number>[], start = 0): ColumnsStore {
  const length = columns[0]?.length ?? 0;
  return createColumnsStore({ x: ramp(length, start), y: columns.map((column) => Float32Array.from(column)) }, { ordered: true });
}

/** Every y column of `store`, as stack layers. */
const layersOf = (store: ReadonlyColumnsStore) => store.y.map((_, column) => ({ store, column }));

const bounds = (stack: StackTransform, layer: number) => ({
  lower: Array.from(stack.lower(layer)),
  upper: Array.from(stack.upper(layer)),
});

/** Stacks plain arrays the simple way, for comparison with the transform's output. */
function referenceStack(columns: readonly ArrayLike<number>[], offset: StackOffset = 'zero-based') {
  const length = columns[0]?.length ?? 0;
  const lower = columns.map(() => new Array<number>(length));
  const upper = columns.map(() => new Array<number>(length));
  for (let index = 0; index < length; index++) {
    let positive = 0;
    let negative = 0;
    columns.forEach((column, layer) => {
      const value = column[index];
      if (offset === 'diverging' && value < 0) {
        upper[layer][index] = negative;
        negative += value;
        lower[layer][index] = negative;
      } else {
        lower[layer][index] = positive;
        positive += value;
        upper[layer][index] = positive;
      }
    });
  }
  return { lower, upper };
}

function expectMatchesReference(stack: StackTransform, store: ReadonlyColumnsStore, offset?: StackOffset): void {
  const reference = referenceStack(store.y, offset);
  for (let layer = 0; layer < store.y.length; layer++) {
    expect(Array.from(stack.lower(layer))).toEqual(reference.lower[layer]);
    expect(Array.from(stack.upper(layer))).toEqual(reference.upper[layer]);
  }
  expect(Array.from(stack.output.x)).toEqual(Array.from(store.x));
}

describe('stack transform offsets', () => {
  it('stacks zero-based: each lower bound is the upper bound below it, starting from 0', () => {
    const store = layeredStore([
      [1, 2],
      [3, 4],
    ]);

    const stack = createStackTransform(layersOf(store), { offset: 'zero-based' });

    expect(bounds(stack, 0)).toEqual({ lower: [0, 0], upper: [1, 2] });
    expect(bounds(stack, 1)).toEqual({ lower: [1, 2], upper: [4, 6] });
  });

  it('lays the output out as lower and upper columns per layer, sharing x', () => {
    const store = layeredStore(
      [
        [1, 2],
        [3, 4],
      ],
      10,
    );

    const { output } = createStackTransform(layersOf(store));

    expect(output.length).toBe(2);
    expect(Array.from(output.x)).toEqual([10, 11]);
    expect(output.y.map((column) => Array.from(column))).toEqual([
      [0, 0],
      [1, 2],
      [1, 2],
      [4, 6],
    ]);
    expect(output.ordered).toBe(true);
  });

  it('is zero-based by default', () => {
    const store = layeredStore([[2], [-3]]);

    const stack = createStackTransform(layersOf(store));

    expect(bounds(stack, 1)).toEqual({ lower: [2], upper: [-1] });
  });

  it('stacks diverging: positive values up from 0, negative values down from 0', () => {
    const store = layeredStore([
      [2, -1],
      [-3, 4],
    ]);

    const stack = createStackTransform(layersOf(store), { offset: 'diverging' });

    expect(bounds(stack, 0)).toEqual({ lower: [0, -1], upper: [2, 0] });
    expect(bounds(stack, 1)).toEqual({ lower: [-3, 0], upper: [0, 4] });
  });

  it('stacks diverging on positive, negative and mixed-sign data', () => {
    const store = layeredStore([randomIntegers(200, 1), randomIntegers(200, 2), randomIntegers(200, 3)]);

    const stack = createStackTransform(layersOf(store), { offset: 'diverging' });

    expectMatchesReference(stack, store, 'diverging');
  });

  it('puts a diverging value of 0 on top of the positive stack', () => {
    const store = layeredStore([[2], [-1], [0], [3]]);

    const stack = createStackTransform(layersOf(store), { offset: 'diverging' });

    expect(bounds(stack, 2)).toEqual({ lower: [2], upper: [2] });
    expect(bounds(stack, 3)).toEqual({ lower: [2], upper: [5] });
  });

  it('stacks in the given order, keeping each layer at its own output columns', () => {
    const store = layeredStore([[1], [3], [5]]);

    const stack = createStackTransform(layersOf(store), { order: [2, 0, 1] });

    expect(bounds(stack, 2)).toEqual({ lower: [0], upper: [5] });
    expect(bounds(stack, 0)).toEqual({ lower: [5], upper: [6] });
    expect(bounds(stack, 1)).toEqual({ lower: [6], upper: [9] });
  });

  it('stacks columns of several stores, as one per stacked bar series', () => {
    const a = createColumnsStore({ x: [0, 1], y: [1, 2] });
    const b = createColumnsStore({ x: [0, 1], y: [3, 4] });

    const stack = createStackTransform([{ store: a }, { store: b }]);

    expect(bounds(stack, 1)).toEqual({ lower: [1, 2], upper: [4, 6] });
  });

  it('stacks any numeric column of a store', () => {
    const store = createColumnsStore({ x: [0, 1], y: [1, 2], size: [10, 20] });

    const stack = createStackTransform([{ store, column: 'size' }, { store, column: 0 }]);

    expect(bounds(stack, 1)).toEqual({ lower: [10, 20], upper: [11, 22] });
  });
});

describe('stack transform exclusion', () => {
  it('gives an excluded layer equal lower and upper bounds, leaving the layers below unchanged', () => {
    const store = layeredStore([
      [1, 2],
      [3, 4],
    ]);

    const stack = createStackTransform(layersOf(store), { excluded: [1] });

    expect(bounds(stack, 0)).toEqual({ lower: [0, 0], upper: [1, 2] });
    expect(stack.lower(1)).toEqual(stack.upper(1));
  });

  it('stacks the layers above an excluded layer as if it were absent', () => {
    const store = layeredStore([[1, 2], [30, 40], [5, 6]]);

    const stack = createStackTransform(layersOf(store), { excluded: [1] });

    expect(stack.lower(2)).toEqual(stack.upper(0));
    expect(bounds(stack, 2)).toEqual({ lower: [1, 2], upper: [6, 8] });
  });

  it('handles excluding the first and the last layer', () => {
    const store = layeredStore([[1], [3], [5]]);

    const first = createStackTransform(layersOf(store), { excluded: [0] });
    const last = createStackTransform(layersOf(store), { excluded: [2] });

    expect(bounds(first, 0)).toEqual({ lower: [0], upper: [0] });
    expect(bounds(first, 1)).toEqual({ lower: [0], upper: [3] });
    expect(bounds(last, 2)).toEqual({ lower: [4], upper: [4] });
  });

  it('gives every bound 0 when every layer is excluded', () => {
    const store = layeredStore([randomIntegers(20, 4), randomIntegers(20, 5)]);

    for (const offset of ['zero-based', 'diverging'] as const) {
      const stack = createStackTransform(layersOf(store), { offset, excluded: new Set([0, 1]) });

      expect(stack.output.y.every((column) => column.every((bound) => bound === 0))).toBe(true);
    }
  });

  it('keeps an excluded diverging layer at zero thickness on the positive stack', () => {
    const store = layeredStore([[2], [-5], [3]]);

    const stack = createStackTransform(layersOf(store), { offset: 'diverging', excluded: [1] });

    expect(bounds(stack, 1)).toEqual({ lower: [2], upper: [2] });
    expect(bounds(stack, 2)).toEqual({ lower: [2], upper: [5] });
  });
});

describe('stack transform non-finite values', () => {
  it('leaves a gap in the layer and stacks the layers above as if the value were 0', () => {
    const store = layeredStore([
      [1, 1, 1],
      [2, NaN, Infinity],
      [4, 4, 4],
    ]);

    const stack = createStackTransform(layersOf(store));

    expect(bounds(stack, 1)).toEqual({ lower: [1, NaN, NaN], upper: [3, NaN, NaN] });
    expect(bounds(stack, 2)).toEqual({ lower: [3, 1, 1], upper: [7, 5, 5] });
  });
});

describe('stack transform incremental updates', () => {
  it('computes only appended points, and reports them as added at the tail', () => {
    const store = layeredStore([randomIntegers(1_000_000, 6), randomIntegers(1_000_000, 7)]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();
    const before = { lower: stack.lower(1).slice(0, 10), upper: stack.upper(1).slice(0, 10) };
    // Writing to an adopted array is unsupported; here it proves the old points aren't re-read.
    store.y[0].fill(1_000, 0, 10);

    store.append({ x: ramp(100, 1_000_000), y: [randomIntegers(100, 8), randomIntegers(100, 9)] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ addedAtTail: 100 }));
    expect(stack.output.length).toBe(1_000_100);
    expect(stack.lower(1).slice(0, 10)).toEqual(before.lower);
    expect(stack.upper(1).slice(0, 10)).toEqual(before.upper);
    const tail = referenceStack(store.y.map((column) => column.subarray(1_000_000)));
    expect(Array.from(stack.upper(1).subarray(1_000_000))).toEqual(tail.upper[1]);
    expect(Array.from(stack.output.x.subarray(1_000_000))).toEqual(Array.from(ramp(100, 1_000_000)));
  });

  it('computes prepended points, and reports them as added at the head', () => {
    const store = layeredStore([randomIntegers(50, 10), randomIntegers(50, 11)], 100);
    const stack = createStackTransform(layersOf(store), { offset: 'diverging' });
    stack.output.acknowledgeSync();

    store.prepend({ x: ramp(10, 90), y: [randomIntegers(10, 12), randomIntegers(10, 13)] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ addedAtHead: 10 }));
    expectMatchesReference(stack, store, 'diverging');
  });

  it('trims the output as the inputs are trimmed, and reports the removal', () => {
    const store = layeredStore([randomIntegers(500, 14), randomIntegers(500, 15)]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();

    store.trimHead(50);
    store.trimTail(20);
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ removedFromHead: 50, removedFromTail: 20 }));
    expect(stack.output.length).toBe(430);
    expectMatchesReference(stack, store);
  });

  it('follows a sliding window: append, then trim the head', () => {
    const store = layeredStore([randomIntegers(100, 16), randomIntegers(100, 17)]);
    const stack = createStackTransform(layersOf(store));

    for (let step = 0; step < 5; step++) {
      stack.output.acknowledgeSync();
      store.append({ x: ramp(30, 100 + 30 * step), y: [randomIntegers(30, 18 + step), randomIntegers(30, 30 + step)] });
      store.trimHead(30);
      stack.update();

      expect(stack.output.pendingChanges).toEqual(pending({ addedAtTail: 30, removedFromHead: 30 }));
      expectMatchesReference(stack, store);
    }
  });

  it('sees every change whenever the frame acknowledges the input stores', () => {
    const store = layeredStore([randomIntegers(100, 40)]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();

    store.append({ x: ramp(5, 100), y: [randomIntegers(5, 41)] });
    store.acknowledgeSync();
    store.append({ x: ramp(5, 105), y: [randomIntegers(5, 42)] });
    store.acknowledgeSync();
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ addedAtTail: 10 }));
    expectMatchesReference(stack, store);
  });

  it('recomputes everything when an input store is replaced, and reports a full replacement', () => {
    const store = layeredStore([randomIntegers(100, 43), randomIntegers(100, 44)]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();

    store.replace({ x: ramp(60), y: [randomIntegers(60, 45), randomIntegers(60, 46)] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ replaced: true }));
    expectMatchesReference(stack, store);
  });

  it('stacks incrementally across stores that change alike', () => {
    const a = createColumnsStore({ x: ramp(20), y: randomIntegers(20, 47) });
    const b = createColumnsStore({ x: ramp(20), y: randomIntegers(20, 48) });
    const stack = createStackTransform([{ store: a }, { store: b }]);
    stack.output.acknowledgeSync();

    a.append({ x: ramp(3, 20), y: [1, 2, 3] });
    b.append({ x: ramp(3, 20), y: [4, 5, 6] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ addedAtTail: 3 }));
    expect(Array.from(stack.upper(1).subarray(20))).toEqual([5, 7, 9]);
  });

  it('recomputes everything when stores of equal length changed differently', () => {
    const a = createColumnsStore({ x: ramp(20), y: randomIntegers(20, 49) });
    const b = createColumnsStore({ x: ramp(20), y: randomIntegers(20, 50) });
    const stack = createStackTransform([{ store: a }, { store: b }]);
    stack.output.acknowledgeSync();

    a.trimTail(1);
    a.append({ x: [19], y: [7] });
    b.append({ x: [20], y: [8] });
    b.trimHead(1);
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ replaced: true }));
    expect(stack.upper(1)[19]).toBe(15);
    expect(stack.lower(1)[0]).toBe(a.y[0][0]);
  });

  it('recomputes on every revision change of a store whose changes it cannot observe', () => {
    const store = layeredStore([[1, 2]]);
    const custom: ReadonlyColumnsStore = {
      kind: 'columns',
      id: 'custom',
      ordered: true,
      get length() {
        return store.length;
      },
      get revision() {
        return store.revision;
      },
      get x() {
        return store.x;
      },
      get y() {
        return store.y;
      },
      y0: undefined,
      category: undefined,
      size: undefined,
      color: undefined,
      origin: 0,
      pendingChanges: NO_CHANGES,
      relativeX: (start, end, target) => store.relativeX(start, end, target),
    };
    const stack = createStackTransform([{ store: custom }]);
    stack.output.acknowledgeSync();

    store.append({ x: [2], y: [3] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ replaced: true }));
    expect(bounds(stack, 0)).toEqual({ lower: [0, 0, 0], upper: [1, 2, 3] });
  });
});

describe('stack transform caching', () => {
  it('returns the output without recomputing while the input revision and options are unchanged', () => {
    const store = layeredStore([randomIntegers(10, 51), randomIntegers(10, 52)]);
    const stack = createStackTransform(layersOf(store));
    const revision = stack.output.revision;
    const upper = stack.upper(1).slice();
    store.y[0].fill(99);

    const output = stack.update();

    expect(output).toBe(stack.output);
    expect(output.revision).toBe(revision);
    expect(stack.upper(1)).toEqual(upper);
  });

  it('records the input revision: the highest revision of the input stores', () => {
    const a = createColumnsStore({ x: [0], y: [1] });
    const b = createColumnsStore({ x: [0], y: [2] });
    const stack = createStackTransform([{ store: a }, { store: b }]);

    expect(stack.inputRevision).toBe(Math.max(a.revision, b.revision));

    a.append({ x: [1], y: [1] });
    b.append({ x: [1], y: [1] });
    stack.update();

    expect(stack.inputRevision).toBe(b.revision);
  });

  it('recomputes when the excluded set changes, and its revision increases', () => {
    const store = layeredStore([
      [1, 2],
      [3, 4],
    ]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();
    const revision = stack.output.revision;

    stack.setOptions({ excluded: [0] });
    stack.update();

    expect(stack.output.revision).toBeGreaterThan(revision);
    expect(stack.output.pendingChanges).toEqual(pending({ replaced: true }));
    expect(bounds(stack, 1)).toEqual({ lower: [0, 0], upper: [3, 4] });
  });

  it('recomputes when the offset or the order changes', () => {
    const store = layeredStore([[-2], [3]]);
    const stack = createStackTransform(layersOf(store));

    stack.setOptions({ offset: 'diverging' });
    stack.update();
    expect(bounds(stack, 0)).toEqual({ lower: [-2], upper: [0] });

    stack.setOptions({ offset: 'diverging', order: [1, 0] });
    stack.update();
    expect(bounds(stack, 1)).toEqual({ lower: [0], upper: [3] });
  });

  it('does not recompute when the options are set to equal values', () => {
    const store = layeredStore([[1], [2], [3]]);
    const stack = createStackTransform(layersOf(store), { excluded: [2] });
    const revision = stack.output.revision;

    stack.setOptions({ offset: 'zero-based', excluded: new Set([2]), order: [0, 1, 2] });
    stack.update();

    expect(stack.output.revision).toBe(revision);
  });
});

describe('stack transform validation', () => {
  it('rejects layers of unequal length', () => {
    const a = createColumnsStore({ x: ramp(100), y: new Float32Array(100) });
    const b = createColumnsStore({ x: ramp(99), y: new Float32Array(99) });

    expect(() => createStackTransform([{ store: a }, { store: b }])).toThrow(INVALID_DATA);
  });

  it('rejects layers that become unequal, leaving the output unchanged until they agree again', () => {
    const a = createColumnsStore({ x: ramp(3), y: [1, 1, 1] });
    const b = createColumnsStore({ x: ramp(3), y: [2, 2, 2] });
    const stack = createStackTransform([{ store: a }, { store: b }]);
    stack.output.acknowledgeSync();
    const revision = stack.output.revision;

    a.append({ x: [3], y: [1] });

    expect(() => stack.update()).toThrow(INVALID_DATA);
    expect(stack.output.revision).toBe(revision);

    b.append({ x: [3], y: [2] });
    stack.update();

    expect(stack.output.pendingChanges).toEqual(pending({ addedAtTail: 1 }));
    expect(bounds(stack, 1)).toEqual({ lower: [1, 1, 1, 1], upper: [3, 3, 3, 3] });
  });

  it('rejects a layer whose column is missing from its store', () => {
    const store = createColumnsStore({ x: [0], y: [[1], [2]] });

    expect(() => createStackTransform([{ store, column: 2 }])).toThrow(INVALID_DATA);
    expect(() => createStackTransform([{ store, column: 'y0' }])).toThrow(INVALID_DATA);

    const stack = createStackTransform([{ store, column: 1 }]);
    store.replace({ x: [0], y: [1] });

    expect(() => stack.update()).toThrow(INVALID_DATA);
  });

  it('rejects layers that are not columns of a columns store', () => {
    const store = createColumnsStore({ x: [0], y: [1] });

    expect(() => createStackTransform(undefined as never)).toThrow(INVALID_DATA);
    expect(() => createStackTransform([null as never])).toThrow(INVALID_DATA);
    expect(() => createStackTransform([{ store: {} as never }])).toThrow(INVALID_DATA);
    expect(() => createStackTransform([{ store, column: -1 }])).toThrow(INVALID_DATA);
    expect(() => createStackTransform([{ store, column: 0.5 }])).toThrow(INVALID_DATA);
    expect(() => createStackTransform([{ store, column: 'z' as never }])).toThrow(INVALID_DATA);
  });

  it('rejects invalid options, keeping the previous ones', () => {
    const store = layeredStore([[1], [2]]);
    const layers = layersOf(store);

    expect(() => createStackTransform(layers, { offset: 'expand' as never })).toThrow(INVALID_DATA);
    expect(() => createStackTransform(layers, { excluded: [2] })).toThrow(INVALID_DATA);
    expect(() => createStackTransform(layers, { excluded: 1 as never })).toThrow(INVALID_DATA);
    expect(() => createStackTransform(layers, { order: [0] })).toThrow(INVALID_DATA);
    expect(() => createStackTransform(layers, { order: [0, 0] })).toThrow(INVALID_DATA);
    expect(() => createStackTransform(layers, { order: [0, 2] })).toThrow(INVALID_DATA);

    const stack = createStackTransform(layers, { excluded: [1] });
    expect(() => stack.setOptions({ order: [1, 1] })).toThrow(INVALID_DATA);
    stack.update();
    expect(bounds(stack, 1)).toEqual({ lower: [1], upper: [1] });
  });

  it('rejects a layer index outside the layers when reading bounds', () => {
    const stack = createStackTransform(layersOf(layeredStore([[1]])));

    expect(() => stack.lower(1)).toThrow(INVALID_DATA);
    expect(() => stack.upper(-1)).toThrow(INVALID_DATA);
  });

  it('names the stores in messages, never data values', () => {
    const a = createColumnsStore({ x: [0, 1], y: [12345.5, 67890.25] }, { id: 'revenue' });
    const b = createColumnsStore({ x: [0], y: [24680.75] }, { id: 'cost' });

    expect(() => createStackTransform([{ store: a }, { store: b }])).toThrow(
      expect.objectContaining({ message: expect.stringContaining('"cost"') }),
    );
    try {
      createStackTransform([{ store: a }, { store: b }]);
    } catch (error) {
      expect(String(error)).not.toMatch(/12345|67890|24680/);
    }
  });
});

describe('stack transform edge cases and disposal', () => {
  it('gives an empty output for zero layers, without error', () => {
    const stack = createStackTransform([]);

    expect(stack.layerCount).toBe(0);
    expect(stack.inputRevision).toBe(0);
    expect(stack.output.length).toBe(0);
    expect(stack.update().length).toBe(0);
    stack.setOptions({ offset: 'diverging' });
    expect(stack.update().length).toBe(0);
  });

  it('gives an empty output for empty inputs, then stacks what arrives', () => {
    const store = createColumnsStore({ x: [], y: [[], []] }, { ordered: true });
    const stack = createStackTransform(layersOf(store));

    expect(stack.output.length).toBe(0);

    const y = [
      [1, 2],
      [3, 4],
    ];
    store.append({ x: [0, 1], y });
    stack.update();

    expect(bounds(stack, 1)).toEqual({ lower: [1, 2], upper: [4, 6] });
  });

  it('empties its output and stops following the inputs once disposed', () => {
    const store = layeredStore([randomIntegers(10, 53), randomIntegers(10, 54)]);
    const stack = createStackTransform(layersOf(store));
    stack.output.acknowledgeSync();

    stack.dispose();
    stack.dispose();

    expect(stack.output.length).toBe(0);
    expect(stack.output.pendingChanges).toEqual(pending({ replaced: true }));
    expect(stack.lower(1).length).toBe(0);

    store.append({ x: [10], y: [[1], [2]] });
    expect(stack.update().length).toBe(0);
  });
});
