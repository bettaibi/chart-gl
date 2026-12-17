import {
  createColumnsStore,
  observeColumnsChanges,
  type ColumnsChangeObserver,
  type ColumnsInput,
  type ColumnsStore,
  type ReadonlyColumnsStore,
} from '../data/columns-store.js';
import type { ColumnsPendingChanges } from '../data/pending-changes.js';
import { describeStore, invalidData } from '../data/validation.js';
import type { DerivedColumnsStore } from './derived-columns-store.js';
import { readColumn, resolveStoreColumn, type ResolvedColumn, type StoreColumn } from './store-column.js';

/**
 * How layers stack.
 *
 * - `'zero-based'`: each layer's lower bound is the upper bound of the layer below it, starting
 *   from 0, whatever the sign of the values. A negative value gives an upper bound below the lower
 *   bound. This is d3-shape's `stackOffsetNone`.
 * - `'diverging'`: values of 0 or more stack upward from 0, and negative values stack downward
 *   from 0, independently. A negative value's bounds are ordered lower below upper. This suits
 *   mixed-sign data. Unlike d3-shape's `stackOffsetDiverging`, a value of exactly 0 sits on top of
 *   the positive stack rather than at 0, so a zero-thickness band never cuts across the layers.
 */
export type StackOffset = 'zero-based' | 'diverging';

/** Options for {@link createStackTransform} and {@link StackTransform.setOptions}. */
export interface StackOptions {
  /**
   * How layers stack. See {@link StackOffset}. Stacked charts choose their own default.
   *
   * @defaultValue `'zero-based'`
   */
  readonly offset?: StackOffset;
  /**
   * The layers to leave out, by their index in the layers passed to
   * {@link createStackTransform}. An excluded layer has zero thickness: its lower and upper bounds
   * are equal, and the layers above it stack as if it were absent. Stacked charts use this to
   * hide a series.
   *
   * @defaultValue none
   */
  readonly excluded?: Iterable<number>;
  /**
   * The stacking order, bottom first: every layer index exactly once. Output columns stay at their
   * layer's index whatever the order.
   *
   * @defaultValue the order the layers were given in.
   */
  readonly order?: readonly number[];
}

/**
 * Stacks aligned `y` layers into per-layer lower and upper bounds. Create one with
 * {@link createStackTransform}.
 *
 * The output is a {@link DerivedColumnsStore} with the first layer's `x` and two `y` columns per
 * layer, in layer order: `y[2 * i]` is layer `i`'s lower bound and `y[2 * i + 1]` its upper bound,
 * whatever the stacking order. {@link StackTransform.lower} and {@link StackTransform.upper} read
 * them by layer.
 *
 * **Non-finite values.** A `NaN` or `±Infinity` value leaves a gap: that layer's lower and upper
 * bounds are both `NaN` at that point, and the layers above it stack as if its value were 0.
 *
 * **Incremental updates.** {@link StackTransform.update} computes only what changed since it last
 * ran. Points appended or prepended to every input store are stacked at O(k × layers) for k new
 * points and reported as added at the tail or head. Trims are reported as removed points. A
 * replaced input store, a changed option, or input stores that changed differently from one
 * another recompute everything and report a full replacement.
 */
export interface StackTransform {
  /** Always `'stack'`. */
  readonly kind: 'stack';
  /** The number of layers. */
  readonly layerCount: number;
  /**
   * The stacked bounds, as of the last {@link StackTransform.update}. The same store for the
   * transform's lifetime.
   */
  readonly output: DerivedColumnsStore;
  /**
   * The input revision the output was computed from: the highest revision of the input stores. It
   * changes whenever any input store changes, because revisions come from one counter shared by
   * all stores. `0` with no layers.
   */
  readonly inputRevision: number;
  /**
   * Brings the output up to date with the input stores and options, and returns it. When neither
   * has changed since the last update, it returns the output as it is, without any work. Call it
   * once per frame, before syncing the output.
   *
   * After {@link StackTransform.dispose}, returns the empty output and does nothing.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the layers differ in length or a layer's
   *   column is missing from its store. The output is then unchanged, and the next update after
   *   the inputs are fixed catches up.
   */
  update(): DerivedColumnsStore;
  /**
   * Replaces the options. Omitted options take their defaults. The next
   * {@link StackTransform.update} recomputes the output if the options differ from the current
   * ones, reading the input stores it already holds.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for an unknown offset, a layer index that's not a
   *   layer, or an order that isn't every layer exactly once. The options are then unchanged.
   */
  setOptions(options?: StackOptions): void;
  /**
   * Layer `layer`'s lower bounds in the output: a view valid until the output's next change.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `layer` is not a layer index.
   */
  lower(layer: number): Float32Array;
  /**
   * Layer `layer`'s upper bounds in the output: a view valid until the output's next change.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `layer` is not a layer index.
   */
  upper(layer: number): Float32Array;
  /**
   * Stops observing the input stores, releases references to them, and empties the output. The
   * output store reports the emptying as a full replacement. Idempotent.
   */
  dispose(): void;
}

const SUBJECT = 'stack transform';

interface ResolvedStackOptions {
  readonly offset: StackOffset;
  /** 1 for each excluded layer, by layer index. */
  readonly excluded: Uint8Array;
  /** Layer indices, bottom first. */
  readonly order: Uint32Array;
}

/** An input store, observed once however many layers it holds. */
interface InputStore {
  readonly store: ReadonlyColumnsStore;
  readonly observer: ColumnsChangeObserver | undefined;
}

function sameArrays(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function sameOptions(a: ResolvedStackOptions, b: ResolvedStackOptions): boolean {
  return a.offset === b.offset && sameArrays(a.excluded, b.excluded) && sameArrays(a.order, b.order);
}

function sameDelta(a: ColumnsPendingChanges, b: ColumnsPendingChanges): boolean {
  return (
    a.addedAtHead === b.addedAtHead &&
    a.addedAtTail === b.addedAtTail &&
    a.removedFromHead === b.removedFromHead &&
    a.removedFromTail === b.removedFromTail
  );
}

function assertLayerIndex(layer: unknown, layerCount: number, what: string): asserts layer is number {
  if (typeof layer !== 'number' || !Number.isInteger(layer) || layer < 0 || layer >= layerCount) {
    throw invalidData(SUBJECT, `${what} must be a layer index from 0 to ${layerCount - 1}.`);
  }
}

function resolveOptions(options: StackOptions | undefined, layerCount: number): ResolvedStackOptions {
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    throw invalidData(SUBJECT, 'the options must be an object.');
  }
  const offset = options?.offset ?? 'zero-based';
  if (offset !== 'zero-based' && offset !== 'diverging') {
    throw invalidData(SUBJECT, 'the offset must be "zero-based" or "diverging".');
  }

  const excluded = new Uint8Array(layerCount);
  const excludedOption: unknown = options?.excluded;
  if (excludedOption !== undefined) {
    if (typeof excludedOption !== 'object' || excludedOption === null || !(Symbol.iterator in excludedOption)) {
      throw invalidData(SUBJECT, 'the excluded layers must be an array or a set of layer indices.');
    }
    for (const layer of excludedOption as Iterable<unknown>) {
      assertLayerIndex(layer, layerCount, 'an excluded layer');
      excluded[layer] = 1;
    }
  }

  const order = new Uint32Array(layerCount);
  const orderOption: unknown = options?.order;
  if (orderOption === undefined) {
    for (let layer = 0; layer < layerCount; layer++) order[layer] = layer;
  } else {
    if (!Array.isArray(orderOption) || orderOption.length !== layerCount) {
      throw invalidData(SUBJECT, `the order must list each of the ${layerCount} layers exactly once.`);
    }
    const seen = new Uint8Array(layerCount);
    for (let position = 0; position < layerCount; position++) {
      const layer: unknown = orderOption[position];
      assertLayerIndex(layer, layerCount, `the order's entry ${position}`);
      if (seen[layer] === 1) {
        throw invalidData(SUBJECT, `the order lists layer ${layer} twice; it must list each layer exactly once.`);
      }
      seen[layer] = 1;
      order[position] = layer;
    }
  }
  return { offset, excluded, order };
}

/** The output's columns for `pointCount` points: `x`, then lower and upper bounds per layer. */
function allocateBounds(layerCount: number, pointCount: number): { x: Float64Array; y: Float32Array[] } {
  const y: Float32Array[] = [];
  for (let column = 0; column < 2 * layerCount; column++) y.push(new Float32Array(pointCount));
  return { x: new Float64Array(pointCount), y };
}

/** Columns input for the output with no points. A columns store needs at least one y column. */
function emptyBounds(layerCount: number): ColumnsInput {
  const { x, y } = allocateBounds(layerCount, 0);
  return { x, y: y.length > 0 ? y : new Float32Array(0) };
}

class StackTransformImpl implements StackTransform {
  readonly kind = 'stack';
  readonly layerCount: number;
  #layers: readonly ResolvedColumn[];
  #inputs: readonly InputStore[];
  #options: ResolvedStackOptions;
  readonly #output: ColumnsStore;
  #inputRevision = 0;
  // False until the first update succeeds, and again after an options change.
  #upToDate = false;
  #disposed = false;

  constructor(layers: readonly StoreColumn[], options: StackOptions | undefined) {
    if (!Array.isArray(layers)) throw invalidData(SUBJECT, 'the layers must be an array of { store, column }.');
    this.#layers = layers.map((layer, index) => resolveStoreColumn(layer, SUBJECT, `layer ${index}`));
    this.layerCount = this.#layers.length;
    this.#options = resolveOptions(options, this.layerCount);

    const stores = [...new Set(this.#layers.map((layer) => layer.store))];
    this.#inputs = stores.map((store) => ({ store, observer: observeColumnsChanges(store) }));
    this.#output = createColumnsStore(emptyBounds(this.layerCount), { ordered: stores[0]?.ordered ?? false });

    try {
      this.update();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get output(): DerivedColumnsStore {
    return this.#output;
  }

  get inputRevision(): number {
    return this.#inputRevision;
  }

  update(): DerivedColumnsStore {
    if (this.#disposed) return this.#output;
    const inputRevision = this.#currentInputRevision();
    if (this.#upToDate && inputRevision === this.#inputRevision) return this.#output;

    // Everything is read and checked before the output changes, so a throw leaves it intact.
    const length = this.#checkedLength();
    const columns = this.#layers.map((layer, index) => readColumn(layer, SUBJECT, `layer ${index}`));
    const x = this.#inputs[0]?.store.x ?? new Float64Array(0);
    const delta = this.#upToDate ? this.#commonDelta(length) : undefined;

    if (delta === undefined) {
      this.#output.replace(this.#stack(columns, x, 0, length));
    } else {
      const { removedFromHead, removedFromTail, addedAtHead, addedAtTail } = delta;
      this.#output.trimHead(removedFromHead);
      this.#output.trimTail(removedFromTail);
      if (addedAtHead > 0) this.#output.prepend(this.#stack(columns, x, 0, addedAtHead));
      if (addedAtTail > 0) this.#output.append(this.#stack(columns, x, length - addedAtTail, length));
    }

    for (const input of this.#inputs) input.observer?.acknowledge();
    this.#inputRevision = inputRevision;
    this.#upToDate = true;
    return this.#output;
  }

  setOptions(options?: StackOptions): void {
    if (this.#disposed) return;
    const next = resolveOptions(options, this.layerCount);
    if (sameOptions(next, this.#options)) return;
    this.#options = next;
    this.#upToDate = false;
  }

  lower(layer: number): Float32Array {
    assertLayerIndex(layer, this.layerCount, 'the layer');
    return this.#output.y[2 * layer];
  }

  upper(layer: number): Float32Array {
    assertLayerIndex(layer, this.layerCount, 'the layer');
    return this.#output.y[2 * layer + 1];
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const input of this.#inputs) input.observer?.release();
    this.#inputs = [];
    this.#layers = [];
    this.#output.replace(emptyBounds(this.layerCount));
  }

  #currentInputRevision(): number {
    let revision = 0;
    for (const { store } of this.#inputs) revision = Math.max(revision, store.revision);
    return revision;
  }

  /** The layers' common length. Throws, before anything is allocated, unless they all agree. */
  #checkedLength(): number {
    const first = this.#layers[0];
    if (first === undefined) return 0;
    const { length } = first.store;
    for (let index = 1; index < this.#layers.length; index++) {
      const { store } = this.#layers[index];
      if (store.length !== length) {
        throw invalidData(
          SUBJECT,
          `layer ${index} (${describeStore('columns', store.id)}) has ${store.length} points, but layer 0 (${describeStore('columns', first.store.id)}) has ${length}. Stacked layers must share one x sequence.`,
        );
      }
    }
    return length;
  }

  /**
   * The change every input store went through since the last update, if they all went through
   * the same one and it accounts for the output's length. Otherwise `undefined`: recompute all.
   */
  #commonDelta(length: number): ColumnsPendingChanges | undefined {
    let common: ColumnsPendingChanges | undefined;
    for (const { observer } of this.#inputs) {
      // A store that can't be observed could have changed anywhere.
      if (observer === undefined) return undefined;
      const changes = observer.pendingChanges;
      if (changes.replaced) return undefined;
      if (common === undefined) common = changes;
      else if (!sameDelta(common, changes)) return undefined;
    }
    if (common === undefined) return undefined;
    const { removedFromHead, removedFromTail, addedAtHead, addedAtTail } = common;
    const expected = this.#output.length - removedFromHead - removedFromTail + addedAtHead + addedAtTail;
    return expected === length ? common : undefined;
  }

  /** Stacks the points from `from` (inclusive) to `to` (exclusive) into new output columns. */
  #stack(columns: readonly ArrayLike<number>[], x: Float64Array, from: number, to: number): ColumnsInput {
    if (this.layerCount === 0) return emptyBounds(0);
    const count = to - from;
    const bounds = allocateBounds(this.layerCount, count);
    bounds.x.set(x.subarray(from, to));

    const { excluded, order } = this.#options;
    const diverging = this.#options.offset === 'diverging';
    const y = bounds.y;
    for (let index = 0; index < count; index++) {
      const point = from + index;
      // Zero-based: `positive` is the running total. Diverging: the tops of the two stacks.
      let positive = 0;
      let negative = 0;
      for (let position = 0; position < order.length; position++) {
        const layer = order[position];
        const lower = y[2 * layer];
        const upper = y[2 * layer + 1];
        if (excluded[layer] === 1) {
          lower[index] = positive;
          upper[index] = positive;
          continue;
        }
        const value = columns[layer][point];
        if (!Number.isFinite(value)) {
          lower[index] = NaN;
          upper[index] = NaN;
        } else if (!diverging || value >= 0) {
          lower[index] = positive;
          positive += value;
          upper[index] = positive;
        } else {
          upper[index] = negative;
          negative += value;
          lower[index] = negative;
        }
      }
    }
    return bounds;
  }
}

/**
 * Creates a stack transform over `layers`, and computes its output. The building block of
 * stacked area and stacked bar charts, and of custom stacked chart types.
 *
 * Every layer must have the same number of points, aligned on one shared `x` sequence. Layers can
 * be columns of one store or of several stores (one per series, as the stacked area chart stacks
 * them). The output's `x` is a copy of the first layer's store's `x`.
 *
 * The transform owns its output. It reads the input stores and never changes them; it keeps
 * observing them until {@link StackTransform.dispose}.
 *
 * @example
 * ```ts
 * const store = createColumnsStore({ x, y: [a, b, c] }, { ordered: true });
 * const stack = createStackTransform(
 *   [{ store, column: 0 }, { store, column: 1 }, { store, column: 2 }],
 *   { offset: 'diverging' },
 * );
 * store.append({ x: moreX, y: [moreA, moreB, moreC] });
 * stack.update(); // stacks only the appended points
 * stack.upper(2); // the top layer's upper bounds
 * ```
 *
 * @param layers - The layers, bottom first unless {@link StackOptions.order} says otherwise. An
 *   empty list is valid and gives an empty output.
 * @param options - See {@link StackOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if a layer is not a column of a columns store, the
 *   layers differ in length, or an option is invalid.
 */
export function createStackTransform(layers: readonly StoreColumn[], options?: StackOptions): StackTransform {
  return new StackTransformImpl(layers, options);
}
