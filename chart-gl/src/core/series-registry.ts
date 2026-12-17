import { ChartGLError } from '../data/chart-gl-error.js';
import {
  createColumnsStore,
  type ColumnsInput,
  type ColumnsStore,
  type ReadonlyColumnsStore,
} from '../data/columns-store.js';
import type { MatrixStore, ReadonlyMatrixStore } from '../data/matrix-store.js';
import type { ColumnsPendingChanges, StorePendingChanges } from '../data/pending-changes.js';
import { createColumnsStoreFromPoints, type XYPoint } from '../data/points-adapter.js';
import type { ReadonlyRecordsStore, RecordsStore } from '../data/records-store.js';
import type { DataChangeKind, SeriesStyleField, SeriesSync } from './chart-events.js';
import { defaultPalette } from './theme.js';

/** A store a series can hold. */
export type SeriesStore = ColumnsStore | MatrixStore | RecordsStore;

/** Read access to a series' store: what renderers and plugins receive. */
export type ReadonlySeriesStore = ReadonlyColumnsStore | ReadonlyMatrixStore | ReadonlyRecordsStore;

/**
 * A series' data: a store, or columns or `{ x, y }` points, which become a columns store.
 *
 * A store is adopted as it is: the series then holds that very store, and the chart owns it for
 * the series' lifetime. A store belongs to one series of one chart: the chart acknowledges its
 * pending changes after every frame, which would hide them from any other consumer.
 *
 * Change a series' data through {@link SeriesApi}. A store changed through its own methods is
 * still synced correctly by the next frame, but no `datachange` event is emitted and no frame is
 * scheduled: call `update()` afterwards.
 *
 * Columns are adopted by reference as {@link createColumnsStore} does, so don't mutate them in
 * place afterwards. Points are copied once.
 */
export type SeriesData = SeriesStore | ColumnsInput | readonly XYPoint[];

/** The style of a series: everything about it that isn't data. Changing it does no data work. */
export interface SeriesStyle {
  /**
   * The series' display name, which legends and tooltips render as text.
   *
   * @defaultValue the series id.
   */
  readonly name?: string;
  /**
   * A CSS colour. `null` goes back to the default.
   *
   * @defaultValue the theme's categorical palette colour (`--chartgl-palette`) for the series'
   * position among all of the chart's series, explicitly coloured ones included, repeating when
   * there are more series than colours. The colour follows the position: removing a series moves
   * every later series up one position, so later series without a colour of their own change
   * colour, and each change is announced as a style change. It also follows the palette through
   * `refreshTheme()`.
   */
  readonly color?: string | null;
  /**
   * Whether the series is drawn. A hidden series keeps its data.
   *
   * @defaultValue `true`.
   */
  readonly visible?: boolean;
}

/** A series to add to a chart. */
export interface SeriesDefinition extends SeriesStyle {
  /** Identifies the series. Unique within its chart, and not empty. */
  readonly id: string;
  /** The series' data. See {@link SeriesData}. */
  readonly data: SeriesData;
}

/**
 * Read access to one series. It's a live view: its properties always reflect the series' current
 * style and store. Drop it when the series is removed.
 */
export interface SeriesState {
  /** The series' id, unique within its chart. */
  readonly id: string;
  /** The display name. Render it as text, never as HTML (Architecture §11). */
  readonly name: string;
  /** The colour in effect: the series' own, or the palette's. */
  readonly color: string;
  /** Whether the series is drawn. */
  readonly visible: boolean;
  /** The series' store. Read it only; change data through {@link SeriesApi}. */
  readonly store: ReadonlySeriesStore;
}

/**
 * Changes one series' data or style. Each call that changes something schedules one frame, and
 * frames coalesce, so calling `update()` as well costs nothing more.
 *
 * Data methods also emit `datachange`. Style changes don't: they're announced to plugins as
 * style changes.
 */
export interface SeriesApi {
  /** The series this changes. Each call acts on the chart's series with this id at that moment. */
  readonly id: string;
  /**
   * Appends points to the series' columns store. The next frame syncs only those points.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the series no longer exists, doesn't hold a
   *   columns store, or the store rejects the batch. The series is then unchanged.
   */
  append(batch: ColumnsInput): void;
  /** Prepends points to the series' columns store. Throws as {@link SeriesApi.append} does. */
  prepend(batch: ColumnsInput): void;
  /**
   * Removes `count` points from the head of the series' columns store.
   *
   * @param count - A non-negative integer, or `Infinity` to remove every point.
   * @throws {@link ChartGLError} `INVALID_DATA` as {@link SeriesApi.append} does, or if `count`
   *   is invalid.
   */
  trimHead(count: number): void;
  /** Removes `count` points from the tail. See {@link SeriesApi.trimHead}. */
  trimTail(count: number): void;
  /**
   * Replaces the series' data with a new store, or with new columns or points. Only this series
   * is fully re-synced on the next frame. A columns store created here is ordered if the store it
   * replaces was.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the series no longer exists or the data is
   *   invalid. The series is then unchanged.
   */
  replace(data: SeriesData): void;
  /**
   * Changes the series' name, colour or visibility. Properties left out keep their values. Never
   * touches the store, its revision or any data resource.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the series no longer exists or a value has the
   *   wrong type. The series is then unchanged.
   */
  setStyle(style: SeriesStyle): void;
}

/** What the registry tells the chart about. */
export interface SeriesNotifier {
  /** A series' data changed. */
  data(seriesId: string, kind: DataChangeKind): void;
  /** A series' style changed. */
  style(seriesId: string, fields: readonly SeriesStyleField[]): void;
}

const STORE_KINDS: ReadonlySet<unknown> = new Set(['columns', 'matrix', 'records']);

const FULL_COLUMNS_SYNC: ColumnsPendingChanges = Object.freeze({
  replaced: true,
  addedAtHead: 0,
  addedAtTail: 0,
  removedFromHead: 0,
  removedFromTail: 0,
});
const FULL_SYNC: StorePendingChanges = Object.freeze({ replaced: true });

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function invalidData(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/** Whether `data` is a store a series can adopt, rather than columns or points. */
export function isSeriesStore(data: unknown): data is SeriesStore {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const { kind, acknowledgeSync } = data as { kind?: unknown; acknowledgeSync?: unknown };
  return STORE_KINDS.has(kind) && typeof acknowledgeSync === 'function';
}

/** Turns series data into a store, creating a columns store from columns or points. */
function toStore(data: SeriesData, id: string, ordered: boolean): SeriesStore {
  if (isSeriesStore(data)) return data;
  if (Array.isArray(data)) return createColumnsStoreFromPoints(data as readonly XYPoint[], { id, ordered });
  return createColumnsStore(data as ColumnsInput, { id, ordered });
}

interface CheckedStyle {
  readonly name: string | undefined;
  /** `null` for the default colour, `undefined` to leave it. */
  readonly color: string | null | undefined;
  readonly visible: boolean | undefined;
}

/** Checks a style's value types, so a rejected style changes nothing. */
function checkStyle(style: SeriesStyle, subject: string): CheckedStyle {
  if (typeof style !== 'object' || style === null) throw invalidData(subject, 'the style must be an object.');
  const { name, color, visible } = style;
  if (name !== undefined && typeof name !== 'string') throw invalidData(subject, '"name" must be a string.');
  if (color !== undefined && color !== null && typeof color !== 'string') {
    throw invalidData(subject, '"color" must be a CSS colour string, or null for the default.');
  }
  if (visible !== undefined && typeof visible !== 'boolean') throw invalidData(subject, '"visible" must be a boolean.');
  return { name, color, visible };
}

/** One series, as the registry holds it. Handed out typed as {@link SeriesState}. */
class SeriesRecord implements SeriesState {
  readonly id: string;
  name: string;
  /** The colour the series was given, if any. */
  ownColor: string | undefined;
  /** The colour in effect, kept up to date by the registry. */
  color = '';
  visible: boolean;
  store: SeriesStore;
  /** Set when the next frame must sync the whole store: on add, on replace, or after a missed change. */
  fullSync = true;
  /** The store and revision the current frame started with. */
  frameStore: SeriesStore | undefined;
  frameRevision = 0;

  constructor(id: string, style: CheckedStyle, store: SeriesStore) {
    this.id = id;
    this.name = style.name ?? id;
    this.ownColor = style.color ?? undefined;
    this.visible = style.visible ?? true;
    this.store = store;
  }
}

/**
 * The chart's series, in insertion order, each identified by a unique id and holding exactly one
 * store (Architecture §8, Series vs DataStore). Default colours and legend order follow insertion
 * order.
 *
 * Every change is validated before it's made, so a rejected call leaves the registry as it was.
 * Changes are reported to the {@link SeriesNotifier}.
 */
export class SeriesRegistry {
  readonly #records = new Map<string, SeriesRecord>();
  readonly #notify: SeriesNotifier;
  /** The theme's categorical palette, which the chart sets when its theme resolves (FEAT-008). */
  #palette: readonly string[] = defaultPalette();
  #list: readonly SeriesState[] | undefined;

  constructor(notify: SeriesNotifier) {
    this.#notify = notify;
  }

  /** The number of series. */
  get size(): number {
    return this.#records.size;
  }

  /** Every series, in insertion order. The array is replaced, not changed, when series come and go. */
  list(): readonly SeriesState[] {
    this.#list ??= Object.freeze([...this.#records.values()]);
    return this.#list;
  }

  /** The series with `id`, or `undefined`. */
  get(id: string): SeriesState | undefined {
    return this.#records.get(id);
  }

  /** Whether a series has this id. */
  has(id: string): boolean {
    return this.#records.has(id);
  }

  /**
   * Adds a series after the existing ones.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the definition isn't valid, the id is already
   *   in use, or the data is rejected (FEAT-002). The registry is then unchanged.
   */
  add(definition: SeriesDefinition): void {
    if (typeof definition !== 'object' || definition === null) {
      throw invalidData('series', 'a series definition must be an object.');
    }
    const { id } = definition;
    if (typeof id !== 'string' || id === '') throw invalidData('series', '"id" must be a non-empty string.');
    const subject = describeSeries(id);
    if (this.#records.has(id)) throw invalidData(subject, 'a series with this id already exists.');
    const style = checkStyle(definition, subject);
    const store = toStore(definition.data, id, false);

    const record = new SeriesRecord(id, style, store);
    this.#records.set(id, record);
    this.#list = undefined;
    record.color = this.#colorAt(record, this.#records.size - 1);
    this.#notify.data(id, 'added');
  }

  /**
   * Removes a series and releases its store. Series after it may change default colour, which is
   * announced as a style change.
   *
   * @returns Whether a series with this id existed.
   */
  remove(id: string): boolean {
    const record = this.#records.get(id);
    if (record === undefined) return false;
    this.#records.delete(id);
    this.#list = undefined;
    record.frameStore = undefined;
    this.#notify.data(id, 'removed');
    this.#recolor();
    return true;
  }

  /** See {@link SeriesApi.append}. */
  append(id: string, batch: ColumnsInput): void {
    const store = this.#columnsStore(id, 'append');
    this.#changeData(id, store, 'appended', () => store.append(batch));
  }

  /** See {@link SeriesApi.prepend}. */
  prepend(id: string, batch: ColumnsInput): void {
    const store = this.#columnsStore(id, 'prepend');
    this.#changeData(id, store, 'prepended', () => store.prepend(batch));
  }

  /** See {@link SeriesApi.trimHead}. */
  trimHead(id: string, count: number): void {
    const store = this.#columnsStore(id, 'trimHead');
    this.#changeData(id, store, 'trimmed', () => store.trimHead(count));
  }

  /** See {@link SeriesApi.trimTail}. */
  trimTail(id: string, count: number): void {
    const store = this.#columnsStore(id, 'trimTail');
    this.#changeData(id, store, 'trimmed', () => store.trimTail(count));
  }

  /** See {@link SeriesApi.replace}. */
  replace(id: string, data: SeriesData): void {
    const record = this.#require(id);
    const ordered = record.store.kind === 'columns' && record.store.ordered;
    record.store = toStore(data, id, ordered);
    record.fullSync = true;
    this.#notify.data(id, 'replaced');
  }

  /** See {@link SeriesApi.setStyle}. */
  setStyle(id: string, style: SeriesStyle): void {
    const record = this.#require(id);
    const { name, color, visible } = checkStyle(style, describeSeries(id));
    const fields: SeriesStyleField[] = [];

    if (name !== undefined && name !== record.name) {
      record.name = name;
      fields.push('name');
    }
    if (color !== undefined) {
      record.ownColor = color ?? undefined;
      const resolved = this.#colorAt(record, this.#indexOf(record));
      if (resolved !== record.color) {
        record.color = resolved;
        fields.push('color');
      }
    }
    if (visible !== undefined && visible !== record.visible) {
      record.visible = visible;
      fields.push('visible');
    }
    if (fields.length > 0) this.#notify.style(id, fields);
  }

  /**
   * Sets the categorical palette uncoloured series take their colour from: the theme's (FEAT-008).
   * Series whose colour changes get a style change. An empty palette restores the default one.
   */
  setPalette(palette: readonly string[]): void {
    this.#palette = palette.length > 0 ? [...palette] : defaultPalette();
    this.#recolor();
  }

  /**
   * Starts a frame: returns the series with changes to sync, and records each series' store and
   * revision for {@link SeriesRegistry.acknowledgeFrame}.
   */
  beginFrame(): SeriesSync[] {
    const syncs: SeriesSync[] = [];
    for (const record of this.#records.values()) {
      const { store } = record;
      record.frameStore = store;
      record.frameRevision = store.revision;
      if (store.kind === 'columns') {
        const changes = record.fullSync ? FULL_COLUMNS_SYNC : store.pendingChanges;
        if (
          changes.replaced ||
          changes.addedAtHead > 0 ||
          changes.addedAtTail > 0 ||
          changes.removedFromHead > 0 ||
          changes.removedFromTail > 0
        ) {
          syncs.push({ series: record, store, changes });
        }
      } else {
        const changes = record.fullSync ? FULL_SYNC : store.pendingChanges;
        if (changes.replaced) syncs.push({ series: record, store, changes });
      }
    }
    return syncs;
  }

  /**
   * Ends a frame: acknowledges every store's pending changes, so the next frame sees only new
   * ones (FEAT-002). A series whose data changed during the frame, after its changes were
   * collected, is fully re-synced next frame instead: acknowledging would hide that change, and
   * not acknowledging would report the synced changes again.
   */
  acknowledgeFrame(): void {
    for (const record of this.#records.values()) {
      const { store } = record;
      if (store === record.frameStore && store.revision === record.frameRevision) {
        store.acknowledgeSync();
        record.fullSync = false;
      } else {
        record.fullSync = true;
      }
      record.frameStore = undefined;
    }
  }

  /** Removes every series without notifying anyone, releasing their stores. For chart disposal. */
  clear(): void {
    this.#records.clear();
    this.#list = undefined;
  }

  #require(id: string): SeriesRecord {
    const record = this.#records.get(id);
    if (record === undefined) throw invalidData(describeSeries(id), 'no series has this id.');
    return record;
  }

  #columnsStore(id: string, operation: string): ColumnsStore {
    const { store } = this.#require(id);
    // A read-only columns store, such as a transform's output, has no mutation methods.
    if (store.kind !== 'columns' || typeof (store as Partial<ColumnsStore>).append !== 'function') {
      throw invalidData(describeSeries(id), `${operation}() needs a series holding a writable columns store.`);
    }
    return store;
  }

  /** Runs a store mutation, which validates its input, and reports it if the store changed. */
  #changeData(id: string, store: SeriesStore, kind: DataChangeKind, mutate: () => void): void {
    const revision = store.revision;
    mutate();
    if (store.revision !== revision) this.#notify.data(id, kind);
  }

  #indexOf(record: SeriesRecord): number {
    let index = 0;
    for (const candidate of this.#records.values()) {
      if (candidate === record) return index;
      index += 1;
    }
    return -1;
  }

  #colorAt(record: SeriesRecord, index: number): string {
    return record.ownColor ?? this.#palette[index % this.#palette.length];
  }

  /** Re-resolves every colour, announcing those that changed. */
  #recolor(): void {
    let index = 0;
    for (const record of this.#records.values()) {
      const color = this.#colorAt(record, index);
      index += 1;
      if (color === record.color) continue;
      record.color = color;
      this.#notify.style(record.id, ['color']);
    }
  }
}

/**
 * {@link SeriesApi} for one series id. Each method first asks `guard` whether the chart can take
 * the call: a disposed chart throws in development and ignores it in production.
 */
export class SeriesHandle implements SeriesApi {
  readonly id: string;
  readonly #registry: SeriesRegistry;
  readonly #guard: (method: string) => boolean;

  constructor(registry: SeriesRegistry, id: string, guard: (method: string) => boolean) {
    this.#registry = registry;
    this.id = id;
    this.#guard = guard;
  }

  append(batch: ColumnsInput): void {
    if (this.#guard('append')) this.#registry.append(this.id, batch);
  }

  prepend(batch: ColumnsInput): void {
    if (this.#guard('prepend')) this.#registry.prepend(this.id, batch);
  }

  trimHead(count: number): void {
    if (this.#guard('trimHead')) this.#registry.trimHead(this.id, count);
  }

  trimTail(count: number): void {
    if (this.#guard('trimTail')) this.#registry.trimTail(this.id, count);
  }

  replace(data: SeriesData): void {
    if (this.#guard('replace')) this.#registry.replace(this.id, data);
  }

  setStyle(style: SeriesStyle): void {
    if (this.#guard('setStyle')) this.#registry.setStyle(this.id, style);
  }
}
