import {
  adoptOrCopy,
  allocateLike,
  assertNumericArray,
  type ColumnArray,
  type NumericArray,
} from './numeric-array.js';
import { ChangeTracker, type ColumnsPendingChanges, type PendingDeltas, type StoreEnd } from './pending-changes.js';
import { assertCount, assertNonDecreasingInDevelopment, describeStore, invalidData } from './validation.js';
import { chooseXOrigin } from './x-origin.js';

/**
 * The columns of a columns store, or of a batch appended or prepended to one. Every column has
 * the same length, one value per point.
 *
 * A typed array of a column's declared element type is adopted by reference, not copied: when
 * the store is created or replaced, its column is that very array. Any other numeric input, such
 * as a `number[]` or a typed array of another element type, is copied once into the declared
 * type.
 *
 * **Don't mutate an adopted array in place afterwards.** The store, and the GPU copies made from
 * it, assume the data changes only through the store's methods. In-place edits are unsupported
 * and their effect is undefined.
 *
 * Batches passed to {@link ColumnsStore.append} or {@link ColumnsStore.prepend} are always
 * copied into the store, so the caller keeps ownership of them.
 */
export interface ColumnsInput {
  /** The x value of each point. Declared element type: Float64 (`Float64Array`). */
  readonly x: NumericArray;
  /**
   * One y column, or several that share `x`, as custom chart types can read them. Declared
   * element type: Float32 (`Float32Array`).
   *
   * A plain array whose first element is not a number is read as a list of columns, so
   * `y: [a, b]` gives two columns and `y: [1, 2]` gives one.
   */
  readonly y: NumericArray | readonly NumericArray[];
  /** Optional baseline each point's fill starts from, as in area charts. Declared element type: Float32. */
  readonly y0?: NumericArray;
  /**
   * Optional category index of each point, such as a cluster number that picks a palette
   * colour. Declared element type: Uint32 (`Uint32Array`). Copying other input into it truncates
   * fractions and wraps negative numbers, as `Uint32Array` does.
   */
  readonly category?: NumericArray;
  /** Optional per-point size value, which a chart maps to marker size. Declared element type: Float32. */
  readonly size?: NumericArray;
  /** Optional per-point colour value, which a chart maps through a colormap. Declared element type: Float32. */
  readonly color?: NumericArray;
}

/** Options for {@link createColumnsStore}. */
export interface ColumnsStoreOptions {
  /**
   * Marks the store as ordered: its `x` must be non-decreasing, and equal neighbours are allowed.
   * The chart type decides whether its data must be ordered: line, area and bar data are, scatter
   * data is not.
   *
   * Every build checks that each appended batch starts at or after the store's last `x`, and
   * that each prepended batch ends at or before its first `x`. Development builds also check every
   * point of the store and of each batch, where `NaN` fails. Production builds skip that check.
   *
   * @defaultValue `false`
   */
  readonly ordered?: boolean;
  /**
   * Identifies the store in error messages, typically the id of the series that holds it.
   * Messages never contain data values.
   *
   * @defaultValue `undefined`: messages say "columns store" only.
   */
  readonly id?: string;
}

/**
 * Read access to a columns store: what renderers and custom chart types need to draw it.
 *
 * Column arrays are views of the store's current points, from index 0 to `length - 1`. A view is
 * valid until the store's next mutation, so read it again after appending, prepending, trimming
 * or replacing. Don't write to it.
 */
export interface ReadonlyColumnsStore {
  /** Always `'columns'`. */
  readonly kind: 'columns';
  /** The id given in {@link ColumnsStoreOptions.id}. */
  readonly id: string | undefined;
  /** Whether `x` must be non-decreasing. See {@link ColumnsStoreOptions.ordered}. */
  readonly ordered: boolean;
  /** The number of points. */
  readonly length: number;
  /**
   * Increases on every data mutation: append, prepend, trim and replacement. Caches and transforms
   * compare it to tell whether their input changed. Revisions are never reused, even across
   * stores.
   */
  readonly revision: number;
  /**
   * The x column. Until the store first grows, this is the array it adopted, or a view of it
   * once trimmed.
   */
  readonly x: Float64Array;
  /** The y columns, at least one, all sharing `x`. */
  readonly y: readonly Float32Array[];
  /** The baseline column, when the store has one. */
  readonly y0: Float32Array | undefined;
  /** The category index column, when the store has one. */
  readonly category: Uint32Array | undefined;
  /** The size column, when the store has one. */
  readonly size: Float32Array | undefined;
  /** The colour value column, when the store has one. */
  readonly color: Float32Array | undefined;
  /**
   * The value subtracted from `x` before Float32 GPU upload, so large x values, such as epoch
   * milliseconds, keep their precision. See {@link ReadonlyColumnsStore.relativeX}.
   *
   * It's the integer nearest the midpoint of the first and last finite `x` when the store is
   * created or replaced. A store that has no finite `x` then (an empty one, for example) takes it
   * from the first batch that brings one, and reports that as a full replacement so consumers
   * never mix origins. After that the origin stays fixed across appends, prepends and trims until
   * the next replacement.
   *
   * Integer-spaced x values within 2²⁴ of the origin have distinct, exactly represented Float32
   * relative values: for epoch milliseconds at 1 ms spacing, about 4.6 hours either side.
   *
   * 0 until the store has a finite `x`.
   */
  readonly origin: number;
  /**
   * What changed since the last {@link ColumnsStore.acknowledgeSync}. A new store reports
   * `replaced: true`, because nothing has been synced yet.
   */
  readonly pendingChanges: ColumnsPendingChanges;
  /**
   * Returns `x - origin` for the points from `start` (inclusive) to `end` (exclusive), as Float32
   * values ready for GPU upload.
   *
   * @param start - The first point. Defaults to 0.
   * @param end - One past the last point. Defaults to `length`.
   * @param target - Where to write the values, from index 0. Defaults to a new array of
   *   `end - start` values.
   * @returns `target`, or the new array.
   * @throws {@link ChartGLError} `INVALID_DATA` if the range is outside the store or `target` is
   *   too short.
   */
  relativeX(start?: number, end?: number, target?: Float32Array): Float32Array;
}

/**
 * A columns store: typed-array columns of equal length, with an `x` column, one or more `y`
 * columns and optional extras. It grows cheaply at both ends and tracks what changed since the
 * last sync, so a frame uploads only new or removed ranges.
 *
 * Points can be added and removed at the head and the tail only. To change points in the middle,
 * replace the store's contents.
 */
export interface ColumnsStore extends ReadonlyColumnsStore {
  /**
   * Adds a batch of points after the last point. The batch is copied into the store.
   *
   * The first growth of a store copies its adopted arrays into buffers it owns, with spare
   * capacity, and from then on it no longer references the caller's arrays. Capacity doubles as
   * needed, so appending n points over many calls copies O(n) values in total.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the batch doesn't have exactly the store's
   *   columns, its columns differ in length, or, for an ordered store, its first `x` is below the
   *   store's last `x` (or, in development builds, its `x` isn't non-decreasing). The store is
   *   then unchanged.
   */
  append(batch: ColumnsInput): void;
  /**
   * Adds a batch of points before the first point. The batch is copied into the store. Growth
   * works as for {@link ColumnsStore.append}.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` as for {@link ColumnsStore.append}, except that an
   *   ordered store requires the batch's last `x` to be at or before the store's first `x`.
   */
  prepend(batch: ColumnsInput): void;
  /**
   * Adds a batch at `index`, which must be 0 (the head, as {@link ColumnsStore.prepend}) or
   * `length` (the tail, as {@link ColumnsStore.append}).
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for any other index: inserting in the middle of
   *   a store is not supported. Replace the store instead. Also as for
   *   {@link ColumnsStore.append}. The store is then unchanged.
   */
  insert(index: number, batch: ColumnsInput): void;
  /**
   * Removes `count` points from the head. Removing more points than the store holds empties it.
   * Trimming never copies data and never frees capacity.
   *
   * @param count - A non-negative integer, or `Infinity` to empty the store.
   * @throws {@link ChartGLError} `INVALID_DATA` if `count` is negative or not an integer.
   */
  trimHead(count: number): void;
  /**
   * Removes `count` points from the tail. Removing more points than the store holds empties it.
   * Trimming never copies data and never frees capacity.
   *
   * @param count - A non-negative integer, or `Infinity` to empty the store.
   * @throws {@link ChartGLError} `INVALID_DATA` if `count` is negative or not an integer.
   */
  trimTail(count: number): void;
  /**
   * Removes the points from `start` (inclusive) to `end` (exclusive). The range must touch the
   * head or the tail, so this is {@link ColumnsStore.trimHead} or {@link ColumnsStore.trimTail}
   * by index. An `end` past the last point is clamped.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the range is in the middle of the store, so
   *   that points would remain on both sides of it: deleting from the middle is not supported.
   *   Replace the store instead. Also if `start` or `end` is not an integer, or `start` is
   *   negative or above `end`. The store is then unchanged.
   */
  remove(start: number, end: number): void;
  /**
   * Replaces the store's contents wholesale, adopting the new arrays as
   * {@link createColumnsStore} does. The new contents may have different extra columns or a
   * different number of `y` columns. The origin is chosen again. Pending deltas are discarded and
   * the store reports `replaced: true` until the next sync.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for the same reasons as
   *   {@link createColumnsStore}. The store is then unchanged.
   */
  replace(input: ColumnsInput): void;
  /**
   * Records that consumers have synced the store's current contents: all pending counts read 0
   * and `replaced` reads `false` until the next mutation. The chart's frame calls this.
   */
  acknowledgeSync(): void;
}

/**
 * One consumer's view of a columns store's changes, separate from the frame's sync. Transforms
 * use it to learn what changed since they last ran, whenever the frame acknowledges the store.
 *
 * Internal to the package: see {@link observeColumnsChanges}.
 */
export interface ColumnsChangeObserver {
  /**
   * What changed since this observer's last {@link ColumnsChangeObserver.acknowledge}, with the
   * same meaning as {@link ReadonlyColumnsStore.pendingChanges}. A new observer reports
   * `replaced: true`, because it has seen nothing yet.
   */
  readonly pendingChanges: ColumnsPendingChanges;
  /** Records that the observer has processed the store's current points. */
  acknowledge(): void;
  /** Stops observing. The store keeps no reference to the observer afterwards. Idempotent. */
  release(): void;
}

const EXTRA_COLUMNS = ['y0', 'category', 'size', 'color'] as const;
type ExtraColumn = (typeof EXTRA_COLUMNS)[number];

// Smallest capacity a store allocates when it first grows.
const MIN_CAPACITY = 16;

// What a released observer reports: a consumer that kept using it re-syncs rather than trusting deltas.
const RELEASED_CHANGES: ColumnsPendingChanges = Object.freeze({
  replaced: true,
  addedAtHead: 0,
  addedAtTail: 0,
  removedFromHead: 0,
  removedFromTail: 0,
});

/** Validated input columns, before adoption or copying. */
interface ColumnSources extends Readonly<Record<ExtraColumn, NumericArray | undefined>> {
  readonly x: NumericArray;
  readonly y: readonly NumericArray[];
  readonly length: number;
}

/** A store's columns, as typed arrays of their declared element types. */
interface ColumnBuffers {
  readonly x: Float64Array;
  readonly y: readonly Float32Array[];
  readonly y0: Float32Array | undefined;
  readonly category: Uint32Array | undefined;
  readonly size: Float32Array | undefined;
  readonly color: Float32Array | undefined;
}

function readYColumns(y: unknown, subject: string): readonly NumericArray[] {
  if (Array.isArray(y) && y.length > 0 && typeof y[0] !== 'number') {
    for (let index = 0; index < y.length; index++) assertNumericArray(y[index], subject, `y[${index}]`);
    return y as readonly NumericArray[];
  }
  if (y === undefined) throw invalidData(subject, 'the required column "y" is missing.');
  assertNumericArray(y, subject, 'y');
  return [y];
}

/** Checks the structure of columns input (every build) without copying any of it. */
function readSources(input: unknown, subject: string): ColumnSources {
  if (typeof input !== 'object' || input === null) {
    throw invalidData(subject, 'expected an object of columns, such as { x, y }.');
  }
  const columns = input as Partial<Record<keyof ColumnsInput, unknown>>;
  if (columns.x === undefined) throw invalidData(subject, 'the required column "x" is missing.');
  assertNumericArray(columns.x, subject, 'x');
  const x = columns.x;
  const y = readYColumns(columns.y, subject);
  const extras = {} as Record<ExtraColumn, NumericArray | undefined>;
  for (const name of EXTRA_COLUMNS) {
    const column = columns[name];
    if (column !== undefined) assertNumericArray(column, subject, name);
    extras[name] = column;
  }

  const { length } = x;
  const assertLength = (column: NumericArray | undefined, name: string) => {
    if (column !== undefined && column.length !== length) {
      throw invalidData(subject, `column "${name}" has ${column.length} points, but "x" has ${length}.`);
    }
  };
  y.forEach((column, index) => assertLength(column, y.length === 1 ? 'y' : `y[${index}]`));
  for (const name of EXTRA_COLUMNS) assertLength(extras[name], name);

  return { x, y, ...extras, length };
}

/** A batch must have exactly the store's columns, so that every column stays the same length. */
function assertSameColumns(buffers: ColumnBuffers, batch: ColumnSources, subject: string): void {
  if (batch.y.length !== buffers.y.length) {
    throw invalidData(subject, `it has ${batch.y.length} "y" columns, but the store has ${buffers.y.length}.`);
  }
  for (const name of EXTRA_COLUMNS) {
    if (buffers[name] !== undefined && batch[name] === undefined) {
      throw invalidData(subject, `the column "${name}" is missing; the store has it.`);
    }
    if (buffers[name] === undefined && batch[name] !== undefined) {
      throw invalidData(subject, `it has a column "${name}" that the store doesn't have.`);
    }
  }
}

function adoptColumns(sources: ColumnSources): ColumnBuffers {
  const float32 = (column: NumericArray | undefined) => column && adoptOrCopy(column, Float32Array);
  return {
    x: adoptOrCopy(sources.x, Float64Array),
    y: Object.freeze(sources.y.map((column) => adoptOrCopy(column, Float32Array))),
    y0: float32(sources.y0),
    category: sources.category && adoptOrCopy(sources.category, Uint32Array),
    size: float32(sources.size),
    color: float32(sources.color),
  };
}

function mapBuffers(buffers: ColumnBuffers, map: <T extends ColumnArray>(column: T) => T): ColumnBuffers {
  return {
    x: map(buffers.x),
    y: Object.freeze(buffers.y.map((column) => map(column))),
    y0: buffers.y0 && map(buffers.y0),
    category: buffers.category && map(buffers.category),
    size: buffers.size && map(buffers.size),
    color: buffers.color && map(buffers.color),
  };
}

function forEachBuffer(buffers: ColumnBuffers, visit: (column: ColumnArray) => void): void {
  visit(buffers.x);
  buffers.y.forEach(visit);
  for (const name of EXTRA_COLUMNS) {
    const column = buffers[name];
    if (column !== undefined) visit(column);
  }
}

/** Copies a batch into the store's buffers at `offset`, converting to each column's type. */
function writeColumns(buffers: ColumnBuffers, batch: ColumnSources, offset: number): void {
  buffers.x.set(batch.x, offset);
  buffers.y.forEach((column, index) => column.set(batch.y[index], offset));
  for (const name of EXTRA_COLUMNS) {
    const source = batch[name];
    if (source !== undefined) buffers[name]?.set(source, offset);
  }
}

class ColumnsStoreImpl implements ColumnsStore {
  /** See {@link observeColumnsChanges}. */
  static observe(store: ReadonlyColumnsStore): ColumnsChangeObserver | undefined {
    if (!(#tracker in store)) return undefined;
    const tracker = store.#tracker;
    let deltas: PendingDeltas | undefined = tracker.observe();
    return {
      get pendingChanges() {
        if (deltas === undefined) return RELEASED_CHANGES;
        return deltas.snapshot();
      },
      acknowledge: () => deltas?.acknowledge(store.#length),
      release: () => {
        if (deltas !== undefined) tracker.unobserve(deltas);
        deltas = undefined;
      },
    };
  }

  readonly kind = 'columns';
  readonly id: string | undefined;
  readonly ordered: boolean;
  readonly #subject: string;
  readonly #tracker = new ChangeTracker();
  #buffers: ColumnBuffers;
  // The store's points are buffers[#start .. #start + #length). All buffers share one capacity.
  #start = 0;
  #length: number;
  // False while the buffers may be the caller's arrays, which the store never writes to. The
  // first growth copies them into buffers the store allocates, and sets this.
  #owned = false;
  #origin = 0;
  #hasOrigin = false;
  #views: ColumnBuffers | undefined;

  constructor(input: ColumnsInput, options: ColumnsStoreOptions) {
    this.id = options.id;
    this.ordered = options.ordered === true;
    this.#subject = describeStore('columns', this.id);
    const sources = readSources(input, this.#subject);
    if (this.ordered) assertNonDecreasingInDevelopment(sources.x, this.#subject, 'x');
    this.#buffers = adoptColumns(sources);
    this.#length = sources.length;
    this.#takeOriginFrom(this.#buffers.x);
  }

  get length(): number {
    return this.#length;
  }

  get revision(): number {
    return this.#tracker.revision;
  }

  get origin(): number {
    return this.#origin;
  }

  get pendingChanges(): ColumnsPendingChanges {
    return this.#tracker.columnsSnapshot();
  }

  get x(): Float64Array {
    return this.#currentViews().x;
  }

  get y(): readonly Float32Array[] {
    return this.#currentViews().y;
  }

  get y0(): Float32Array | undefined {
    return this.#currentViews().y0;
  }

  get category(): Uint32Array | undefined {
    return this.#currentViews().category;
  }

  get size(): Float32Array | undefined {
    return this.#currentViews().size;
  }

  get color(): Float32Array | undefined {
    return this.#currentViews().color;
  }

  relativeX(start = 0, end = this.#length, target?: Float32Array): Float32Array {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > this.#length) {
      throw invalidData(this.#subject, `the range ${start} to ${end} is outside the store's ${this.#length} points.`);
    }
    const count = end - start;
    const output = target ?? new Float32Array(count);
    if (output.length < count) {
      throw invalidData(this.#subject, `the target holds ${output.length} values, fewer than the ${count} requested.`);
    }
    const x = this.#buffers.x;
    const offset = this.#start + start;
    const origin = this.#origin;
    for (let index = 0; index < count; index++) output[index] = x[offset + index] - origin;
    return output;
  }

  append(batch: ColumnsInput): void {
    this.#add('tail', batch, 'appended batch');
  }

  prepend(batch: ColumnsInput): void {
    this.#add('head', batch, 'prepended batch');
  }

  insert(index: number, batch: ColumnsInput): void {
    const length = this.#length;
    if (!Number.isInteger(index) || index < 0 || index > length) {
      throw invalidData(this.#subject, `the insertion index ${index} is outside the store's ${length} points.`);
    }
    if (index === length) this.#add('tail', batch, 'inserted batch');
    else if (index === 0) this.#add('head', batch, 'inserted batch');
    else {
      throw invalidData(
        this.#subject,
        `points can't be inserted in the middle of a store (index ${index} of ${length}), only at the head (0) or the tail (${length}). Replace the store's contents instead.`,
      );
    }
  }

  trimHead(count: number): void {
    assertCount(count, this.#subject, 'the trim count');
    this.#removeAt('head', Math.min(count, this.#length));
  }

  trimTail(count: number): void {
    assertCount(count, this.#subject, 'the trim count');
    this.#removeAt('tail', Math.min(count, this.#length));
  }

  remove(start: number, end: number): void {
    if (!Number.isInteger(start) || start < 0 || !(end >= start) || (end !== Infinity && !Number.isInteger(end))) {
      throw invalidData(this.#subject, 'the removal range must be integers with 0 ≤ start ≤ end.');
    }
    const length = this.#length;
    const from = Math.min(start, length);
    const to = Math.min(end, length);
    if (from === to) return;
    if (from === 0) this.#removeAt('head', to);
    else if (to === length) this.#removeAt('tail', to - from);
    else {
      throw invalidData(
        this.#subject,
        `points can't be deleted from the middle of a store (indices ${from} to ${to} of ${length}), only from the head or the tail. Replace the store's contents instead.`,
      );
    }
  }

  replace(input: ColumnsInput): void {
    const sources = readSources(input, this.#subject);
    if (this.ordered) assertNonDecreasingInDevelopment(sources.x, this.#subject, 'x');
    this.#buffers = adoptColumns(sources);
    this.#start = 0;
    this.#length = sources.length;
    this.#owned = false;
    this.#views = undefined;
    this.#origin = 0;
    this.#hasOrigin = false;
    this.#takeOriginFrom(this.#buffers.x);
    this.#tracker.replacedAll();
  }

  acknowledgeSync(): void {
    this.#tracker.acknowledge(this.#length);
  }

  #add(end: StoreEnd, batch: unknown, batchName: string): void {
    const subject = `${this.#subject}, ${batchName}`;
    const sources = readSources(batch, subject);
    assertSameColumns(this.#buffers, sources, subject);
    if (this.ordered) {
      this.#assertBoundaryOrder(end, sources.x, subject);
      assertNonDecreasingInDevelopment(sources.x, subject, 'x');
    }
    const count = sources.length;
    if (count === 0) return;

    if (end === 'tail') {
      this.#reserveTail(count);
      writeColumns(this.#buffers, sources, this.#start + this.#length);
    } else {
      this.#reserveHead(count);
      this.#start -= count;
      writeColumns(this.#buffers, sources, this.#start);
    }
    this.#length += count;
    this.#views = undefined;

    if (!this.#hasOrigin && this.#takeOriginFrom(sources.x)) {
      // Anything synced so far had no origin (the store was empty or its x all NaN), so
      // consumers re-sync the whole store rather than mix origins.
      this.#tracker.replacedAll();
    } else {
      this.#tracker.added(end, count);
    }
  }

  /** The O(1) ordered-store check that runs in every build. NaN at the boundary fails it. */
  #assertBoundaryOrder(end: StoreEnd, x: NumericArray, subject: string): void {
    if (this.#length === 0 || x.length === 0) return;
    const storeX = this.#buffers.x;
    if (end === 'tail' && !(x[0] >= storeX[this.#start + this.#length - 1])) {
      throw invalidData(
        subject,
        `its first "x" is below the store's last "x" (or is NaN); an ordered store's "x" must be non-decreasing.`,
      );
    }
    if (end === 'head' && !(x[x.length - 1] <= storeX[this.#start])) {
      throw invalidData(
        subject,
        `its last "x" is above the store's first "x" (or is NaN); an ordered store's "x" must be non-decreasing.`,
      );
    }
  }

  #removeAt(end: StoreEnd, count: number): void {
    if (count === 0) return;
    if (end === 'head') this.#start += count;
    this.#length -= count;
    this.#views = undefined;
    this.#tracker.removed(end, count);
  }

  // Growth. A store writes only to buffers it owns. When the needed end lacks room, it either
  // shifts its points within its buffers, when at least half their number of slots would stay
  // free afterwards (so each shift is paid for by the adds and trims since the last one), or moves
  // them to new buffers of capacity 2 × length + count. Either way the points land against the
  // far end, leaving all free space on the growing side. Both keep the total copying over n added
  // points at O(n), and a sliding window (append, then trim the head) stops reallocating.

  #reserveTail(count: number): void {
    if (this.#owned && this.#start + this.#length + count <= this.#capacity) return;
    if (this.#canShift(count)) this.#shiftTo(0);
    else this.#reallocate(Math.max(MIN_CAPACITY, 2 * this.#length + count), 'tail');
  }

  #reserveHead(count: number): void {
    if (this.#owned && this.#start >= count) return;
    if (this.#canShift(count)) this.#shiftTo(this.#capacity - this.#length);
    else this.#reallocate(Math.max(MIN_CAPACITY, 2 * this.#length + count), 'head');
  }

  get #capacity(): number {
    return this.#buffers.x.length;
  }

  #canShift(count: number): boolean {
    return this.#owned && this.#capacity - this.#length - count >= this.#length / 2;
  }

  #shiftTo(start: number): void {
    const from = this.#start;
    const to = from + this.#length;
    forEachBuffer(this.#buffers, (column) => column.copyWithin(start, from, to));
    this.#start = start;
  }

  #reallocate(capacity: number, growing: StoreEnd): void {
    const from = this.#start;
    const to = from + this.#length;
    const start = growing === 'tail' ? 0 : capacity - this.#length;
    this.#buffers = mapBuffers(this.#buffers, (column) => {
      const next = allocateLike(column, capacity);
      next.set(column.subarray(from, to), start);
      return next;
    });
    this.#start = start;
    this.#owned = true;
  }

  #currentViews(): ColumnBuffers {
    if (this.#views === undefined) {
      const start = this.#start;
      const end = start + this.#length;
      // An untouched adopted array is returned as itself, not as a view of itself.
      const whole = start === 0 && end === this.#capacity;
      this.#views = whole
        ? this.#buffers
        : mapBuffers(this.#buffers, (column) => column.subarray(start, end) as typeof column);
    }
    return this.#views;
  }

  /** Takes the origin from `x` if it has a finite value. Returns whether it did. */
  #takeOriginFrom(x: ArrayLike<number>): boolean {
    const origin = chooseXOrigin(x);
    if (origin === undefined) return false;
    this.#origin = origin;
    this.#hasOrigin = true;
    return true;
  }
}

/**
 * Creates a columns store: the primary data format, holding millions of points in typed arrays.
 *
 * Typed arrays of each column's declared element type are adopted by reference, so creating a
 * store from 10M points makes no copy. **Don't mutate them in place afterwards**: change the data
 * only through the store's methods. See {@link ColumnsInput}.
 *
 * Structural checks run in every build: required columns present and every column the same
 * length. For an ordered store, development builds also check that `x` is non-decreasing.
 *
 * @example
 * ```ts
 * const store = createColumnsStore({ x: timestamps, y: loss }, { ordered: true, id: 'loss' });
 * store.append({ x: newTimestamps, y: newLoss });
 * store.trimHead(1_000);
 * ```
 *
 * @param input - The columns. See {@link ColumnsInput}.
 * @param options - See {@link ColumnsStoreOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if a required column is missing, a column is not
 *   numeric, columns differ in length, or, for an ordered store in a development build, `x` isn't
 *   non-decreasing.
 */
export function createColumnsStore(input: ColumnsInput, options: ColumnsStoreOptions = {}): ColumnsStore {
  return new ColumnsStoreImpl(input, options);
}

/**
 * Starts observing a store's changes for a consumer that runs apart from the frame's sync, such
 * as a transform. The store's own pending changes serve the frame alone (FEAT-002): whoever
 * acknowledges them first hides them from everyone else. An observer has its own deltas and its
 * own acknowledgement instead. Call {@link ColumnsChangeObserver.release} when done.
 *
 * Internal to the package, not exported from its root.
 *
 * @returns `undefined` for a store not made by {@link createColumnsStore}, such as a custom
 *   implementation of {@link ReadonlyColumnsStore}: its changes can't be observed, so the
 *   consumer recomputes whenever its revision changes.
 */
export function observeColumnsChanges(store: ReadonlyColumnsStore): ColumnsChangeObserver | undefined {
  return ColumnsStoreImpl.observe(store);
}
