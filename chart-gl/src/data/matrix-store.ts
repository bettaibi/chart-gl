import { adoptOrCopy, assertNumericArray, type NumericArray } from './numeric-array.js';
import { ChangeTracker, type StorePendingChanges } from './pending-changes.js';
import { describeStore, invalidData } from './validation.js';

/** The contents of a matrix store. */
export interface MatrixInput {
  /**
   * The cells in row-major order: cell (row r, column c) is at offset `r × columns + c`. Its
   * length must be `rows × columns`.
   *
   * A `Float32Array` is adopted by reference, not copied. **Don't mutate it in place afterwards**:
   * replace the store's contents instead. Other numeric input is copied once into a
   * `Float32Array`.
   */
  readonly values: NumericArray;
  /** The number of rows: a non-negative integer. */
  readonly rows: number;
  /** The number of columns: a non-negative integer. */
  readonly columns: number;
  /**
   * Optional label of each row, such as the query tokens of an attention matrix. Its length must
   * equal `rows`. Labels are kept as plain strings; consumers that display them render them as
   * text.
   */
  readonly rowLabels?: readonly string[];
  /** Optional label of each column, such as the key tokens. Its length must equal `columns`. */
  readonly columnLabels?: readonly string[];
}

/** Options for {@link createMatrixStore}. */
export interface MatrixStoreOptions {
  /**
   * Identifies the store in error messages, typically the id of the series that holds it.
   *
   * @defaultValue `undefined`: messages say "matrix store" only.
   */
  readonly id?: string;
}

/** Read access to a matrix store. */
export interface ReadonlyMatrixStore {
  /** Always `'matrix'`. */
  readonly kind: 'matrix';
  /** The id given in {@link MatrixStoreOptions.id}. */
  readonly id: string | undefined;
  /** Increases every time the contents are replaced. Revisions are never reused, even across stores. */
  readonly revision: number;
  /** The number of rows. */
  readonly rows: number;
  /** The number of columns. */
  readonly columns: number;
  /** The cells in row-major order: the array the store adopted, or its copy. Don't write to it. */
  readonly values: Float32Array;
  /** The row labels, when given. */
  readonly rowLabels: readonly string[] | undefined;
  /** The column labels, when given. */
  readonly columnLabels: readonly string[] | undefined;
  /**
   * Whether consumers must re-sync the matrix. A new store reports `replaced: true`, because
   * nothing has been synced yet.
   */
  readonly pendingChanges: StorePendingChanges;
  /**
   * Reads one cell.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `row` or `column` is not an integer inside the matrix.
   */
  get(row: number, column: number): number;
}

/**
 * A matrix store: a row-major Float32 grid with optional row and column labels, as the attention
 * heatmap draws. It changes only wholesale, through {@link MatrixStore.replace}.
 *
 * Checking the matrix against the GPU's maximum texture size is not the store's job: the heatmap
 * renderer does it.
 */
export interface MatrixStore extends ReadonlyMatrixStore {
  /**
   * Replaces the contents wholesale, as when the host app switches attention head or layer. The
   * shape may change. The store reports `replaced: true` until the next sync.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for the same reasons as {@link createMatrixStore}.
   *   The store is then unchanged.
   */
  replace(input: MatrixInput): void;
  /** Records that consumers have synced the matrix: `replaced` reads `false` until the next replacement. */
  acknowledgeSync(): void;
}

interface MatrixContents {
  readonly values: Float32Array;
  readonly rows: number;
  readonly columns: number;
  readonly rowLabels: readonly string[] | undefined;
  readonly columnLabels: readonly string[] | undefined;
}

function readLabels(labels: unknown, count: number, name: string, dimension: string, subject: string) {
  if (labels === undefined) return undefined;
  if (!Array.isArray(labels)) throw invalidData(subject, `"${name}" must be an array of strings.`);
  if (labels.length !== count) {
    throw invalidData(subject, `"${name}" has ${labels.length} labels, but the matrix has ${count} ${dimension}.`);
  }
  const copy: string[] = [];
  for (let index = 0; index < labels.length; index++) {
    const label: unknown = labels[index];
    if (typeof label !== 'string') throw invalidData(subject, `"${name}[${index}]" is not a string.`);
    copy.push(label);
  }
  return Object.freeze(copy);
}

function readContents(input: unknown, subject: string): MatrixContents {
  if (typeof input !== 'object' || input === null) {
    throw invalidData(subject, 'expected an object such as { values, rows, columns }.');
  }
  const { values, rows, columns, rowLabels, columnLabels } = input as Partial<Record<keyof MatrixInput, unknown>>;
  for (const [name, size] of [['rows', rows], ['columns', columns]] as const) {
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
      throw invalidData(subject, `"${name}" must be a non-negative integer.`);
    }
  }
  const rowCount = rows as number;
  const columnCount = columns as number;
  assertNumericArray(values, subject, 'values');
  // O(1), so it runs in every build: a short array would be read out of bounds later.
  if (values.length !== rowCount * columnCount) {
    throw invalidData(
      subject,
      `"values" has ${values.length} cells, but ${rowCount} rows × ${columnCount} columns needs ${rowCount * columnCount}.`,
    );
  }
  return {
    rows: rowCount,
    columns: columnCount,
    rowLabels: readLabels(rowLabels, rowCount, 'rowLabels', 'rows', subject),
    columnLabels: readLabels(columnLabels, columnCount, 'columnLabels', 'columns', subject),
    values: adoptOrCopy(values, Float32Array),
  };
}

class MatrixStoreImpl implements MatrixStore {
  readonly kind = 'matrix';
  readonly id: string | undefined;
  readonly #subject: string;
  readonly #tracker = new ChangeTracker();
  #contents: MatrixContents;

  constructor(input: MatrixInput, options: MatrixStoreOptions) {
    this.id = options.id;
    this.#subject = describeStore('matrix', this.id);
    this.#contents = readContents(input, this.#subject);
  }

  get revision(): number {
    return this.#tracker.revision;
  }

  get rows(): number {
    return this.#contents.rows;
  }

  get columns(): number {
    return this.#contents.columns;
  }

  get values(): Float32Array {
    return this.#contents.values;
  }

  get rowLabels(): readonly string[] | undefined {
    return this.#contents.rowLabels;
  }

  get columnLabels(): readonly string[] | undefined {
    return this.#contents.columnLabels;
  }

  get pendingChanges(): StorePendingChanges {
    return { replaced: this.#tracker.replaced };
  }

  get(row: number, column: number): number {
    const { rows, columns, values } = this.#contents;
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || row >= rows || column < 0 || column >= columns) {
      throw invalidData(this.#subject, `cell (${row}, ${column}) is outside the ${rows} × ${columns} matrix.`);
    }
    return values[row * columns + column];
  }

  replace(input: MatrixInput): void {
    this.#contents = readContents(input, this.#subject);
    this.#tracker.replacedAll();
  }

  acknowledgeSync(): void {
    this.#tracker.acknowledge(0);
  }
}

/**
 * Creates a matrix store: a row-major Float32 grid with optional row and column labels.
 *
 * A `Float32Array` of values is adopted by reference. **Don't mutate it in place afterwards**:
 * replace the store's contents instead. Labels are copied.
 *
 * @example
 * ```ts
 * const attention = createMatrixStore({
 *   values: weights, // Float32Array of tokens.length × tokens.length
 *   rows: tokens.length,
 *   columns: tokens.length,
 *   rowLabels: tokens,
 *   columnLabels: tokens,
 * });
 * ```
 *
 * @param input - See {@link MatrixInput}.
 * @param options - See {@link MatrixStoreOptions}.
 * @throws {@link ChartGLError} `INVALID_DATA` if `rows` or `columns` is not a non-negative integer,
 *   `values` is not numeric or its length isn't `rows × columns`, or a label array has the wrong
 *   length or holds a non-string.
 */
export function createMatrixStore(input: MatrixInput, options: MatrixStoreOptions = {}): MatrixStore {
  return new MatrixStoreImpl(input, options);
}
