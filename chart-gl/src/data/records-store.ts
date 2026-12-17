import { ChangeTracker, type StorePendingChanges } from './pending-changes.js';
import { describeStore, invalidData } from './validation.js';

/** An item with one value, such as a pie slice. */
export interface ValueRecord {
  /** The item's label. Kept as a plain string; consumers render it as text. */
  readonly label: string;
  /** The item's value. */
  readonly value: number;
  /**
   * The item's own CSS colour, such as a pie slice's, which chart types that colour by item use in
   * place of the theme's palette. Kept as a plain string; consumers apply it through CSSOM or parse
   * it, never as markup.
   *
   * @defaultValue `undefined`: the chart type's own colour, such as the palette's for the item's
   *   position.
   */
  readonly color?: string;
}

/** An item with several values. */
export interface ValuesRecord {
  /** The item's label. Kept as a plain string; consumers render it as text. */
  readonly label: string;
  /** The item's values. */
  readonly values: readonly number[];
}

/** An item of a records store. */
export type RecordItem = ValueRecord | ValuesRecord;

/** Options for {@link createRecordsStore}. */
export interface RecordsStoreOptions {
  /**
   * Identifies the store in error messages, typically the id of the series that holds it.
   *
   * @defaultValue `undefined`: messages say "records store" only.
   */
  readonly id?: string;
}

/**
 * Read access to a records store.
 *
 * @typeParam T - The item shape: {@link ValueRecord} or {@link ValuesRecord}.
 */
export interface ReadonlyRecordsStore<T extends RecordItem = RecordItem> {
  /** Always `'records'`. */
  readonly kind: 'records';
  /** The id given in {@link RecordsStoreOptions.id}. */
  readonly id: string | undefined;
  /** Increases every time the items are replaced. Revisions are never reused, even across stores. */
  readonly revision: number;
  /** The number of items. */
  readonly length: number;
  /** The items, in the order given. They are frozen copies of the input items. */
  readonly items: readonly T[];
  /**
   * Whether consumers must re-sync the items. A new store reports `replaced: true`, because
   * nothing has been synced yet.
   */
  readonly pendingChanges: StorePendingChanges;
}

/**
 * A records store: a small array of `{ label, value }` or `{ label, values }` items, for
 * low-cardinality charts such as pie and radar. It's the only store kind that holds one
 * JavaScript object per item. It changes only wholesale, through {@link RecordsStore.replace}.
 *
 * @typeParam T - The item shape: {@link ValueRecord} or {@link ValuesRecord}.
 */
export interface RecordsStore<T extends RecordItem = RecordItem> extends ReadonlyRecordsStore<T> {
  /**
   * Replaces the items wholesale. The store reports `replaced: true` until the next sync.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for the same reasons as
   *   {@link createRecordsStore}. The store is then unchanged.
   */
  replace(items: readonly T[]): void;
  /** Records that consumers have synced the items: `replaced` reads `false` until the next replacement. */
  acknowledgeSync(): void;
}

function readValues(values: unknown, index: number, subject: string): readonly number[] {
  if (!Array.isArray(values)) throw invalidData(subject, `the item at index ${index} has "values" that is not an array.`);
  const copy: number[] = [];
  for (let position = 0; position < values.length; position++) {
    const value: unknown = values[position];
    if (typeof value !== 'number') {
      throw invalidData(subject, `the item at index ${index} has a non-number at "values[${position}]".`);
    }
    copy.push(value);
  }
  return Object.freeze(copy);
}

/**
 * Validates items and returns frozen copies holding only `label` and `value` (and `color`, when an
 * item has one) or `label` and `values`.
 */
function readItems(items: unknown, subject: string): readonly RecordItem[] {
  if (!Array.isArray(items)) throw invalidData(subject, 'expected an array of { label, value } or { label, values } items.');
  const copies: RecordItem[] = [];
  let shape: 'value' | 'values' | undefined;
  for (let index = 0; index < items.length; index++) {
    const item: unknown = items[index];
    if (typeof item !== 'object' || item === null) throw invalidData(subject, `the item at index ${index} is not an object.`);
    const { label, value, values, color } = item as { label?: unknown; value?: unknown; values?: unknown; color?: unknown };
    if (typeof label !== 'string') throw invalidData(subject, `the item at index ${index} has no string "label".`);
    const itemShape = values !== undefined ? 'values' : 'value';
    if (itemShape === 'value' && typeof value !== 'number') {
      throw invalidData(subject, `the item at index ${index} needs a number "value" or an array "values".`);
    }
    if (itemShape === 'value' && color !== undefined && typeof color !== 'string') {
      throw invalidData(subject, `the item at index ${index} has a "color" that is not a string.`);
    }
    shape ??= itemShape;
    if (itemShape !== shape) {
      throw invalidData(subject, `items mix "value" and "values"; the item at index ${index} differs from the first.`);
    }
    let copy: RecordItem;
    if (itemShape === 'values') copy = { label, values: readValues(values, index, subject) };
    else if (color === undefined) copy = { label, value: value as number };
    else copy = { label, value: value as number, color: color as string };
    copies.push(Object.freeze(copy));
  }
  return Object.freeze(copies);
}

class RecordsStoreImpl<T extends RecordItem> implements RecordsStore<T> {
  readonly kind = 'records';
  readonly id: string | undefined;
  readonly #subject: string;
  readonly #tracker = new ChangeTracker();
  #items: readonly T[];

  constructor(items: readonly T[], options: RecordsStoreOptions) {
    this.id = options.id;
    this.#subject = describeStore('records', this.id);
    this.#items = readItems(items, this.#subject) as readonly T[];
  }

  get revision(): number {
    return this.#tracker.revision;
  }

  get length(): number {
    return this.#items.length;
  }

  get items(): readonly T[] {
    return this.#items;
  }

  get pendingChanges(): StorePendingChanges {
    return { replaced: this.#tracker.replaced };
  }

  replace(items: readonly T[]): void {
    this.#items = readItems(items, this.#subject) as readonly T[];
    this.#tracker.replacedAll();
  }

  acknowledgeSync(): void {
    this.#tracker.acknowledge(0);
  }
}

/**
 * Creates a records store from `{ label, value }` items, as a pie chart takes. An item may also
 * have a `color`, its own CSS colour.
 *
 * The items are copied, so later changes to the input don't reach the store. Each copy holds only
 * `label`, `value` and, when the item has one, `color`.
 *
 * @example
 * ```ts
 * const shares = createRecordsStore([
 *   { label: 'A', value: 50 },
 *   { label: 'B', value: 30 },
 * ]);
 * ```
 *
 * @param items - The items, in display order.
 * @param options - See {@link RecordsStoreOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if `items` is not an array, or an item has no string
 *   `label` or no number `value`, or a `color` that isn't a string.
 */
export function createRecordsStore(
  items: readonly ValueRecord[],
  options?: RecordsStoreOptions,
): RecordsStore<ValueRecord>;
/**
 * Creates a records store from `{ label, values }` items, each with several values.
 *
 * The items are copied, so later changes to the input don't reach the store. Each copy holds only
 * `label` and `values`.
 *
 * @param items - The items, in display order.
 * @param options - See {@link RecordsStoreOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if `items` is not an array, or an item has no string
 *   `label`, or `values` is not an array of numbers. Also if some items have `value` and others
 *   `values`.
 */
export function createRecordsStore(
  items: readonly ValuesRecord[],
  options?: RecordsStoreOptions,
): RecordsStore<ValuesRecord>;
export function createRecordsStore(
  items: readonly RecordItem[],
  options: RecordsStoreOptions = {},
): RecordsStore<RecordItem> {
  return new RecordsStoreImpl(items, options);
}
