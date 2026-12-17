import { describe, expect, it } from 'vitest';

import { layoutPie, pieSliceAt, pieValue, type PieLayout } from './pie-layout.js';

const TURN = 2 * Math.PI;
const everything = () => true;

/** Each slice's angular width as a share of the turn. */
const shares = (layout: PieLayout) => layout.slices.map((slice) => (slice.endAngle - slice.startAngle) / TURN);

/** Whether any number anywhere in the layout is NaN or infinite. */
const hasNonFinite = (layout: PieLayout) =>
  !Number.isFinite(layout.total) ||
  layout.slices.some((slice) =>
    [slice.value, slice.startAngle, slice.endAngle, slice.padAngle, slice.fraction].some((value) => !Number.isFinite(value)),
  );

describe('layoutPie', () => {
  it('gives each value its share of the turn, in input order, clockwise from 0', () => {
    const layout = layoutPie([50, 30, 20], everything);

    expect(layout.total).toBe(100);
    expect(shares(layout)[0]).toBeCloseTo(0.5, 12);
    expect(shares(layout)[1]).toBeCloseTo(0.3, 12);
    expect(shares(layout)[2]).toBeCloseTo(0.2, 12);
    expect(layout.slices.map((slice) => slice.fraction)).toEqual([0.5, 0.3, 0.2]);
    expect(layout.slices[0].startAngle).toBe(0);
    expect(layout.slices[1].startAngle).toBeCloseTo(layout.slices[0].endAngle, 12);
    expect(layout.slices[2].endAngle).toBe(TURN);
  });

  it('keeps input order rather than sorting by value', () => {
    const layout = layoutPie([10, 90], everything);

    expect(shares(layout)[0]).toBeCloseTo(0.1, 12);
    expect(layout.slices[0].startAngle).toBe(0);
    expect(layout.slices[1].endAngle).toBe(TURN);
  });

  it('draws a single value as the full turn', () => {
    const layout = layoutPie([7], everything, 0.1);

    expect(layout.slices[0]).toMatchObject({ startAngle: 0, endAngle: TURN, padAngle: 0, fraction: 1, drawn: true });
  });

  it('leaves hidden slices out of the total, and the rest fill the turn', () => {
    const layout = layoutPie([50, 30, 20], (index) => index !== 0);

    expect(layout.total).toBe(50);
    expect(layout.slices[0]).toMatchObject({ drawn: false, fraction: 0, startAngle: 0, endAngle: 0 });
    expect(layout.slices[1].fraction).toBeCloseTo(0.6, 12);
    expect(layout.slices[2].fraction).toBeCloseTo(0.4, 12);
    expect(layout.slices[1].startAngle).toBe(0);
    expect(layout.slices[2].endAngle).toBe(TURN);
  });

  it('treats zero, negative and non-finite values as zero-width slices without NaN', () => {
    const layout = layoutPie([0, 40, -5, Number.NaN, Infinity, -Infinity, 60], everything);

    expect(hasNonFinite(layout)).toBe(false);
    expect(layout.total).toBe(100);
    expect(layout.slices.map((slice) => slice.drawn)).toEqual([false, true, false, false, false, false, true]);
    expect(layout.slices.map((slice) => slice.value)).toEqual([0, 40, 0, 0, 0, 0, 60]);
    expect(layout.slices[1].fraction).toBeCloseTo(0.4, 12);
    // Undrawn slices sit, without width, where the drawn slice before them ends.
    expect(layout.slices[2].startAngle).toBe(layout.slices[1].endAngle);
    expect(layout.slices[2].endAngle).toBe(layout.slices[1].endAngle);
  });

  it('draws nothing, without NaN, when the total is zero, every slice is hidden, or there are none', () => {
    for (const layout of [
      layoutPie([0, 0, -1], everything),
      layoutPie([1, 2], () => false),
      layoutPie([], everything),
      layoutPie([Number.NaN, Infinity], everything, 0.2),
    ]) {
      expect(hasNonFinite(layout)).toBe(false);
      expect(layout.total).toBe(0);
      expect(layout.slices.every((slice) => !slice.drawn && slice.startAngle === slice.endAngle)).toBe(true);
    }
  });

  it('pads between drawn slices only, and keeps proportions of the space left', () => {
    const pad = 0.05;
    const layout = layoutPie([50, 0, 30, 20], everything, pad);
    const drawn = layout.slices.filter((slice) => slice.drawn);

    expect(drawn.map((slice) => slice.padAngle)).toEqual([pad, pad, pad]);
    expect(layout.slices[1].padAngle).toBe(0);
    // d3 gives each drawn slice its value's share of the turn minus the padding, plus one pad.
    const free = TURN - 3 * pad;
    expect(drawn[0].endAngle - drawn[0].startAngle).toBeCloseTo(0.5 * free + pad, 12);
    expect(drawn[1].endAngle - drawn[1].startAngle).toBeCloseTo(0.3 * free + pad, 12);
    expect(drawn[2].endAngle).toBe(TURN);
  });

  it('ignores a pad angle that is negative or not finite', () => {
    expect(layoutPie([1, 1], everything, -1).slices[0].padAngle).toBe(0);
    expect(layoutPie([1, 1], everything, Number.NaN).slices[0].padAngle).toBe(0);
  });

  it('reads typed arrays as well as arrays', () => {
    expect(layoutPie(new Float64Array([1, 3]), everything).slices[1].fraction).toBe(0.75);
  });
});

describe('pieValue', () => {
  it('keeps finite positive values and turns everything else into 0', () => {
    expect([2.5, 0, -1, Number.NaN, Infinity, -Infinity].map(pieValue)).toEqual([2.5, 0, 0, 0, 0, 0]);
  });
});

describe('pieSliceAt', () => {
  const layout = layoutPie([50, 0, 30, 20], everything);

  it('finds the drawn slice covering an angle', () => {
    expect(pieSliceAt(layout, 0)?.index).toBe(0);
    expect(pieSliceAt(layout, 0.25 * TURN)?.index).toBe(0);
    expect(pieSliceAt(layout, 0.51 * TURN)?.index).toBe(2);
    expect(pieSliceAt(layout, 0.79 * TURN)?.index).toBe(2);
    expect(pieSliceAt(layout, 0.81 * TURN)?.index).toBe(3);
    expect(pieSliceAt(layout, TURN - 1e-12)?.index).toBe(3);
  });

  it('wraps angles outside [0, 2π)', () => {
    expect(pieSliceAt(layout, TURN)?.index).toBe(0);
    expect(pieSliceAt(layout, -0.1 * TURN)?.index).toBe(3);
    expect(pieSliceAt(layout, 3.25 * TURN)?.index).toBe(0);
  });

  it('never returns an undrawn slice, and nothing for a non-finite angle', () => {
    expect(pieSliceAt(layoutPie([0, 0], everything), 1)).toBeUndefined();
    expect(pieSliceAt(layoutPie([1, 2], () => false), 1)).toBeUndefined();
    expect(pieSliceAt(layout, Number.NaN)).toBeUndefined();
  });
});
