// Polygon geometry for lasso selection (FEAT-024): point-in-polygon tests fast enough to run once
// per point of a ten-million-point cloud, and clipping a polygon to a rectangle. No DOM, no WebGL
// (Architecture §7), so the point charts and the selection plugin can all use it.
//
// Inclusion follows the even-odd rule: a point is inside when a horizontal ray from it crosses the
// outline an odd number of times, so the loops of a self-intersecting lasso alternate.
//
// Speed: the polygon's edges are bucketed into horizontal bands over its bounding box, so a test
// reads only the edges of the point's band, a handful for a hand-drawn lasso, instead of every edge.
// Memory is bounded: the band count shrinks until the bucket lists fit a budget proportional to the
// vertex count. Loops only, no recursion and no spread arguments (Architecture §11).

/** The most bands a polygon is split into. */
const MAX_BANDS = 1024;
/** The bucket entries allowed beyond this many per vertex, before the band count is halved. */
const ENTRIES_PER_VERTEX = 8;
/** Bucket entries always allowed, whatever the vertex count. */
const MIN_ENTRY_BUDGET = 1 << 16;

function isFiniteNumber(value: number): boolean {
  return value - value === 0;
}

/**
 * A polygon prepared for many point-in-polygon tests under the even-odd rule. Building it costs
 * O(vertices × bands spanned) time and memory, bounded by a budget of about eight entries per
 * vertex; each test then costs the edges of one band.
 *
 * A polygon with fewer than three vertices, or with a non-finite coordinate, contains nothing.
 */
export class PolygonTester {
  /** The bounding box. Empty (`xMin > xMax`) for a polygon that contains nothing. */
  readonly xMin: number = Infinity;
  readonly xMax: number = -Infinity;
  readonly yMin: number = Infinity;
  readonly yMax: number = -Infinity;
  /** Vertex coordinates, `x0, y0, x1, y1, …`. Edge `i` runs from vertex `i` to vertex `i + 1`, wrapping. */
  readonly #xy: Float64Array;
  readonly #vertices: number;
  #bands = 1;
  /** Bands per data unit of y. */
  #bandScale = 0;
  /** Band `b`'s edges are `#entries[#bandStart[b] … #bandStart[b + 1])`. */
  #bandStart = new Int32Array(2);
  #entries = new Int32Array(0);

  /**
   * @param vertices - The polygon's vertices as `x0, y0, x1, y1, …`, in order. The last vertex
   *   connects back to the first. Read once; the tester keeps its own copy.
   */
  constructor(vertices: ArrayLike<number>) {
    const count = Math.floor(vertices.length / 2);
    const xy = new Float64Array(count * 2);
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    let finite = true;
    for (let index = 0; index < count * 2; index += 2) {
      const x = vertices[index];
      const y = vertices[index + 1];
      if (!isFiniteNumber(x) || !isFiniteNumber(y)) finite = false;
      xy[index] = x;
      xy[index + 1] = y;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
    this.#xy = xy;
    if (count < 3 || !finite) {
      this.#vertices = 0;
      return;
    }
    this.#vertices = count;
    this.xMin = xMin;
    this.xMax = xMax;
    this.yMin = yMin;
    this.yMax = yMax;
    this.#bucket();
  }

  /** Whether the polygon contains nothing. */
  get empty(): boolean {
    return this.#vertices === 0;
  }

  /** Whether `(x, y)` is inside the polygon, by the even-odd rule. */
  contains(x: number, y: number): boolean {
    if (!(x >= this.xMin && x <= this.xMax && y >= this.yMin && y <= this.yMax)) return false;
    const band = this.#bandOf(y);
    const xy = this.#xy;
    const entries = this.#entries;
    const last = this.#vertices - 1;
    let inside = false;
    for (let entry = this.#bandStart[band]; entry < this.#bandStart[band + 1]; entry++) {
      const edge = entries[entry];
      const from = edge * 2;
      const to = edge === last ? 0 : from + 2;
      const y1 = xy[from + 1];
      const y2 = xy[to + 1];
      // Half-open in y, so a ray through a vertex counts the two edges meeting there once.
      if (y1 > y !== y2 > y) {
        const x1 = xy[from];
        const crossing = x1 + ((y - y1) * (xy[to] - x1)) / (y2 - y1);
        if (x < crossing) inside = !inside;
      }
    }
    return inside;
  }

  #bandOf(y: number): number {
    const band = Math.floor((y - this.yMin) * this.#bandScale);
    return band >= this.#bands ? this.#bands - 1 : band > 0 ? band : 0;
  }

  /** Buckets every edge into the bands its y extent overlaps. */
  #bucket(): void {
    const vertices = this.#vertices;
    const height = this.yMax - this.yMin;
    const budget = Math.max(MIN_ENTRY_BUDGET, vertices * ENTRIES_PER_VERTEX);
    let bands = height > 0 ? Math.min(MAX_BANDS, Math.max(1, vertices)) : 1;
    // Long edges span many bands: halve the band count until the entries fit the budget.
    for (;;) {
      this.#bands = bands;
      this.#bandScale = height > 0 ? bands / height : 0;
      if (bands === 1 || this.#countEntries() <= budget) break;
      bands = Math.max(1, bands >> 1);
    }
    const start = new Int32Array(bands + 1);
    const xy = this.#xy;
    const last = vertices - 1;
    for (let edge = 0; edge < vertices; edge++) {
      const [low, high] = this.#edgeBands(xy[edge * 2 + 1], xy[(edge === last ? 0 : edge + 1) * 2 + 1]);
      for (let band = low; band <= high; band++) start[band + 1]++;
    }
    for (let band = 0; band < bands; band++) start[band + 1] += start[band];
    const entries = new Int32Array(start[bands]);
    const cursor = start.slice(0, bands);
    for (let edge = 0; edge < vertices; edge++) {
      const [low, high] = this.#edgeBands(xy[edge * 2 + 1], xy[(edge === last ? 0 : edge + 1) * 2 + 1]);
      for (let band = low; band <= high; band++) entries[cursor[band]++] = edge;
    }
    this.#bandStart = start;
    this.#entries = entries;
  }

  /** How many bucket entries the current band count needs. */
  #countEntries(): number {
    const xy = this.#xy;
    const last = this.#vertices - 1;
    let total = 0;
    for (let edge = 0; edge < this.#vertices; edge++) {
      const [low, high] = this.#edgeBands(xy[edge * 2 + 1], xy[(edge === last ? 0 : edge + 1) * 2 + 1]);
      total += high - low + 1;
    }
    return total;
  }

  #edgeBands(y1: number, y2: number): [number, number] {
    return y1 < y2 ? [this.#bandOf(y1), this.#bandOf(y2)] : [this.#bandOf(y2), this.#bandOf(y1)];
  }
}

/** An axis-aligned rectangle, its bounds included. */
export interface ClipRect {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/**
 * Clips a polygon to a rectangle (Sutherland–Hodgman), so a lasso drawn partly outside the plot
 * area selects only inside it. A concave polygon may come back with edges running along the
 * rectangle's border, which add no area under the even-odd rule.
 *
 * @param vertices - The polygon as `x0, y0, x1, y1, …`; the last vertex connects to the first.
 * @returns The clipped polygon in the same layout: empty when nothing of it is inside.
 */
export function clipPolygonToRect(vertices: ArrayLike<number>, rect: ClipRect): Float64Array {
  let input = Float64Array.from({ length: Math.floor(vertices.length / 2) * 2 }, (_, index) => vertices[index]);
  // Each pass keeps the part on the inner side of one edge: left, right, bottom, top.
  for (let side = 0; side < 4 && input.length >= 6; side++) {
    const axis = side < 2 ? 0 : 1;
    const bound = side === 0 ? rect.xMin : side === 1 ? rect.xMax : side === 2 ? rect.yMin : rect.yMax;
    const keepAbove = side === 0 || side === 2;
    const inside = (at: number): boolean => (keepAbove ? input[at + axis] >= bound : input[at + axis] <= bound);
    // At most one extra vertex per edge.
    const output = new Float64Array(input.length * 2);
    let written = 0;
    const count = input.length / 2;
    for (let vertex = 0; vertex < count; vertex++) {
      const current = vertex * 2;
      const previous = (vertex === 0 ? count - 1 : vertex - 1) * 2;
      const currentIn = inside(current);
      const previousIn = inside(previous);
      if (currentIn !== previousIn) {
        // Where the edge from previous to current crosses the bound.
        const t = (bound - input[previous + axis]) / (input[current + axis] - input[previous + axis]);
        output[written++] = input[previous] + t * (input[current] - input[previous]);
        output[written++] = input[previous + 1] + t * (input[current + 1] - input[previous + 1]);
        if (axis === 0) output[written - 2] = bound;
        else output[written - 1] = bound;
      }
      if (currentIn) {
        output[written++] = input[current];
        output[written++] = input[current + 1];
      }
    }
    input = output.slice(0, written);
  }
  return input.length >= 6 ? input : new Float64Array(0);
}
