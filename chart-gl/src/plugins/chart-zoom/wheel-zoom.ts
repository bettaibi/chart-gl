// Wheel and trackpad zoom, with time-chart's semantics and constants (legacy `chartZoom/wheel.ts`).
import type { CartesianAxis } from '../../core/plugin-api.js';

/** Pixels per line and per page, for wheel deltas given in lines or pages. */
const LINE_PIXELS = 30;
const PAGE_PIXELS = 400;
/** Relative extent change per pixel of wheel delta. */
const ZOOM_PER_PIXEL = 0.002;
/** How much faster Shift zooms. */
const SHIFT_SPEED = 5;
/** The largest relative extent change one event makes. */
const MAX_STEP = 0.5;

/** How much one event zooms each axis: relative extent changes, positive zooming out. */
export type ZoomAmounts = Readonly<Record<CartesianAxis, number>>;

/** The axes a wheel event with these modifiers zooms: x alone, or both with Alt. */
export function wheelAxes(event: WheelEvent): readonly CartesianAxis[] {
  return event.altKey ? ['x', 'y'] : ['x'];
}

function clampStep(amount: number): number {
  return Math.min(MAX_STEP, Math.max(-MAX_STEP, amount));
}

/**
 * How much a Ctrl/⌘ + wheel event zooms each axis (FEAT-012 FR 4–7). Deltas in lines or pages are
 * converted to pixels. Without Alt, x zooms by the horizontal and vertical deltas together, so
 * either scroll direction zooms it; with Alt, x zooms by the horizontal delta and y by the
 * vertical one. Shift zooms five times faster. Each step is clamped to half the extent.
 */
export function wheelZoomAmounts(event: WheelEvent): ZoomAmounts {
  const unit = event.deltaMode === 1 ? LINE_PIXELS : event.deltaMode === 2 ? PAGE_PIXELS : 1;
  const speed = ZOOM_PER_PIXEL * (event.shiftKey ? SHIFT_SPEED : 1);
  const deltaX = event.deltaX * unit;
  const deltaY = event.deltaY * unit;
  if (event.altKey) return { x: clampStep(deltaX * speed), y: clampStep(deltaY * speed) };
  return { x: clampStep((deltaX + deltaY) * speed), y: 0 };
}

/**
 * How much a step of a Safari trackpad pinch zooms, from its gesture events' cumulative `scale`:
 * spreading the fingers, a growing scale, zooms in. Clamped as wheel steps are.
 */
export function gestureZoomAmount(previousScale: number, scale: number): number {
  if (!(previousScale > 0 && scale > 0)) return 0;
  return clampStep(previousScale / scale - 1);
}
