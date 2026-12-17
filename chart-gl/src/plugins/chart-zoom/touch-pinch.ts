// Two-finger touch pinch, refactored from time-chart's `chartZoom/touch.ts`. The pinch zooms
// along its major direction, the axis along which the fingers are more spread when the second
// one lands, and fits that axis' domain so the data under each finger stays under that finger.
// The other axis is chartPan's to move (FEAT-012 §20, the legacy split).
import type { CartesianAxis, Domain } from '../../core/plugin-api.js';
import { valueAt, type ZoomView } from './zoom-view.js';

interface TouchPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/** Below this spread of the fingers' data values, relative to the extent squared, a pinch only pans. */
const MIN_RELATIVE_VARIANCE = 1e-4;

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function variance(values: readonly number[]): number {
  const average = mean(values);
  return mean(values.map((value) => (value - average) ** 2));
}

/** The axis along which `points` are more spread: legacy's major direction. */
export function majorDirection(points: Iterable<TouchPoint>): CartesianAxis {
  const list = [...points];
  return variance(list.map((point) => point.clientX)) > variance(list.map((point) => point.clientY)) ? 'x' : 'y';
}

/**
 * The domain that puts each finger's data value under its new position, by least squares
 * (legacy `linearRegression`). With the fingers too close together for a stable fit, the extent
 * is kept and the domain only moves with them.
 *
 * @param domain - The domain the fingers were placed on.
 * @param before - Each finger's previous position, as a fraction of the axis.
 * @param after - Each finger's new position, in the same order.
 * @returns `undefined` when no fit exists, such as when the fingers have crossed.
 */
export function fitDomain(domain: Domain, before: readonly number[], after: readonly number[]): Domain | undefined {
  const extent = domain[1] - domain[0];
  const values = before.map((fraction) => valueAt(domain, fraction));
  if (variance(values) <= MIN_RELATIVE_VARIANCE * extent * extent || variance(after) === 0) {
    const lower = mean(values.map((value, index) => value - after[index] * extent));
    return [lower, lower + extent];
  }
  const meanAfter = mean(after);
  const meanValue = mean(values);
  let covariance = 0;
  let spread = 0;
  for (let index = 0; index < after.length; index++) {
    covariance += (after[index] - meanAfter) * (values[index] - meanValue);
    spread += (after[index] - meanAfter) ** 2;
  }
  const slope = covariance / spread;
  if (!(slope > 0)) return undefined;
  const lower = meanValue - slope * meanAfter;
  return [lower, lower + slope];
}

/**
 * Follows the touches on the event surface and zooms during a pinch. It listens to every touch
 * pointer rather than claiming them, because chartPan claims one-finger drags (FEAT-012 FR 13),
 * and a pinch is made of a second finger joining one.
 */
export class TouchPinch {
  readonly #surface: HTMLElement;
  readonly #view: ZoomView;
  readonly #zooms: (axis: CartesianAxis) => boolean;
  readonly #touches = new Map<number, TouchPoint>();
  #major: CartesianAxis | undefined;

  /**
   * @param zooms - Whether an axis may zoom, read on every move so option changes apply at once.
   */
  constructor(surface: HTMLElement, view: ZoomView, zooms: (axis: CartesianAxis) => boolean) {
    this.#surface = surface;
    this.#view = view;
    this.#zooms = zooms;
  }

  down(event: PointerEvent): void {
    this.#touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (this.#major === undefined && this.#touches.size >= 2) this.#major = majorDirection(this.#touches.values());
  }

  move(event: PointerEvent): void {
    const previous = this.#touches.get(event.pointerId);
    if (previous === undefined) return;
    const before = [...this.#touches.values()];
    this.#touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    const after = [...this.#touches.values()];
    const axis = this.#major;
    if (after.length < 2 || axis === undefined || !this.#zooms(axis)) return;

    const box = this.#surface.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) return;
    const fraction =
      axis === 'x'
        ? (point: TouchPoint) => (point.clientX - box.left) / box.width
        : (point: TouchPoint) => 1 - (point.clientY - box.top) / box.height;
    const domain = this.#view.domain(axis);
    if (domain === undefined) return;
    const fitted = fitDomain(domain, before.map(fraction), after.map(fraction));
    if (fitted !== undefined) this.#view.request({ [axis]: fitted });
  }

  /** The touch ended or the browser took it over. */
  up(event: PointerEvent): void {
    this.#touches.delete(event.pointerId);
    if (this.#touches.size === 0) this.#major = undefined;
  }

  /** Forgets every touch, as when touch zoom is switched off mid-gesture. */
  clear(): void {
    this.#touches.clear();
    this.#major = undefined;
  }
}
