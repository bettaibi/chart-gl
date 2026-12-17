// The view as chartPan moves it: the domains it last asked for, and the requests themselves.
// Every change is a viewport request (AD-005); the viewport applies its bounds, extent limits and
// aspect lock. chartZoom has its own copy of the frame bookkeeping, since plugins don't import one
// another (Architecture §7).
import type { CartesianAxis, Domain, PluginContext } from '../../core/plugin-api.js';

/** Plot-area movement as fractions of each axis, positive towards larger data values. */
export interface AxisShift {
  readonly x: number;
  readonly y: number;
}

/**
 * How far a client-space movement goes along each axis, as a fraction of the plot area: right and
 * up are positive. Measured against the event surface's box, so CSS transforms are accounted for.
 *
 * @returns `undefined` while the plot area has no size.
 */
export function axisShift(surface: HTMLElement, deltaX: number, deltaY: number): AxisShift | undefined {
  const box = surface.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) return undefined;
  return { x: deltaX / box.width, y: -deltaY / box.height };
}

function isUsable(domain: Domain): boolean {
  return Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1];
}

/**
 * The domains chartPan works from, and its requests. Several pointer moves can arrive within one
 * frame, and the viewport applies their requests in order on the next one. Each move therefore
 * starts from the domain the previous one asked for, not from the committed state, or all but the
 * last would be lost. The committed state is authoritative again once a frame has run, so a pan
 * stopped by a bound starts again from the bound.
 */
export class PanView {
  readonly #ctx: PluginContext;
  #pending: Partial<Record<CartesianAxis, Domain>> = {};

  constructor(ctx: PluginContext) {
    this.#ctx = ctx;
    ctx.on('frame', () => {
      this.#pending = {};
    });
  }

  /** The domain to work from on `axis`: the last one asked for this frame, or the committed one. */
  domain(axis: CartesianAxis): Domain | undefined {
    const pending = this.#pending[axis];
    if (pending !== undefined) return pending;
    const state = this.#ctx.viewport.state;
    return state.coordinateSystem === 'cartesian' ? state[axis].domain : undefined;
  }

  /**
   * Moves the axes in `axes` so the data follows the pointer: by `shift`, in fractions of the plot
   * area. Asked for as a user interaction, which puts both axes in `fixed` mode, so streamed data
   * no longer refits or scrolls the view (FEAT-012 FR 18).
   */
  pan(axes: readonly CartesianAxis[], shift: AxisShift): void {
    const domains: Partial<Record<CartesianAxis, Domain>> = {};
    let any = false;
    for (const axis of axes) {
      const domain = this.domain(axis);
      if (domain === undefined || shift[axis] === 0) continue;
      const offset = -shift[axis] * (domain[1] - domain[0]);
      const next: Domain = [domain[0] + offset, domain[1] + offset];
      if (!isUsable(next)) continue;
      domains[axis] = next;
      any = true;
    }
    if (!any) return;
    this.#ctx.viewport.request({ ...domains, modes: { x: 'fixed', y: 'fixed' }, userInteraction: true });
    Object.assign(this.#pending, domains);
  }

  /**
   * Whether the committed view can still move along `axis`, in either direction: its domain lies
   * strictly inside the axis' bounds. Data-tracking bounds allow the data's extent and the domain
   * itself, so an axis fitted to its data, as in `auto` mode, can't move (legacy `syncEnabled`).
   */
  canMove(axis: CartesianAxis): boolean {
    const state = this.#ctx.viewport.state;
    if (state.coordinateSystem !== 'cartesian') return false;
    const [lower, upper] = state[axis].domain;
    const { bounds } = this.#ctx.viewport.constraints[axis];
    let [minimum, maximum] = bounds === 'data' ? [lower, upper] : bounds;
    if (bounds === 'data') {
      const data = this.#ctx.viewport.dataExtent()[axis];
      if (data !== undefined) {
        minimum = Math.min(minimum, data[0]);
        maximum = Math.max(maximum, data[1]);
      }
    }
    // A millionth of the extent, the viewport's own threshold for a change.
    const tolerance = (upper - lower) * 1e-6;
    return minimum < lower - tolerance || upper + tolerance < maximum;
  }
}
