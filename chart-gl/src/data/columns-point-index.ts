// A spatial index that follows one columns store (FEAT-023): the scatter hit-test index chart-type
// plugins own (Architecture §10), kept current through the store's own change tracking, so hover is
// never answered from stale points. Appends and head trims cost O(k); prepends, tail trims and
// replacements rebuild it in O(n).
import { observeColumnsChanges, type ColumnsChangeObserver, type ReadonlyColumnsStore } from './columns-store.js';
import type { PolygonTester } from './polygon.js';
import type { PreparedRegion } from './selection-region.js';
import { SpatialGrid, type GridBox, type GridPoints, type NearestPointQuery } from './spatial-grid.js';

/** Which points a region selection keeps, besides being inside the region. */
export interface RegionFilter {
  /**
   * The groups whose cells are read, as a mask of group bits: see `NearestPointQuery.groups`. It
   * only prunes: pair it with {@link RegionFilter.accept} for the exact rule.
   *
   * @defaultValue every group.
   */
  readonly groups?: number;
  /**
   * Whether a point inside the region is kept, by index, such as whether its category is visible.
   *
   * @defaultValue `undefined`: every point inside is kept.
   */
  readonly accept?: (index: number) => boolean;
}

/** `visit`, called only for the indices `accept` keeps. */
function filtered(visit: (index: number) => void, accept: ((index: number) => boolean) | undefined): (index: number) => void {
  if (accept === undefined) return visit;
  return (index) => {
    if (accept(index)) visit(index);
  };
}

/**
 * Runs `run`, which visits point indices below `length`, each at most once, and returns the
 * visited indices ascending. A bit set of `length` bits sorts them: O(n / 32) memory and time on
 * top of the visits, never a comparison sort, so a selection of every one of ten million points
 * stays bounded (Architecture §11).
 */
function collectAscending(length: number, run: (visit: (index: number) => void) => void): Uint32Array {
  const bits = new Uint32Array((length + 31) >>> 5);
  let count = 0;
  run((index) => {
    const word = index >>> 5;
    const bit = 1 << (index & 31);
    if ((bits[word] & bit) === 0) {
      bits[word] |= bit;
      count++;
    }
  });
  const result = new Uint32Array(count);
  let written = 0;
  for (let word = 0; word < bits.length && written < count; word++) {
    let value = bits[word];
    while (value !== 0) {
      const lowest = value & -value;
      result[written++] = (word << 5) + (31 - Math.clz32(lowest));
      value ^= lowest;
    }
  }
  return result;
}

/**
 * A region whose cells hold more than this fraction of the store's points is answered by one
 * linear pass over the columns instead of through the grid. The grid reads a cell's points through
 * a linked list, scattered across the columns; a linear pass reads them in order, which is several
 * times faster per point, so it wins once a region covers more than about an eighth of the data.
 */
const SCAN_FRACTION = 1 / 8;

/**
 * Visits every index below `length` whose point is finite and passes `inside`, in order: the linear
 * pass for regions that cover much of the store.
 */
function scan(
  points: GridPoints,
  length: number,
  rect: GridBox,
  inside: (px: number, py: number) => boolean,
  visit: (index: number) => void,
): void {
  const { x, y } = points;
  const { xMin, xMax, yMin, yMax } = rect;
  for (let index = 0; index < length; index++) {
    const px = x[index];
    const py = y[index];
    // The bounding-box test also rejects NaN, which the grid never indexes.
    if (px >= xMin && px <= xMax && py >= yMin && py <= yMax && inside(px, py)) visit(index);
  }
}

const EVERYWHERE = (): boolean => true;

/** Options for a {@link ColumnsPointIndex}. */
export interface ColumnsPointIndexOptions {
  /**
   * The `y` column holding the points' y.
   *
   * @defaultValue `0`.
   */
  readonly yColumn?: number;
  /**
   * Whether the store's `category` column, when it has one, groups the points, so queries can skip
   * the cells of excluded categories (see `NearestPointQuery.groups`).
   *
   * @defaultValue `false`.
   */
  readonly groupByCategory?: boolean;
}

/**
 * The spatial index of one columns store's points: x from its `x` column, y from one of its `y`
 * columns. Call {@link ColumnsPointIndex.sync} with the store before each query; it's O(1) when
 * nothing changed. Internal to the package: chart types own one per series they hit-test.
 */
export class ColumnsPointIndex {
  readonly #grid = new SpatialGrid();
  readonly #yColumn: number;
  readonly #groupByCategory: boolean;
  #store: ReadonlyColumnsStore | undefined;
  #observer: ColumnsChangeObserver | undefined;
  #revision = -1;

  constructor(options: ColumnsPointIndexOptions = {}) {
    this.#yColumn = options.yColumn ?? 0;
    this.#groupByCategory = options.groupByCategory ?? false;
  }

  /** The store last synced, or `undefined`. */
  get store(): ReadonlyColumnsStore | undefined {
    return this.#store;
  }

  /**
   * Brings the index up to date with `store`. Unchanged since the last call: O(1). Points appended
   * or trimmed from the head: O(k) for k points, amortized. Anything else, or another store: a
   * rebuild, O(n).
   */
  sync(store: ReadonlyColumnsStore): void {
    if (store !== this.#store) {
      this.#observer?.release();
      this.#store = store;
      // `undefined` for a store not made by createColumnsStore: it's rebuilt whenever it changes.
      this.#observer = observeColumnsChanges(store);
      this.#rebuild(store);
      return;
    }
    if (store.revision === this.#revision) return;
    const changes = this.#observer?.pendingChanges;
    const points = this.#points(store);
    if (
      changes === undefined ||
      points === undefined ||
      changes.replaced ||
      changes.addedAtHead > 0 ||
      changes.removedFromTail > 0 ||
      this.#grid.length - changes.removedFromHead + changes.addedAtTail !== store.length
    ) {
      this.#rebuild(store);
      return;
    }
    if (changes.removedFromHead > 0) this.#grid.trimHead(changes.removedFromHead, points);
    if (changes.addedAtTail > 0) this.#grid.append(points, store.length);
    this.#observer!.acknowledge();
    this.#revision = store.revision;
  }

  /**
   * The index of the store's point nearest the query within its radius, or -1. See
   * `SpatialGrid.nearest`. Answers for the store as of the last {@link ColumnsPointIndex.sync}.
   */
  nearest(query: NearestPointQuery): number {
    const points = this.#store === undefined ? undefined : this.#points(this.#store);
    return points === undefined ? -1 : this.#grid.nearest(points, query);
  }

  /** Calls `visit` with the index of every point inside `box`. See `SpatialGrid.forEachInBox`. */
  forEachInBox(box: GridBox, visit: (index: number) => void): void {
    const points = this.#store === undefined ? undefined : this.#points(this.#store);
    if (points !== undefined) this.#grid.forEachInBox(points, box, visit);
  }

  /**
   * The indices of the store's points inside `box`, bounds included, that `filter` keeps, ascending
   * and unique. Answers for the store as of the last {@link ColumnsPointIndex.sync}. Reads only the
   * grid cells the box overlaps, or, when those hold more than an eighth of the points, makes one
   * linear pass over the columns instead. Memory beyond the result: one bit per point.
   */
  selectInBox(box: GridBox, filter: RegionFilter = {}): Uint32Array {
    const store = this.#store;
    const points = store === undefined ? undefined : this.#points(store);
    if (store === undefined || points === undefined) return new Uint32Array(0);
    const length = store.length;
    if (this.#grid.candidatesInRect(box, filter.groups) > length * SCAN_FRACTION) {
      return collectAscending(length, (visit) => scan(points, length, box, EVERYWHERE, filtered(visit, filter.accept)));
    }
    return collectAscending(length, (visit) =>
      this.#grid.forEachInBox(points, box, filtered(visit, filter.accept), filter.groups),
    );
  }

  /**
   * The indices of the store's points inside `polygon`, by its even-odd rule, that `filter` keeps,
   * ascending and unique. Answers for the store as of the last {@link ColumnsPointIndex.sync}. Picks
   * the grid or a linear pass as {@link ColumnsPointIndex.selectInBox} does.
   */
  selectInPolygon(polygon: PolygonTester, filter: RegionFilter = {}): Uint32Array {
    const store = this.#store;
    const points = store === undefined ? undefined : this.#points(store);
    if (store === undefined || points === undefined || polygon.empty) return new Uint32Array(0);
    const length = store.length;
    if (this.#grid.candidatesInRect(polygon, filter.groups) > length * SCAN_FRACTION) {
      const inside = (px: number, py: number) => polygon.contains(px, py);
      return collectAscending(length, (visit) => scan(points, length, polygon, inside, filtered(visit, filter.accept)));
    }
    return collectAscending(length, (visit) =>
      this.#grid.forEachInPolygon(points, polygon, filtered(visit, filter.accept), filter.groups),
    );
  }

  /**
   * The indices of the store's points inside `region`, a box or a polygon from `prepareRegion`, that
   * `filter` keeps: {@link ColumnsPointIndex.selectInBox} or
   * {@link ColumnsPointIndex.selectInPolygon}.
   */
  selectInRegion(region: PreparedRegion, filter: RegionFilter = {}): Uint32Array {
    return region.box !== undefined ? this.selectInBox(region.box, filter) : this.selectInPolygon(region.polygon, filter);
  }

  /** Stops following the store and frees the index. It can be synced again afterwards. Idempotent. */
  release(): void {
    this.#observer?.release();
    this.#observer = undefined;
    this.#store = undefined;
    this.#revision = -1;
    this.#grid.clear();
  }

  /** The store's current arrays, or `undefined` when it has no such `y` column. */
  #points(store: ReadonlyColumnsStore): GridPoints | undefined {
    const y = store.y[this.#yColumn];
    if (y === undefined) return undefined;
    const group = this.#groupByCategory ? store.category : undefined;
    return group === undefined ? { x: store.x, y } : { x: store.x, y, group };
  }

  #rebuild(store: ReadonlyColumnsStore): void {
    const points = this.#points(store);
    if (points === undefined) this.#grid.clear();
    else this.#grid.build(points, store.length);
    this.#observer?.acknowledge();
    this.#revision = store.revision;
  }
}
