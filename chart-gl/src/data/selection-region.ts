// Region selection helpers the point charts share (FEAT-024): a box or lasso region turned into what
// a `ColumnsPointIndex` queries, and the per-category filters that leave hidden categories out of a
// query. No DOM, no WebGL (Architecture §7): chart types import it as a package-internal module.
import { PolygonTester } from './polygon.js';
import { groupBit, type GridBox } from './spatial-grid.js';

/**
 * A box in data space, bounds included: the shape of the core's `BoxRegion`, restated here because
 * `data/` can't import `core/` (Architecture §7).
 */
export interface BoxRegionShape {
  readonly shape: 'box';
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** A closed polygon in data space: the shape of the core's `LassoRegion`. */
export interface LassoRegionShape {
  readonly shape: 'lasso';
  readonly points: readonly { readonly x: number; readonly y: number }[];
}

/** A selection region: a box or a lasso. */
export type RegionShape = BoxRegionShape | LassoRegionShape;

/** A region ready for {@link ColumnsPointIndex.selectInRegion}: a box, or a prepared polygon. */
export type PreparedRegion =
  | { readonly box: GridBox; readonly polygon?: undefined }
  | { readonly box?: undefined; readonly polygon: PolygonTester };

/**
 * Prepares a region for many point queries: a box as it is, a lasso as a {@link PolygonTester} built
 * once and shared by every series' query.
 *
 * @returns `undefined` for anything that isn't a box or a lasso with an array of vertices, which
 *   selects nothing.
 */
export function prepareRegion(region: RegionShape): PreparedRegion | undefined {
  if (region.shape === 'box') {
    return { box: { xMin: region.xMin, xMax: region.xMax, yMin: region.yMin, yMax: region.yMax } };
  }
  if (region.shape === 'lasso' && Array.isArray(region.points)) {
    const { points } = region;
    const xy = new Float64Array(points.length * 2);
    for (let vertex = 0; vertex < points.length; vertex++) {
      xy[vertex * 2] = points[vertex].x;
      xy[vertex * 2 + 1] = points[vertex].y;
    }
    return { polygon: new PolygonTester(xy) };
  }
  return undefined;
}

/** Every group bit set: a query that skips no cell. */
export const ALL_GROUPS = -1;

/**
 * The group mask of the categories `hidden` leaves visible, for skipping hidden categories' grid
 * cells (`NearestPointQuery.groups`). Categories from 31 up share one bit, which stays set while
 * any of them may be visible, so pair the mask with an exact per-point test.
 */
export function visibleGroupMask(hidden: readonly number[]): number {
  let groups = ALL_GROUPS;
  for (const category of hidden) if (category >= 0 && category < 31) groups &= ~groupBit(category);
  return groups;
}

/**
 * Every hidden category's flag, by category: `table[c]` is 1 when category `c` is hidden, and a
 * category at or beyond the table's length is visible. A lookup per point, cheaper than a set.
 *
 * @param hidden - The hidden categories: non-negative integers, in any order.
 */
export function hiddenCategoryTable(hidden: readonly number[]): Uint8Array {
  let highest = -1;
  for (const category of hidden) if (category > highest) highest = category;
  const table = new Uint8Array(highest + 1);
  for (const category of hidden) if (category >= 0) table[category] = 1;
  return table;
}
