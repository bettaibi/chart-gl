// The pie layout (FEAT-028): records' values → one angular slice per record, laid out with
// d3-shape's `pie` (Architecture §8, chart types table). Pure: no DOM, no store. Slices follow the
// records' order, clockwise from 12 o'clock, over one full turn (FEAT-028 §20, decided: fixed).
//
// Values that can't be a share of a whole, zero, negative, NaN and ±Infinity, count as 0: their
// slices have no width, are never hit and never reach d3 (FEAT-028 §20, decided). d3's own `pie`
// already treats values ≤ 0 as zero-width, but an infinite value would make every angle NaN.
import { pie } from 'd3-shape';

/** One full turn, in radians. */
const FULL_TURN = 2 * Math.PI;

/** One record's slice in a {@link PieLayout}. */
export interface PieSlice {
  /** The record's position in the input, which keys its slice. */
  readonly index: number;
  /** The value the slice is sized by: the record's if it's finite and positive, otherwise 0. */
  readonly value: number;
  /**
   * Where the slice starts and ends, in radians clockwise from 12 o'clock, from 0 to 2π. A slice
   * that isn't drawn, hidden or with a value of 0, has `startAngle === endAngle`, at the end of
   * the drawn slice before it.
   */
  readonly startAngle: number;
  readonly endAngle: number;
  /** The gap the slice gives up on its two sides together, in radians, as d3-shape's `arc` reads it. */
  readonly padAngle: number;
  /** The slice's share of the drawn total, from 0 to 1: 0 for a slice that isn't drawn. */
  readonly fraction: number;
  /** Whether the slice is drawn: visible, with a value above 0, in a pie whose total is above 0. */
  readonly drawn: boolean;
}

/** The slices of a pie, from {@link layoutPie}. */
export interface PieLayout {
  /** The sum of the visible slices' values, each counted as {@link PieSlice.value}. */
  readonly total: number;
  /** One slice per input value, in input order. */
  readonly slices: readonly PieSlice[];
}

/** A record's value as a share of a whole: itself if finite and positive, otherwise 0. */
export function pieValue(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Lays out a pie: one slice per value, in order, clockwise from 12 o'clock, each spanning its
 * share of the visible total. Hidden slices and values that are zero, negative or not finite get
 * no width, and the drawn slices fill the whole turn. With no visible value above 0, nothing is
 * drawn and every slice has no width. Never produces NaN.
 *
 * @param values - The records' values, in display order.
 * @param isVisible - Whether the slice at an index is shown. Hidden slices leave the total.
 * @param padAngle - The gap between neighbouring drawn slices, in radians, as d3-shape's
 *   `pie.padAngle` takes it: it's capped at 2π divided by the number of drawn slices. A pie of a
 *   single drawn slice has no gap, so it stays a full circle.
 */
export function layoutPie(
  values: ArrayLike<number>,
  isVisible: (index: number) => boolean,
  padAngle = 0,
): PieLayout {
  const drawnIndices: number[] = [];
  const drawnValues: number[] = [];
  let total = 0;
  for (let index = 0; index < values.length; index++) {
    if (!isVisible(index)) continue;
    const value = pieValue(values[index]);
    total += value;
    if (value > 0) {
      drawnIndices.push(index);
      drawnValues.push(value);
    }
  }

  // Only drawn slices go through d3: a zero-width slice would still take its share of the padding.
  const gap = drawnValues.length > 1 && Number.isFinite(padAngle) && padAngle > 0 ? padAngle : 0;
  const arcs = pie<number>()
    .sort(null)
    .value((value) => value)
    .startAngle(0)
    .endAngle(FULL_TURN)
    .padAngle(gap)(drawnValues);

  const slices: PieSlice[] = [];
  let next = 0;
  let angle = 0;
  for (let index = 0; index < values.length; index++) {
    const value = pieValue(values[index]);
    if (next < drawnIndices.length && drawnIndices[next] === index) {
      const arc = arcs[next];
      next++;
      // d3 adds the angles up one by one; the last slice ends exactly at a full turn, so rounding
      // never leaves a sliver at 12 o'clock that no slice covers.
      const endAngle = next === drawnIndices.length ? FULL_TURN : arc.endAngle;
      slices.push({
        index,
        value,
        startAngle: arc.startAngle,
        endAngle,
        padAngle: arc.padAngle,
        fraction: value / total,
        drawn: true,
      });
      angle = endAngle;
    } else {
      slices.push({ index, value, startAngle: angle, endAngle: angle, padAngle: 0, fraction: 0, drawn: false });
    }
  }
  return { total, slices };
}

/**
 * The drawn slice covering `angle`, in radians clockwise from 12 o'clock, or `undefined` when
 * none does. Any angle is accepted: it's brought into `[0, 2π)` first. Each slice covers
 * `[startAngle, endAngle)`, its padding included, so the pointer never falls between two slices.
 * O(slices).
 */
export function pieSliceAt(layout: PieLayout, angle: number): PieSlice | undefined {
  if (!Number.isFinite(angle)) return undefined;
  let turn = angle % FULL_TURN;
  if (turn < 0) turn += FULL_TURN;
  for (const slice of layout.slices) {
    if (slice.drawn && turn >= slice.startAngle && turn < slice.endAngle) return slice;
  }
  return undefined;
}
