// The spatial index scatter hit-testing uses (FEAT-023; Architecture §10, §12): a uniform grid over
// the points' x/y extent, built in O(n) and extended on append. It lives in data/ so the three point
// chart types (t-SNE, design-space, PCA) can share it, and so can the selection plugin (FEAT-024):
// charts and plugins may both import data/, but not each other (Architecture §7).
//
// Layout:
// - The root grid has about one cell per 16 points over the finite points' extent. Cells hold their
//   points as linked lists of point ids (`#next`), in ascending order, so appending is O(1) per point.
// - A cell holding more than 64 points is subdivided by a finer grid over the cell, down to 8 levels:
//   clustered data keeps about 16 points per cell where it's dense, so a query near a cluster scans a
//   few cells, not the cluster.
// - A cell whose points all share one position isn't subdivided but marked coincident: its lowest
//   live index is its nearest point, found without scanning the rest. Hover over ten million
//   identical points then costs one point.
// - Each cell keeps a bit mask of the groups (categories) of the points it has held, so a query that
//   excludes some groups skips cells holding only those: hovering over a hidden cluster scans
//   nothing. Groups 0 to 30 have a bit each; every group from 31 up shares bit 31.
// - Points outside a grid's extent, such as appended ones, go to its edge cells, and the edge cells'
//   bounds reach to infinity, so no point is ever missed.
//
// Ids: a point's id is its array index plus the points trimmed from the head since the last build,
// so trimming the head is O(1). Ids below that count are trimmed points, skipped by queries and
// dropped when the grid is rebuilt: once trimmed points outnumber live ones, or when the indexed
// length has doubled since the build, so the root grid keeps one cell per 16 points.
//
// No recursion and no spread arguments over points (Architecture §11): every traversal is a loop
// over an explicit stack or queue.
import type { PolygonTester } from './polygon.js';

/** Points per cell the grids aim for. */
const TARGET_PER_CELL = 16;
/** A leaf cell holding more points than this is subdivided. */
const SPLIT_THRESHOLD = 64;
/** The deepest a grid nests: the root is depth 0. */
const MAX_DEPTH = 8;
/** The most columns, or rows, one grid has. */
const MAX_CELLS_PER_AXIS = 2048;
/** Below this length the grid isn't rebuilt for growth alone. */
const MIN_REBUILD_LENGTH = 1024;
/** No list: an empty cell's head, the last point's `next`. */
const NONE = -1;
/** The group mask of a point without a group: every bit, so it's never skipped. */
const ALL_GROUPS = -1;
/** Entries per item of the refine queue: cell, depth, then the extent its points lie in. */
const QUEUE_STRIDE = 6;

/** One grid: the root, or the subdivision of one cell. */
interface GridNode {
  /** The grid's lower-left corner. */
  readonly x0: number;
  readonly y0: number;
  /** A cell's size. 0 on an axis with one cell. */
  readonly cellWidth: number;
  readonly cellHeight: number;
  /** Cells per data unit: 0 on an axis with one cell, so every value maps to cell 0. */
  readonly invX: number;
  readonly invY: number;
  readonly columns: number;
  readonly rows: number;
  /** The index of the grid's first cell; cells are stored row by row. */
  readonly base: number;
  readonly depth: number;
}

/**
 * The points a grid indexes: caller-owned coordinate arrays, such as a columns store's `x` and a
 * `y` column, and optionally each point's group, such as its `category`.
 */
export interface GridPoints {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  /**
   * Each point's group: a non-negative integer, such as a category index. Lets queries skip the
   * cells of excluded groups (see {@link NearestPointQuery.groups}).
   *
   * @defaultValue `undefined`: no groups; queries never skip a cell for its groups.
   */
  readonly group?: ArrayLike<number>;
}

/** A nearest-point query, from {@link SpatialGrid.nearest}. */
export interface NearestPointQuery {
  /** The query position in data units. */
  readonly x: number;
  readonly y: number;
  /**
   * Pixels per data unit on each axis: distances are measured in pixels, so a radius is a circle on
   * screen even when the axes have different scales. Both must be finite and greater than 0.
   */
  readonly scaleX: number;
  readonly scaleY: number;
  /** The largest distance a point may be at, in pixels, inclusive. */
  readonly radius: number;
  /**
   * The groups whose points may be returned, as a mask of {@link groupBit}s: cells holding only
   * other groups are skipped without reading their points. It only prunes: pair it with
   * {@link NearestPointQuery.accept} for the exact rule, since groups from 31 up share one bit.
   *
   * @defaultValue every group.
   */
  readonly groups?: number;
  /**
   * Whether a point may be returned, by index, such as whether its category is visible. Called only
   * for points that would be the nearest so far.
   *
   * @defaultValue `undefined`: every point may be.
   */
  readonly accept?: (index: number) => boolean;
}

/** A rectangle in data units, bounds included. */
export interface GridBox {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** The bit of `group` in a group mask: groups 0 to 30 have their own, and every later group bit 31. */
export function groupBit(group: number): number {
  return group >= 0 && group < 31 ? 1 << group : 1 << 31;
}

function isFiniteNumber(value: number): boolean {
  return value - value === 0;
}

function clampCount(value: number): number {
  if (!(value >= 1)) return 1;
  return value >= MAX_CELLS_PER_AXIS ? MAX_CELLS_PER_AXIS : value;
}

function columnOf(grid: GridNode, value: number): number {
  if (grid.invX === 0) return 0;
  const column = Math.floor((value - grid.x0) * grid.invX);
  // NaN fails `column > 0` and lands in column 0, as values left of the grid do.
  return column >= grid.columns ? grid.columns - 1 : column > 0 ? column : 0;
}

function rowOf(grid: GridNode, value: number): number {
  if (grid.invY === 0) return 0;
  const row = Math.floor((value - grid.y0) * grid.invY);
  return row >= grid.rows ? grid.rows - 1 : row > 0 ? row : 0;
}

/** The cell `(px, py)` falls in, relative to the grid's first cell. Points beyond the grid clamp. */
function cellOf(grid: GridNode, px: number, py: number): number {
  return rowOf(grid, py) * grid.columns + columnOf(grid, px);
}

function growInt32(array: Int32Array, length: number): Int32Array {
  if (array.length >= length) return array;
  const grown = new Int32Array(Math.max(length, array.length * 2, 16));
  grown.set(array);
  return grown;
}

function growUint32(array: Uint32Array, length: number): Uint32Array {
  return array.length >= length ? array : new Uint32Array(Math.max(length, array.length * 2));
}

/**
 * A spatial index of 2D points held in caller-owned arrays: the x and y columns of a columns store.
 * The grid stores point ids only; every call that reads points takes the current arrays, which must
 * hold the points it indexed at the same positions.
 *
 * Points with a non-finite x or y aren't indexed, so queries never return them.
 *
 * Internal to the package: chart types use it through `ColumnsPointIndex`, which follows a store's
 * changes.
 */
export class SpatialGrid {
  #nodes: GridNode[] = [];
  // Per cell.
  #head: Int32Array = new Int32Array(0);
  #tail: Int32Array = new Int32Array(0);
  #count: Int32Array = new Int32Array(0);
  #child: Int32Array = new Int32Array(0);
  #mask: Int32Array = new Int32Array(0);
  #coincident: Uint8Array = new Uint8Array(0);
  /** While building: each cell's first position in the order array. */
  #start: Int32Array = new Int32Array(0);
  #cellCount = 0;
  // Per point id.
  #next: Int32Array = new Int32Array(0);
  /** Points trimmed from the head since the last build: ids below it are trimmed points. */
  #removed = 0;
  /** Array positions indexed, from 0: the indexed points are at `[0, length)`. */
  #length = 0;
  /** The length at the last build. */
  #builtLength = 0;
  // Scratch, reused across builds and splits, released after a build.
  #order: Uint32Array = new Uint32Array(0);
  #spare: Uint32Array = new Uint32Array(0);
  #cells: Uint32Array = new Uint32Array(0);
  #stack: number[] = [];
  // The query in progress.
  #bestIndex = NONE;
  #bestSquared = 0;

  /** The number of array positions indexed: every point at `[0, length)`, finite or not. */
  get length(): number {
    return this.#length;
  }

  /** The number of grids: 1 for the root plus one per subdivided cell. 0 when empty. */
  get gridCount(): number {
    return this.#nodes.length;
  }

  /** The deepest grid's depth, the root's being 0, or -1 when empty. */
  get depth(): number {
    let deepest = -1;
    for (const node of this.#nodes) if (node.depth > deepest) deepest = node.depth;
    return deepest;
  }

  /** Forgets every point and frees the grid's memory. */
  clear(): void {
    this.#nodes = [];
    this.#head = new Int32Array(0);
    this.#tail = new Int32Array(0);
    this.#count = new Int32Array(0);
    this.#child = new Int32Array(0);
    this.#mask = new Int32Array(0);
    this.#coincident = new Uint8Array(0);
    this.#start = new Int32Array(0);
    this.#cellCount = 0;
    this.#next = new Int32Array(0);
    this.#removed = 0;
    this.#length = 0;
    this.#builtLength = 0;
    this.#releaseScratch();
    this.#stack = [];
  }

  /**
   * Indexes the points at `[0, length)`, replacing everything indexed before. O(n): a counting sort
   * into the root grid, then into the subdivisions of its dense cells, reading each point's position
   * once per level it's sorted at.
   */
  build(points: GridPoints, length: number): void {
    this.clear();
    this.#length = length;
    this.#builtLength = length;
    this.#next = new Int32Array(Math.max(length, 16));
    const { x, y, group } = points;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let finite = 0;
    for (let index = 0; index < length; index++) {
      const px = x[index];
      const py = y[index];
      if (!isFiniteNumber(px) || !isFiniteNumber(py)) continue;
      finite++;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (finite === 0) return;

    const root = this.#nodes[this.#createNode(minX, maxX, minY, maxY, finite, 0)];
    const { base } = root;
    const cells = root.columns * root.rows;
    const count = this.#count;
    const mask = this.#mask;
    for (let index = 0; index < length; index++) {
      const px = x[index];
      const py = y[index];
      if (!isFiniteNumber(px) || !isFiniteNumber(py)) continue;
      const cell = base + cellOf(root, px, py);
      count[cell]++;
      mask[cell] |= group === undefined ? ALL_GROUPS : groupBit(group[index]);
    }
    const order = (this.#order = growUint32(this.#order, finite));
    const start = this.#start;
    // The tail array is the scatter cursor until the lists are linked.
    const cursor = this.#tail;
    let offset = 0;
    for (let cell = base; cell < base + cells; cell++) {
      start[cell] = offset;
      cursor[cell] = offset;
      offset += count[cell];
    }
    for (let index = 0; index < length; index++) {
      const px = x[index];
      const py = y[index];
      if (isFiniteNumber(px) && isFiniteNumber(py)) order[cursor[base + cellOf(root, px, py)]++] = index;
    }

    const queue: number[] = [];
    for (let row = 0; row < root.rows; row++) {
      for (let column = 0; column < root.columns; column++) {
        const cell = base + row * root.columns + column;
        if (count[cell] > SPLIT_THRESHOLD) {
          queue.push(
            cell,
            0,
            root.x0 + column * root.cellWidth,
            root.x0 + (column + 1) * root.cellWidth,
            root.y0 + row * root.cellHeight,
            root.y0 + (row + 1) * root.cellHeight,
          );
        } else if (count[cell] === 1) {
          this.#coincident[cell] = 1;
        }
      }
    }
    this.#refine(points, order, queue);
    for (let cell = 0; cell < this.#cellCount; cell++) this.#linkCell(order, cell);
    // The scratch holds up to one id per point: don't keep it alive between builds.
    this.#releaseScratch();
  }

  /**
   * Indexes the points appended since the last call, at `[length, end)`. O(k) for k points,
   * amortized: the grid is rebuilt once the indexed length has doubled since the last build.
   */
  append(points: GridPoints, end: number): void {
    const from = this.#length;
    if (end <= from) return;
    if (end > 2 * this.#builtLength && end >= MIN_REBUILD_LENGTH) {
      this.build(points, end);
      return;
    }
    const removed = this.#removed;
    this.#next = growInt32(this.#next, end + removed);
    if (this.#nodes.length === 0 && !this.#createRootFor(points, from, end)) {
      this.#length = end;
      return;
    }
    const { x, y, group } = points;
    const next = this.#next;
    for (let index = from; index < end; index++) {
      const id = index + removed;
      next[id] = NONE;
      const px = x[index];
      const py = y[index];
      if (!isFiniteNumber(px) || !isFiniteNumber(py)) continue;
      this.#insert(points, id, px, py, group === undefined ? ALL_GROUPS : groupBit(group[index]));
    }
    this.#length = end;
  }

  /**
   * Forgets the first `count` points, which were trimmed from the head of the arrays: the point at
   * position `count` is now at 0. O(1), except when trimmed points come to outnumber live ones: the
   * grid is then rebuilt from `points`, which must already be the trimmed arrays.
   */
  trimHead(count: number, points: GridPoints): void {
    const trimmed = Math.min(Math.max(count, 0), this.#length);
    if (trimmed === 0) return;
    this.#removed += trimmed;
    this.#length -= trimmed;
    if (this.#length === 0) this.clear();
    else if (this.#removed > this.#length) this.build(points, this.#length);
  }

  /**
   * The index of the point nearest the query position within its radius, measured in pixels, or -1
   * when there's none. Among points at the same distance, the lowest index wins, so the answer is
   * the same on every call.
   *
   * Cost: the cells within the radius of the query, pruned to those nearer than the best point
   * found so far and to those holding an allowed group, starting from the query's own cell.
   */
  nearest(points: GridPoints, query: NearestPointQuery): number {
    const { x: qx, y: qy, scaleX, scaleY, radius, accept } = query;
    const groups = query.groups ?? ALL_GROUPS;
    if (this.#nodes.length === 0 || groups === 0) return NONE;
    if (!(radius >= 0 && scaleX > 0 && scaleY > 0) || !isFiniteNumber(qx) || !isFiniteNumber(qy)) return NONE;
    if (!isFiniteNumber(scaleX) || !isFiniteNumber(scaleY) || !isFiniteNumber(radius)) return NONE;
    this.#bestIndex = NONE;
    this.#bestSquared = radius * radius;
    const mask = this.#mask;

    // The query's own cell first: it usually holds the answer, which then prunes every other cell.
    let node = this.#nodes[0];
    let home = node.base + cellOf(node, qx, qy);
    while (this.#child[home] !== NONE) {
      node = this.#nodes[this.#child[home]];
      home = node.base + cellOf(node, qx, qy);
    }
    if ((mask[home] & groups) !== 0) this.#scanLeaf(points, home, qx, qy, scaleX, scaleY, accept);

    const stack = this.#stack;
    stack.length = 0;
    stack.push(0);
    while (stack.length > 0) {
      const grid = this.#nodes[stack.pop()!];
      const reach = Math.sqrt(this.#bestSquared);
      const reachX = reach / scaleX;
      const reachY = reach / scaleY;
      const firstColumn = columnOf(grid, qx - reachX);
      const lastColumn = columnOf(grid, qx + reachX);
      const firstRow = rowOf(grid, qy - reachY);
      const lastRow = rowOf(grid, qy + reachY);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const cell = grid.base + row * grid.columns + column;
          if (cell === home || (mask[cell] & groups) === 0) continue;
          const child = this.#child[cell];
          if (child === NONE && this.#head[cell] === NONE) continue;
          if (this.#cellDistanceSquared(grid, column, row, qx, qy, scaleX, scaleY) > this.#bestSquared) continue;
          if (child !== NONE) stack.push(child);
          else this.#scanLeaf(points, cell, qx, qy, scaleX, scaleY, accept);
        }
      }
    }
    return this.#bestIndex;
  }

  /**
   * Calls `visit` with the index of every indexed point inside `box`, bounds included, in no
   * particular order, each once. For region queries such as box selection (FEAT-024).
   *
   * @param groups - The groups whose cells are read, as a mask of {@link groupBit}s: cells holding
   *   only other groups are skipped without reading their points. It only prunes, as in
   *   {@link NearestPointQuery.groups}: filter the points `visit` receives for the exact rule.
   *   Defaults to every group.
   */
  forEachInBox(points: GridPoints, box: GridBox, visit: (index: number) => void, groups: number = ALL_GROUPS): void {
    const { xMin, xMax, yMin, yMax } = box;
    if (!(xMin <= xMax && yMin <= yMax)) return;
    const { x, y } = points;
    this.#forEachInRect(box, groups, (index) => {
      const px = x[index];
      const py = y[index];
      if (px >= xMin && px <= xMax && py >= yMin && py <= yMax) visit(index);
    });
  }

  /**
   * Calls `visit` with the index of every indexed point inside `polygon`, by its even-odd rule, in
   * no particular order, each once: lasso selection (FEAT-024). Reads only the cells that overlap
   * the polygon's bounding box, and tests each of their points against the polygon's band of edges.
   *
   * @param groups - As for {@link SpatialGrid.forEachInBox}.
   */
  forEachInPolygon(
    points: GridPoints,
    polygon: PolygonTester,
    visit: (index: number) => void,
    groups: number = ALL_GROUPS,
  ): void {
    if (polygon.empty) return;
    const { x, y } = points;
    this.#forEachInRect(polygon, groups, (index) => {
      if (polygon.contains(x[index], y[index])) visit(index);
    });
  }

  /**
   * An upper bound on how many points {@link SpatialGrid.forEachInBox} or
   * {@link SpatialGrid.forEachInPolygon} would read for `rect`, the region's bounding box: the
   * points of the leaf cells it overlaps that hold one of `groups`, trimmed points included until
   * their cell is next rebuilt. O(cells overlapped), reading no point, so a caller can pick a linear
   * scan instead when a region covers much of the data.
   *
   * @param groups - As for {@link SpatialGrid.forEachInBox}.
   */
  candidatesInRect(rect: GridBox, groups: number = ALL_GROUPS): number {
    const { xMin, xMax, yMin, yMax } = rect;
    if (this.#nodes.length === 0 || groups === 0 || !(xMin <= xMax && yMin <= yMax)) return 0;
    const mask = this.#mask;
    const stack = this.#stack;
    let total = 0;
    stack.length = 0;
    stack.push(0);
    while (stack.length > 0) {
      const grid = this.#nodes[stack.pop()!];
      const firstColumn = columnOf(grid, xMin);
      const lastColumn = columnOf(grid, xMax);
      const firstRow = rowOf(grid, yMin);
      const lastRow = rowOf(grid, yMax);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const cell = grid.base + row * grid.columns + column;
          if ((mask[cell] & groups) === 0) continue;
          const child = this.#child[cell];
          if (child !== NONE) stack.push(child);
          else total += this.#count[cell];
        }
      }
    }
    return total;
  }

  /**
   * Calls `candidate` with every live point of every leaf cell that overlaps `rect` and holds one
   * of `groups`. Loops over an explicit stack, never recursion.
   */
  #forEachInRect(rect: GridBox, groups: number, candidate: (index: number) => void): void {
    const { xMin, xMax, yMin, yMax } = rect;
    if (this.#nodes.length === 0 || groups === 0 || !(xMin <= xMax && yMin <= yMax)) return;
    const removed = this.#removed;
    const next = this.#next;
    const mask = this.#mask;
    const stack = this.#stack;
    stack.length = 0;
    stack.push(0);
    while (stack.length > 0) {
      const grid = this.#nodes[stack.pop()!];
      const firstColumn = columnOf(grid, xMin);
      const lastColumn = columnOf(grid, xMax);
      const firstRow = rowOf(grid, yMin);
      const lastRow = rowOf(grid, yMax);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const cell = grid.base + row * grid.columns + column;
          if ((mask[cell] & groups) === 0) continue;
          const child = this.#child[cell];
          if (child !== NONE) {
            stack.push(child);
            continue;
          }
          for (let id = this.#head[cell]; id !== NONE; id = next[id]) {
            if (id >= removed) candidate(id - removed);
          }
        }
      }
    }
  }

  // --- Building ------------------------------------------------------------------------------

  /** Makes a grid over the extent for `points` points, with fresh cells. Returns its index. */
  #createNode(minX: number, maxX: number, minY: number, maxY: number, points: number, depth: number): number {
    const cells = Math.max(1, Math.ceil(points / TARGET_PER_CELL));
    const width = maxX - minX;
    const height = maxY - minY;
    const wide = width > 0 && isFiniteNumber(width);
    const tall = height > 0 && isFiniteNumber(height);
    let columns = 1;
    let rows = 1;
    if (wide && tall) {
      columns = clampCount(Math.round(Math.sqrt((cells * width) / height)));
      rows = clampCount(Math.ceil(cells / columns));
    } else if (wide) {
      columns = clampCount(cells);
    } else if (tall) {
      rows = clampCount(cells);
    }
    const base = this.#allocateCells(columns * rows);
    this.#nodes.push({
      x0: minX,
      y0: minY,
      cellWidth: wide ? width / columns : 0,
      cellHeight: tall ? height / rows : 0,
      invX: wide ? columns / width : 0,
      invY: tall ? rows / height : 0,
      columns,
      rows,
      base,
      depth,
    });
    return this.#nodes.length - 1;
  }

  /** Makes the root grid over the finite points at `[from, end)`. `false` when there are none. */
  #createRootFor({ x, y }: GridPoints, from: number, end: number): boolean {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let finite = 0;
    for (let index = from; index < end; index++) {
      const px = x[index];
      const py = y[index];
      if (!isFiniteNumber(px) || !isFiniteNumber(py)) continue;
      finite++;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (finite === 0) return false;
    this.#createNode(minX, maxX, minY, maxY, finite, 0);
    return true;
  }

  #allocateCells(count: number): number {
    const base = this.#cellCount;
    const needed = base + count;
    if (this.#head.length < needed) {
      const capacity = Math.max(needed, this.#head.length * 2, 16);
      const grow = (array: Int32Array) => {
        const grown = new Int32Array(capacity);
        grown.set(array);
        return grown;
      };
      this.#head = grow(this.#head);
      this.#tail = grow(this.#tail);
      this.#count = grow(this.#count);
      this.#child = grow(this.#child);
      this.#mask = grow(this.#mask);
      this.#start = grow(this.#start);
      const coincident = new Uint8Array(capacity);
      coincident.set(this.#coincident);
      this.#coincident = coincident;
    }
    this.#head.fill(NONE, base, needed);
    this.#tail.fill(NONE, base, needed);
    this.#count.fill(0, base, needed);
    this.#child.fill(NONE, base, needed);
    this.#mask.fill(0, base, needed);
    this.#start.fill(0, base, needed);
    this.#coincident.fill(0, base, needed);
    this.#cellCount = needed;
    return base;
  }

  /** Drops the grid made last, with its cells: they're the last allocated. */
  #discardLastNode(): void {
    const node = this.#nodes.pop()!;
    this.#cellCount = node.base;
  }

  #releaseScratch(): void {
    this.#order = new Uint32Array(0);
    this.#spare = new Uint32Array(0);
    this.#cells = new Uint32Array(0);
  }

  /**
   * Subdivides the cells in `queue`, flat {@link QUEUE_STRIDE} entries of cell, depth and the
   * extent its points lie in, whose points are the ids at `order[start[cell] … start[cell] +
   * count[cell])`, and then the dense cells of the grids that makes, breadth first. Each
   * subdivision is a stable counting sort of the cell's range, so every cell's ids stay ascending,
   * and reads each point's position once. Lists aren't linked here.
   */
  #refine(points: GridPoints, order: Uint32Array, queue: number[]): void {
    const { x, y, group } = points;
    const removed = this.#removed;
    for (let item = 0; item < queue.length; item += QUEUE_STRIDE) {
      const cell = queue[item];
      const depth = queue[item + 1];
      if (depth >= MAX_DEPTH) continue;
      const start = this.#start[cell];
      const end = start + this.#count[cell];
      const size = end - start;

      const grid = this.#nodes[
        this.#createNode(queue[item + 2], queue[item + 3], queue[item + 4], queue[item + 5], size, depth + 1)
      ];
      const { base } = grid;
      const cells = grid.columns * grid.rows;
      const count = this.#count;
      const mask = this.#mask;
      const cellOfPoint = (this.#cells = growUint32(this.#cells, size));
      const firstIndex = order[start] - removed;
      const firstX = x[firstIndex];
      const firstY = y[firstIndex];
      let coincident = true;
      for (let position = start; position < end; position++) {
        const index = order[position] - removed;
        const px = x[index];
        const py = y[index];
        if (coincident && (px !== firstX || py !== firstY)) coincident = false;
        const child = cellOf(grid, px, py);
        cellOfPoint[position - start] = child;
        count[base + child]++;
        mask[base + child] |= group === undefined ? ALL_GROUPS : groupBit(group[index]);
      }
      if (coincident) {
        this.#discardLastNode();
        this.#coincident[cell] = 1;
        continue;
      }

      const cursor = this.#tail;
      let offset = start;
      for (let child = base; child < base + cells; child++) {
        this.#start[child] = offset;
        cursor[child] = offset;
        offset += count[child];
      }
      const spare = (this.#spare = growUint32(this.#spare, size));
      spare.set(order.subarray(start, end));
      for (let position = 0; position < size; position++) order[cursor[base + cellOfPoint[position]]++] = spare[position];

      this.#child[cell] = this.#nodes.length - 1;
      this.#count[cell] = 0;
      for (let row = 0; row < grid.rows; row++) {
        for (let column = 0; column < grid.columns; column++) {
          const child = base + row * grid.columns + column;
          if (count[child] > SPLIT_THRESHOLD) {
            queue.push(
              child,
              depth + 1,
              grid.x0 + column * grid.cellWidth,
              grid.x0 + (column + 1) * grid.cellWidth,
              grid.y0 + row * grid.cellHeight,
              grid.y0 + (row + 1) * grid.cellHeight,
            );
          } else if (count[child] === 1) {
            this.#coincident[child] = 1;
          }
        }
      }
    }
  }

  /** Links a leaf cell's ids, `order[start … start + count)`, into its list. */
  #linkCell(order: Uint32Array, cell: number): void {
    const count = this.#count[cell];
    if (this.#child[cell] !== NONE || count === 0) {
      this.#head[cell] = NONE;
      this.#tail[cell] = NONE;
      return;
    }
    const next = this.#next;
    const start = this.#start[cell];
    let previous = order[start];
    this.#head[cell] = previous;
    for (let position = start + 1; position < start + count; position++) {
      const id = order[position];
      next[previous] = id;
      previous = id;
    }
    next[previous] = NONE;
    this.#tail[cell] = previous;
  }

  /** Adds one finite point to the leaf it falls in, subdividing the leaf if it's now too full. */
  #insert(points: GridPoints, id: number, px: number, py: number, bit: number): void {
    const mask = this.#mask;
    let grid = this.#nodes[0];
    let cell = grid.base + cellOf(grid, px, py);
    mask[cell] |= bit;
    while (this.#child[cell] !== NONE) {
      grid = this.#nodes[this.#child[cell]];
      cell = grid.base + cellOf(grid, px, py);
      mask[cell] |= bit;
    }
    const count = this.#count[cell];
    if (count === 0) {
      this.#head[cell] = id;
      this.#coincident[cell] = 1;
    } else {
      this.#next[this.#tail[cell]] = id;
      if (this.#coincident[cell] === 1) {
        // Compared with the list's first point; a trimmed one can't be read, so the flag is dropped
        // and the next subdivision, which skips trimmed points, sets it again if it still holds.
        const first = this.#head[cell] - this.#removed;
        if (first < 0 || points.x[first] !== px || points.y[first] !== py) this.#coincident[cell] = 0;
      }
    }
    this.#tail[cell] = id;
    this.#count[cell] = count + 1;
    if (this.#coincident[cell] === 0 && count + 1 > SPLIT_THRESHOLD && grid.depth < MAX_DEPTH) {
      this.#splitLeaf(points, cell, grid.depth);
    }
  }

  /**
   * Subdivides a leaf that grew too full: gathers its live ids, dropping trimmed ones, and refines
   * them over their own extent as a build does. O(points in the leaf).
   */
  #splitLeaf(points: GridPoints, cell: number, depth: number): void {
    const { x, y } = points;
    const removed = this.#removed;
    const next = this.#next;
    const order = (this.#order = growUint32(this.#order, this.#count[cell]));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let live = 0;
    for (let id = this.#head[cell]; id !== NONE; id = next[id]) {
      if (id < removed) continue;
      order[live++] = id;
      const px = x[id - removed];
      const py = y[id - removed];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    this.#start[cell] = 0;
    this.#count[cell] = live;
    this.#coincident[cell] = live === 1 || (live > 1 && minX === maxX && minY === maxY) ? 1 : 0;
    const firstNewCell = this.#cellCount;
    if (live > SPLIT_THRESHOLD && this.#coincident[cell] === 0) {
      this.#refine(points, order, [cell, depth, minX, maxX, minY, maxY]);
    }
    this.#linkCell(order, cell);
    for (let created = firstNewCell; created < this.#cellCount; created++) this.#linkCell(order, created);
  }

  // --- Querying ------------------------------------------------------------------------------

  /**
   * The smallest squared pixel distance from the query to a cell. Edge cells reach to infinity, as
   * they hold the points beyond the grid; a small slack keeps rounding from pruning a point on a
   * cell's boundary.
   */
  #cellDistanceSquared(
    grid: GridNode,
    column: number,
    row: number,
    qx: number,
    qy: number,
    scaleX: number,
    scaleY: number,
  ): number {
    let dx = 0;
    if (column > 0 && qx < grid.x0 + column * grid.cellWidth) dx = grid.x0 + column * grid.cellWidth - qx;
    else if (column < grid.columns - 1 && qx > grid.x0 + (column + 1) * grid.cellWidth) {
      dx = qx - (grid.x0 + (column + 1) * grid.cellWidth);
    }
    let dy = 0;
    if (row > 0 && qy < grid.y0 + row * grid.cellHeight) dy = grid.y0 + row * grid.cellHeight - qy;
    else if (row < grid.rows - 1 && qy > grid.y0 + (row + 1) * grid.cellHeight) {
      dy = qy - (grid.y0 + (row + 1) * grid.cellHeight);
    }
    dx = Math.max(0, dx - grid.cellWidth * 1e-6) * scaleX;
    dy = Math.max(0, dy - grid.cellHeight * 1e-6) * scaleY;
    return dx * dx + dy * dy;
  }

  /** Whether a point at `squared` pixels, of this index, beats the best so far. */
  #beats(squared: number, index: number): boolean {
    if (this.#bestIndex === NONE) return squared <= this.#bestSquared;
    return squared < this.#bestSquared || (squared === this.#bestSquared && index < this.#bestIndex);
  }

  #scanLeaf(
    { x, y }: GridPoints,
    cell: number,
    qx: number,
    qy: number,
    scaleX: number,
    scaleY: number,
    accept: ((index: number) => boolean) | undefined,
  ): void {
    const removed = this.#removed;
    const next = this.#next;
    const coincident = this.#coincident[cell] === 1;
    for (let id = this.#head[cell]; id !== NONE; id = next[id]) {
      if (id < removed) continue;
      const index = id - removed;
      const dx = (x[index] - qx) * scaleX;
      const dy = (y[index] - qy) * scaleY;
      const squared = dx * dx + dy * dy;
      if (!this.#beats(squared, index)) {
        // Every live point of a coincident leaf is at this distance, with a higher index.
        if (coincident) return;
        continue;
      }
      if (accept !== undefined && !accept(index)) continue;
      this.#bestSquared = squared;
      this.#bestIndex = index;
      // Later points of a coincident leaf are at the same distance, with higher indices.
      if (coincident) return;
    }
  }
}
