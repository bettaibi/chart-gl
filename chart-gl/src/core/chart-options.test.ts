import { describe, expect, it } from 'vitest';

import { checkBackground, checkPixelRatio, computeLayout, DEFAULT_PADDING, resolvePadding } from './chart-options.js';

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

describe('chart options', () => {
  it('defaults the padding to time-chart values: top 10, right 10, bottom 20, left 45', () => {
    expect(resolvePadding(undefined)).toEqual({ top: 10, right: 10, bottom: 20, left: 45 });
    expect(DEFAULT_PADDING).toEqual({ top: 10, right: 10, bottom: 20, left: 45 });
  });

  it('applies one number to every side, and fills missing sides from the defaults', () => {
    expect(resolvePadding(30)).toEqual({ top: 30, right: 30, bottom: 30, left: 30 });
    expect(resolvePadding({ right: 0 })).toEqual({ top: 10, right: 0, bottom: 20, left: 45 });
  });

  it.each([-1, Number.NaN, Infinity, { left: -2 }, { top: '5' as never }, 'wide' as never, null as never])(
    'rejects the padding %s',
    (padding) => {
      expect(() => resolvePadding(padding)).toThrow(INVALID_DATA);
    },
  );

  it('keeps an unset background for the theme and rejects a non-string', () => {
    expect(checkBackground(undefined)).toBeUndefined();
    expect(checkBackground('#fff')).toBe('#fff');
    expect(() => checkBackground(1 as never)).toThrow(INVALID_DATA);
  });

  it('accepts a finite pixel ratio above 0, keeping undefined for the display ratio', () => {
    expect(checkPixelRatio(undefined)).toBeUndefined();
    expect(checkPixelRatio(1.5)).toBe(1.5);
    for (const ratio of [0, -1, Number.NaN, Infinity]) expect(() => checkPixelRatio(ratio)).toThrow(INVALID_DATA);
  });

  it('computes the plot area as the host box minus the padding, never negative', () => {
    expect(computeLayout(600, 400, DEFAULT_PADDING, 2)).toEqual({
      width: 600,
      height: 400,
      pixelRatio: 2,
      padding: DEFAULT_PADDING,
      plotArea: { left: 45, top: 10, width: 545, height: 370 },
    });
    expect(computeLayout(0, 0, DEFAULT_PADDING, 1).plotArea).toEqual({ left: 45, top: 10, width: 0, height: 0 });
  });
});
