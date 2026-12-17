/** What {@link placeTooltip} needs, every length in CSS pixels. */
export interface TooltipPlacementInput {
  /** The pointer, from the chart's top-left corner. */
  readonly pointerX: number;
  readonly pointerY: number;
  /** The panel's size. */
  readonly panelWidth: number;
  readonly panelHeight: number;
  /** The chart's size: the panel must stay inside it. */
  readonly boundsWidth: number;
  readonly boundsHeight: number;
  /** The gap between the pointer and the panel. */
  readonly offset: number;
}

/**
 * Where the panel's top-left corner goes, from the chart's top-left corner (FEAT-013 FR 3).
 *
 * Per axis, as in time-chart: the panel prefers to sit above and to the left of the pointer,
 * `offset` away. Where that overflows the chart's start edge, it flips to the pointer's other side.
 * Where it then overflows the far edge, it's clamped against that edge, and a panel larger than
 * the chart is clamped to the chart's start edge, so on a chart too small for it the panel sits in
 * the top-left corner.
 */
export function placeTooltip(input: TooltipPlacementInput): { readonly left: number; readonly top: number } {
  return {
    left: placeAlong(input.pointerX, input.panelWidth, input.boundsWidth, input.offset),
    top: placeAlong(input.pointerY, input.panelHeight, input.boundsHeight, input.offset),
  };
}

function placeAlong(pointer: number, size: number, bounds: number, offset: number): number {
  let start = pointer - offset - size;
  if (start < 0) start = pointer + offset;
  if (start + size > bounds) start = bounds - size;
  return Math.max(0, start);
}
