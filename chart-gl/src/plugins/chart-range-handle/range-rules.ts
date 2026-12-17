// The range handle's movement rules (FEAT-033 FR 4, FR 6, FR 12), shared by dragging and the
// keyboard, and its label format (FR 10). Pure functions: no DOM, no chart.
import type { RangeHandleRange } from './chart-range-handle-options.js';

/** Which draggable handle: the start (lower) or the end (upper) one. */
export type HandleSide = 'start' | 'end';

/** What constrains a move, resolved from the options and the chart at the time of the move. */
export interface MoveRules {
  /** What values snap to. Positive. */
  readonly step: number;
  /** The data's x extent, or `undefined` when no series has data: no extent clamp then. */
  readonly extent: readonly [number, number] | undefined;
  /** The fixed range to stay inside, when clamping to it is on and there is one. */
  readonly fixed: RangeHandleRange | undefined;
  readonly singleBar: boolean;
  readonly minWidth: number | undefined;
  readonly maxWidth: number | undefined;
}

/** How many decimals `step` is written with, so snapped values carry no floating-point residue. */
function stepDecimals(step: number): number {
  const [mantissa, exponent] = String(step).toLowerCase().split('e');
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  return Math.max(0, fraction - Number(exponent ?? 0));
}

/**
 * `value` rounded to the nearest multiple of `step`: `Math.round` for a step of 1, as time-chart
 * rounded. A step of 0.1 gives 0.3, not 0.30000000000000004.
 */
export function snapToStep(value: number, step: number): number {
  // 15 significant digits drop division residue, so 0.35 / 0.1 counts as the 3.5 it is, not
  // 3.4999999999999996, and rounds up as `Math.round` does for a step of 1.
  const snapped = Math.round(Number((value / step).toPrecision(15))) * step;
  const decimals = Math.min(stepDecimals(step), 15);
  // `+ 0` turns -0 into 0, so a label never reads "-0".
  return (decimals > 0 ? Number(snapped.toFixed(decimals)) : snapped) + 0;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/**
 * The range after moving `side`'s handle to `target`, applying in order (FR 4):
 * 1. snapping to the step;
 * 2. clamping to the data's x extent;
 * 3. clamping to the fixed range, when that's on;
 * 4. not crossing the other handle;
 * 5. the min and max width, by moving the dragged handle, which can push it past 2 and 3, as in
 *    time-chart (§15).
 *
 * In single-bar mode both values take the result of 1–3.
 */
export function moveHandle(range: RangeHandleRange, side: HandleSide, target: number, rules: MoveRules): RangeHandleRange {
  let value = snapToStep(target, rules.step);
  if (rules.extent !== undefined) value = clamp(value, rules.extent[0], rules.extent[1]);
  const { fixed } = rules;
  if (fixed !== undefined) {
    if (rules.singleBar) value = clamp(value, fixed.min, fixed.max);
    else if (side === 'start') value = Math.max(value, fixed.min);
    else value = Math.min(value, fixed.max);
  }
  if (rules.singleBar) return { min: value, max: value };

  const { minWidth, maxWidth } = rules;
  if (side === 'start') {
    const { max } = range;
    let min = Math.min(value, max);
    if (maxWidth !== undefined && max - min > maxWidth) min = max - maxWidth;
    if (minWidth !== undefined && max - min < minWidth) min = max - minWidth;
    return { min, max };
  }
  const { min } = range;
  let max = Math.max(value, min);
  if (maxWidth !== undefined && max - min > maxWidth) max = min + maxWidth;
  if (minWidth !== undefined && max - min < minWidth) max = min + minWidth;
  return { min, max };
}

/** Whether two ranges hold the same values. */
export function sameRange(a: RangeHandleRange, b: RangeHandleRange): boolean {
  return a.min === b.min && a.max === b.max;
}

/** A value as its label shows it: an integer as it is, anything else to 2 decimals (time-chart's format). */
export function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}
