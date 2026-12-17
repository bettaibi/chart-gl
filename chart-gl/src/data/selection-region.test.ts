import { describe, expect, it } from 'vitest';

import { ALL_GROUPS, hiddenCategoryTable, prepareRegion, visibleGroupMask, type RegionShape } from './selection-region.js';
import { groupBit } from './spatial-grid.js';

describe('prepareRegion', () => {
  it('keeps a box as its bounds', () => {
    const prepared = prepareRegion({ shape: 'box', xMin: 1, xMax: 4, yMin: -2, yMax: 3 });

    expect(prepared?.box).toEqual({ xMin: 1, xMax: 4, yMin: -2, yMax: 3 });
    expect(prepared?.polygon).toBeUndefined();
  });

  it('prepares a lasso as a polygon tested by the even-odd rule', () => {
    const prepared = prepareRegion({
      shape: 'lasso',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
    });

    expect(prepared?.box).toBeUndefined();
    expect(prepared?.polygon?.contains(5, 5)).toBe(true);
    expect(prepared?.polygon?.contains(15, 5)).toBe(false);
  });

  it('selects nothing for a lasso of fewer than three vertices', () => {
    const prepared = prepareRegion({ shape: 'lasso', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });

    expect(prepared?.polygon?.empty).toBe(true);
  });

  it('returns undefined for an unknown shape or a lasso without a vertex array', () => {
    expect(prepareRegion({ shape: 'circle' } as unknown as RegionShape)).toBeUndefined();
    expect(prepareRegion({ shape: 'lasso', points: null } as unknown as RegionShape)).toBeUndefined();
  });
});

describe('visibleGroupMask', () => {
  it('keeps every group with nothing hidden', () => {
    expect(visibleGroupMask([])).toBe(ALL_GROUPS);
  });

  it('clears the bits of hidden categories below 31', () => {
    const mask = visibleGroupMask([2, 5]);

    expect(mask & groupBit(2)).toBe(0);
    expect(mask & groupBit(5)).toBe(0);
    expect(mask & groupBit(3)).not.toBe(0);
  });

  it('keeps the shared bit while categories from 31 up are hidden', () => {
    const mask = visibleGroupMask([31, 40]);

    expect(mask & groupBit(31)).not.toBe(0);
    expect(mask).toBe(ALL_GROUPS);
  });
});

describe('hiddenCategoryTable', () => {
  it('flags each hidden category, in any order', () => {
    const table = hiddenCategoryTable([4, 1]);

    expect(Array.from(table)).toEqual([0, 1, 0, 0, 1]);
  });

  it('is empty with nothing hidden, so every category is visible', () => {
    expect(hiddenCategoryTable([])).toHaveLength(0);
  });
});
