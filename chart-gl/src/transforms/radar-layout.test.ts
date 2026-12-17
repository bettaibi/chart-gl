import { describe, expect, it } from 'vitest';

import {
  RADAR_FALLBACK_MAXIMUM,
  matchRadarSeries,
  radarAngles,
  radarLabelKeys,
  radarMaximum,
  radarRingValues,
  radarValue,
} from './radar-layout.js';

const records = (entries: readonly (readonly [string, number])[]) => entries.map(([label, value]) => ({ label, value }));

describe('radarLabelKeys', () => {
  it('keys each label by its occurrence, so repeated labels stay apart', () => {
    expect(radarLabelKeys(['Speed', 'Cost', 'Speed'])).toEqual(['0:Speed', '0:Cost', '1:Speed']);
    expect(radarLabelKeys([])).toEqual([]);
  });
});

describe('radarValue', () => {
  it('keeps finite values of at least 0 and draws everything else at 0', () => {
    expect([2.5, 0, -1, Number.NaN, Infinity, -Infinity].map(radarValue)).toEqual([2.5, 0, 0, 0, 0, 0]);
  });
});

describe('matchRadarSeries', () => {
  const dimensions = radarLabelKeys(['Speed', 'Cost', 'Quality']);

  it('takes values in the dimensions’ order, whatever the series’ own order', () => {
    const matched = matchRadarSeries(dimensions, records([['Quality', 3], ['Speed', 1], ['Cost', 2]]));

    expect(matched.values).toEqual([1, 2, 3]);
    expect(matched.recordIndices).toEqual([1, 2, 0]);
    expect(matched.hoverable).toEqual([true, true, true]);
  });

  it('draws a missing dimension at 0, not hoverable, and ignores labels that aren’t dimensions', () => {
    const matched = matchRadarSeries(dimensions, records([['Speed', 4], ['Extra', 99]]));

    expect(matched.values).toEqual([4, 0, 0]);
    expect(matched.recordIndices).toEqual([0, -1, -1]);
    expect(matched.hoverable).toEqual([true, false, false]);
  });

  it('draws negative and non-finite values at 0, not hoverable, without NaN', () => {
    const matched = matchRadarSeries(
      radarLabelKeys(['a', 'b', 'c', 'd', 'e']),
      records([['a', -3], ['b', Number.NaN], ['c', Infinity], ['d', -Infinity], ['e', 0]]),
    );

    expect(matched.values).toEqual([0, 0, 0, 0, 0]);
    expect(matched.values.every(Number.isFinite)).toBe(true);
    // A real 0 is a value: it's hoverable at the centre.
    expect(matched.hoverable).toEqual([false, false, false, false, true]);
  });

  it('matches repeated labels by occurrence', () => {
    const matched = matchRadarSeries(radarLabelKeys(['x', 'y', 'x']), records([['x', 1], ['x', 3], ['y', 2]]));

    expect(matched.values).toEqual([1, 2, 3]);
    expect(matched.recordIndices).toEqual([0, 2, 1]);
  });

  it('returns nothing for no dimensions', () => {
    expect(matchRadarSeries([], records([['a', 1]]))).toEqual({ recordIndices: [], values: [], hoverable: [] });
  });
});

describe('radarMaximum', () => {
  const series = (values: number[]) => ({ values, recordIndices: values.map((_, index) => index), hoverable: values.map(() => true) });

  it('is the largest value across the series', () => {
    expect(radarMaximum([series([1, 5, 2]), series([7, 0, 3])])).toBe(7);
  });

  it('falls back to a non-zero maximum when nothing is above 0', () => {
    expect(radarMaximum([])).toBe(RADAR_FALLBACK_MAXIMUM);
    expect(radarMaximum([series([0, 0]), series([])])).toBe(RADAR_FALLBACK_MAXIMUM);
  });

  it('uses a fixed maximum when given one, ignoring the data', () => {
    expect(radarMaximum([series([1, 500])], 100)).toBe(100);
    expect(radarMaximum([], 0.5)).toBe(0.5);
  });

  it('ignores a fixed maximum that isn’t finite and above 0', () => {
    expect(radarMaximum([series([4])], 0)).toBe(4);
    expect(radarMaximum([series([4])], Number.NaN)).toBe(4);
    expect(radarMaximum([series([4])], -1)).toBe(4);
  });
});

describe('radarRingValues', () => {
  it('puts rings at d3’s ticks and always ends on the maximum', () => {
    expect(radarRingValues(0, 100, 5)).toEqual([20, 40, 60, 80, 100]);
    expect(radarRingValues(0, 87, 5)).toEqual([20, 40, 60, 80, 87]);
    expect(radarRingValues(0, 1, 4)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
  });

  it('never puts a ring at the lower bound, and works for a lower bound above 0', () => {
    expect(radarRingValues(20, 80, 3)).toEqual([40, 60, 80]);
  });

  it('draws only the outer ring for a count that isn’t positive', () => {
    expect(radarRingValues(0, 10, 0)).toEqual([10]);
  });

  it('draws nothing for a domain that isn’t finite and increasing', () => {
    expect(radarRingValues(0, 0, 5)).toEqual([]);
    expect(radarRingValues(5, 1, 5)).toEqual([]);
    expect(radarRingValues(0, Number.NaN, 5)).toEqual([]);
    expect(radarRingValues(0, Infinity, 5)).toEqual([]);
  });
});

describe('radarAngles', () => {
  it('spaces spokes evenly, clockwise from 12 o’clock', () => {
    const angles = radarAngles(4);

    expect(angles).toEqual([0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]);
  });

  it('handles one, two and no spokes', () => {
    expect(radarAngles(1)).toEqual([0]);
    expect(radarAngles(2)).toEqual([0, Math.PI]);
    expect(radarAngles(0)).toEqual([]);
  });
});
