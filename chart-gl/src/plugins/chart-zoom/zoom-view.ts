// The view as chartZoom changes it: the domains it last asked for, the arithmetic of zooming about
// a point, and the requests themselves. Every change is a viewport request (AD-005); the viewport
// applies its bounds, extent limits and aspect lock.
import type { CartesianAxis, Domain, PluginContext } from '../../core/plugin-api.js';

/** A position in the plot area as a fraction of each axis, from its lower to its upper data value. */
export interface AxisFractions {
  /** 0 at the plot area's left edge, 1 at its right edge. */
  readonly x: number;
  /** 0 at the plot area's bottom edge, 1 at its top edge, since y values grow upwards. */
  readonly y: number;
}

/**
 * Where a client-space point falls in the plot area, as fractions of each axis. Measured against
 * the event surface's box, so CSS transforms on the page are accounted for.
 *
 * @returns `undefined` while the plot area has no size.
 */
export function axisFractions(surface: HTMLElement, clientX: number, clientY: number): AxisFractions | undefined {
  const box = surface.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) return undefined;
  return { x: (clientX - box.left) / box.width, y: 1 - (clientY - box.top) / box.height };
}

/** The data value at a fraction of a domain. */
export function valueAt(domain: Domain, fraction: number): number {
  return domain[0] + fraction * (domain[1] - domain[0]);
}

/**
 * Zooms `domain` about `anchor`, a data value that keeps its place on screen. `amount` is the
 * relative change of the extent: positive zooms out, negative zooms in.
 *
 * The extent is held to the axis' extent limits here, so that the anchor stays put when a limit
 * is reached: the viewport would otherwise clamp the extent about the requested domain's centre,
 * sliding the view towards the pointer on every further step. A domain already outside a limit
 * may still move back towards it.
 */
export function zoomAbout(domain: Domain, anchor: number, amount: number, minExtent: number, maxExtent: number): Domain {
  const extent = domain[1] - domain[0];
  let next = extent * (1 + amount);
  if (amount < 0) next = Math.max(next, Math.min(minExtent, extent));
  else next = Math.min(next, Math.max(maxExtent, extent));
  const scale = next / extent;
  return [anchor + (domain[0] - anchor) * scale, anchor + (domain[1] - anchor) * scale];
}

function isUsable(domain: Domain): boolean {
  return Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1];
}

/**
 * The domains chartZoom works from, and its requests. Several input events can arrive within one
 * frame, and the viewport applies their requests in order on the next one. Each event therefore
 * starts from the domain the previous one asked for, not from the committed state, or all but
 * the last would be lost. The committed state is authoritative again once a frame has run.
 */
export class ZoomView {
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

  /** The extent limits the viewport holds `axis` to. */
  limits(axis: CartesianAxis): { readonly minExtent: number; readonly maxExtent: number } {
    return this.#ctx.viewport.constraints[axis];
  }

  /**
   * Asks the viewport for these domains, as a user interaction. Both axes become `fixed`, so
   * streamed data no longer refits or scrolls the view (FEAT-012 FR 18). Domains that aren't
   * finite or don't increase are dropped; with none left, nothing is sent.
   */
  request(domains: Partial<Record<CartesianAxis, Domain>>): void {
    const usable: Partial<Record<CartesianAxis, Domain>> = {};
    let any = false;
    for (const axis of ['x', 'y'] as const) {
      const domain = domains[axis];
      if (domain === undefined || !isUsable(domain)) continue;
      const current = this.domain(axis);
      if (current !== undefined && domain[0] === current[0] && domain[1] === current[1]) continue;
      usable[axis] = domain;
      any = true;
    }
    if (!any) return;
    this.#ctx.viewport.request({ ...usable, modes: { x: 'fixed', y: 'fixed' }, userInteraction: true });
    Object.assign(this.#pending, usable);
  }
}
