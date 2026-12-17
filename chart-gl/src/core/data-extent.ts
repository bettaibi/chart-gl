import type { ReadonlyColumnsStore } from '../data/columns-store.js';
import type { SeriesSync } from './chart-events.js';
import type { SeriesState } from './series-registry.js';
import type { Domain } from './viewport-types.js';

/** A sync of a columns store. */
type ColumnsSync = Extract<SeriesSync, { readonly store: ReadonlyColumnsStore }>;

/** The raw extents of one series' columns store. */
interface SeriesExtent {
  /** The series these extents belong to: a removed and re-added id is a different series. */
  readonly series: SeriesState;
  x: Domain | undefined;
  y: Domain | undefined;
}

/**
 * The finite minimum and maximum of `values` over `[start, end)`. `NaN` and ±Infinity are skipped:
 * neither can bound a domain. A plain loop, never spread arguments (Architecture §11).
 */
export function finiteExtent(values: ArrayLike<number>, start = 0, end = values.length): Domain | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (let index = Math.max(0, start); index < end; index++) {
    const value = values[index];
    if (value === Infinity || value === -Infinity) continue;
    // NaN fails both comparisons, so it's skipped.
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? [min, max] : undefined;
}

function union(a: Domain | undefined, b: Domain | undefined): Domain | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a[0] <= b[0] && a[1] >= b[1] ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/** The extent of every `y` column over `[start, end)`. */
function yExtent(store: ReadonlyColumnsStore, start: number, end: number): Domain | undefined {
  let extent: Domain | undefined;
  for (const column of store.y) extent = union(extent, finiteExtent(column, start, end));
  return extent;
}

/**
 * The x extent of an ordered store: its first and last finite `x`, in O(1) when they're finite,
 * which also follows trims at either end. Falls back to a scan otherwise.
 */
function orderedXExtent(store: ReadonlyColumnsStore): Domain | undefined {
  const { x, length } = store;
  if (length === 0) return undefined;
  const first = x[0];
  const last = x[length - 1];
  if (Number.isFinite(first) && Number.isFinite(last) && first <= last) return [first, last];
  return finiteExtent(x);
}

/**
 * Keeps the raw data extent of every columns series up to date from each frame's store deltas,
 * so auto-range costs O(k) for k points appended or prepended, never O(series length)
 * (FEAT-006 FR 8; time-chart's incremental `updateModel()`).
 *
 * - **y** is the union of every `y` column. It grows with appended and prepended points and never
 *   shrinks when points are trimmed, as in time-chart (FEAT-006 §20 Q2, behaviour (a)). Hidden
 *   series count.
 * - **x** of an ordered store is its first and last `x`, so it follows trims. x of an unordered
 *   store grows like y.
 * - A series is scanned in full when it's added or replaced, and dropped when it's removed.
 *
 * Matrix and records series have no raw extent: chart types contribute theirs.
 */
export class DataExtentTracker {
  readonly #extents = new Map<string, SeriesExtent>();

  /** Applies one frame's syncs: the series whose stores changed since the last frame. */
  applySyncs(syncs: readonly SeriesSync[]): void {
    for (const sync of syncs) {
      const { series } = sync;
      if (sync.store.kind !== 'columns') {
        this.#extents.delete(series.id);
        continue;
      }
      // The store's kind decides the variant, but TypeScript doesn't narrow on a nested property.
      const { store, changes } = sync as ColumnsSync;
      const known = this.#extents.get(series.id);
      if (changes.replaced || known === undefined || known.series !== series) {
        this.#extents.set(series.id, {
          series,
          x: store.ordered ? orderedXExtent(store) : finiteExtent(store.x),
          y: yExtent(store, 0, store.length),
        });
        continue;
      }

      const head = changes.addedAtHead;
      const tail = store.length - changes.addedAtTail;
      if (store.ordered) {
        known.x = orderedXExtent(store);
      } else {
        if (head > 0) known.x = union(known.x, finiteExtent(store.x, 0, head));
        if (tail < store.length) known.x = union(known.x, finiteExtent(store.x, tail, store.length));
      }
      if (head > 0) known.y = union(known.y, yExtent(store, 0, head));
      if (tail < store.length) known.y = union(known.y, yExtent(store, tail, store.length));
    }
  }

  /** Forgets a removed series. */
  remove(seriesId: string): void {
    this.#extents.delete(seriesId);
  }

  /**
   * The union of every tracked series' extent on `axis`, without the series in `excluded`, or
   * `undefined` when none has data.
   */
  extent(axis: 'x' | 'y', excluded?: ReadonlySet<SeriesState>): Domain | undefined {
    let extent: Domain | undefined;
    for (const entry of this.#extents.values()) {
      if (excluded?.has(entry.series)) continue;
      extent = union(extent, entry[axis]);
    }
    return extent;
  }

  /** Forgets every series. */
  clear(): void {
    this.#extents.clear();
  }
}
