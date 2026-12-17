import type { ReadonlyColumnsStore } from '../data/columns-store.js';
import { describeStore, invalidData } from '../data/validation.js';

/**
 * Names one column of a columns store: a number is the index of a `y` column, and a string names
 * the `x` column or one of the optional extra columns.
 */
export type ColumnKey = number | 'x' | 'y0' | 'category' | 'size' | 'color';

/**
 * One column of a columns store, as a transform reads it: a stack layer, or the values a bin
 * transform counts. The transform reads the column again on every update, so it follows the
 * store through appends, trims and replacements.
 */
export interface StoreColumn {
  /** The store that holds the column. The transform reads it and never changes it. */
  readonly store: ReadonlyColumnsStore;
  /**
   * Which column of the store: a `y` column's index, or `'x'`, `'y0'`, `'category'`, `'size'`
   * or `'color'`.
   *
   * @defaultValue `0`, the first `y` column.
   */
  readonly column?: ColumnKey;
}

/** A validated {@link StoreColumn}, with its default applied. */
export interface ResolvedColumn {
  readonly store: ReadonlyColumnsStore;
  readonly column: ColumnKey;
}

const NAMED_COLUMNS: ReadonlySet<unknown> = new Set(['x', 'y0', 'category', 'size', 'color']);

/** `y[2]` or `size`, for error messages. */
export function describeColumn(column: ColumnKey): string {
  return typeof column === 'number' ? `y[${column}]` : column;
}

/** `column y[0] of columns store "loss"`, for error messages. Never includes data values. */
export function describeStoreColumn({ store, column }: ResolvedColumn): string {
  return `column ${describeColumn(column)} of ${describeStore('columns', store.id)}`;
}

/**
 * Checks the shape of a {@link StoreColumn} (every build) and applies its default. Whether the
 * store has the column is checked on each read instead, because replacing a store's contents can
 * add or drop columns.
 *
 * @param what - Names the input in error messages, such as `layer 2`.
 */
export function resolveStoreColumn(source: unknown, subject: string, what: string): ResolvedColumn {
  if (typeof source !== 'object' || source === null) {
    throw invalidData(subject, `${what} must be an object { store, column }.`);
  }
  const { store, column = 0 } = source as Partial<Record<keyof StoreColumn, unknown>>;
  if (typeof store !== 'object' || store === null || (store as { kind?: unknown }).kind !== 'columns') {
    throw invalidData(subject, `${what} must name a columns store.`);
  }
  const validIndex = typeof column === 'number' && Number.isInteger(column) && column >= 0;
  if (!validIndex && !NAMED_COLUMNS.has(column)) {
    throw invalidData(
      subject,
      `${what} names no column: use a y column index or one of "x", "y0", "category", "size" and "color".`,
    );
  }
  return { store: store as ReadonlyColumnsStore, column: column as ColumnKey };
}

/**
 * Reads a column's current values: a view that's valid until the store's next mutation.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` if the store doesn't have the column.
 */
export function readColumn(source: ResolvedColumn, subject: string, what: string): ArrayLike<number> {
  const { store, column } = source;
  const values = typeof column === 'number' ? store.y[column] : store[column];
  if (values === undefined) {
    throw invalidData(subject, `${what} reads ${describeStoreColumn(source)}, which the store doesn't have.`);
  }
  return values;
}
