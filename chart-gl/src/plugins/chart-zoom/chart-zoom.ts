// Zoom (FEAT-012): Ctrl/⌘ + wheel, trackpad pinch and two-finger touch pinch. Refactored from
// time-chart's `chartZoom/` and `plugins/chartZoom.ts`, split from panning along the line
// Architecture §7 draws. It never touches a scale: it asks the viewport for new domains, and the
// viewport applies its constraints (AD-005).
import type { CartesianAxis, FeaturePlugin, PluginContext, PluginInstance } from '../../core/plugin-api.js';
import { resolveChartZoomOptions, type ChartZoomOptions, type ResolvedChartZoomOptions } from './chart-zoom-options.js';
import { TouchPinch } from './touch-pinch.js';
import { gestureZoomAmount, wheelAxes, wheelZoomAmounts, type ZoomAmounts } from './wheel-zoom.js';
import { axisFractions, valueAt, zoomAbout, ZoomView } from './zoom-view.js';

/**
 * Safari's trackpad pinch event, which isn't in the DOM typings: Safari delivers trackpad pinches
 * as `gesturestart`, `gesturechange` and `gestureend` rather than as wheel events with Ctrl set.
 */
interface SafariGestureEvent extends UIEvent {
  /** The fingers' distance relative to the gesture's start: above 1 when they spread. */
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

function installChartZoom(ctx: PluginContext, initialOptions: ChartZoomOptions): PluginInstance<undefined, ChartZoomOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartZoomOptions = resolveChartZoomOptions(initialOptions, subject);
  const surface = ctx.eventSurface;
  const view = new ZoomView(ctx);
  const zooms = (axis: CartesianAxis): boolean => options[axis];
  const pinch = new TouchPinch(surface, view, zooms);
  /** Safari's current trackpad pinch: its last `scale`, or `undefined` when none is under way. */
  let gestureScale: number | undefined;

  /** Pinch zooming is taken from the browser only while a touch pinch can zoom something. */
  const syncTouchHandling = (): void => {
    ctx.setTouchHandling(options.touch && (options.x || options.y) ? { pinchZoom: true } : undefined);
  };

  /** Zooms the axes in `amounts` about the pointer. */
  const zoomAt = (clientX: number, clientY: number, amounts: ZoomAmounts): void => {
    const anchor = axisFractions(surface, clientX, clientY);
    if (anchor === undefined) return;
    const domains: Partial<Record<CartesianAxis, readonly [number, number]>> = {};
    for (const axis of ['x', 'y'] as const) {
      const domain = view.domain(axis);
      if (!options[axis] || amounts[axis] === 0 || domain === undefined) continue;
      const { minExtent, maxExtent } = view.limits(axis);
      domains[axis] = zoomAbout(domain, valueAt(domain, anchor[axis]), amounts[axis], minExtent, maxExtent);
    }
    view.request(domains);
  };

  const listen = { signal: ctx.signal };

  // Not passive, so a handled event can cancel the browser's scrolling and page zoom (FR 3).
  surface.addEventListener(
    'wheel',
    (event) => {
      // Without Ctrl or ⌘ the wheel scrolls the page (FR 2).
      if (!options.wheel || !(event.ctrlKey || event.metaKey) || gestureScale !== undefined) return;
      if (!wheelAxes(event).some((axis) => options[axis])) return;
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, wheelZoomAmounts(event));
    },
    { passive: false, signal: ctx.signal },
  );

  // Safari's trackpad pinch zooms x, as Ctrl + wheel does elsewhere (FR 8).
  const onGesture = (event: Event): void => {
    if (!options.wheel || !options.x) {
      gestureScale = undefined;
      return;
    }
    const gesture = event as SafariGestureEvent;
    event.preventDefault();
    if (event.type === 'gesturestart') {
      gestureScale = gesture.scale;
    } else if (event.type === 'gesturechange' && gestureScale !== undefined) {
      zoomAt(gesture.clientX, gesture.clientY, { x: gestureZoomAmount(gestureScale, gesture.scale), y: 0 });
      gestureScale = gesture.scale;
    } else {
      gestureScale = undefined;
    }
  };
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) surface.addEventListener(type, onGesture, listen);

  // Every touch pointer, whoever claimed it: a pinch is a second finger joining a pan (FR 9).
  const onTouch = (handle: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerType === 'touch' && options.touch) handle(event);
  };
  surface.addEventListener('pointerdown', onTouch((event) => pinch.down(event)), listen);
  surface.addEventListener('pointermove', onTouch((event) => pinch.move(event)), listen);
  surface.addEventListener('pointerup', onTouch((event) => pinch.up(event)), listen);
  surface.addEventListener('pointercancel', onTouch((event) => pinch.up(event)), listen);

  syncTouchHandling();

  return {
    update(next) {
      const resolved = resolveChartZoomOptions(next, subject);
      if (!resolved.touch) pinch.clear();
      options = resolved;
      syncTouchHandling();
    },
  };
}

/**
 * Zoom for Cartesian charts (FEAT-012), refactored from time-chart's `chartZoom`:
 *
 * - **Ctrl/⌘ + wheel** zooms the x axis about the pointer. Scrolling up zooms in.
 * - **Ctrl/⌘ + Alt + wheel** zooms x by the horizontal delta and y by the vertical delta, each
 *   about the pointer.
 * - **Shift** zooms five times faster.
 * - **Trackpad pinch** zooms x about the pinch, as Ctrl + wheel does: browsers deliver it as wheel
 *   events with Ctrl set, and Safari as gesture events, which the plugin handles too.
 * - **Two-finger touch pinch** zooms along the axis the fingers are more spread along when the
 *   second one lands, keeping the data under each finger under that finger.
 *
 * Plain wheel scrolling is left alone, so the page scrolls over the chart. A handled wheel event
 * doesn't scroll or zoom the page. Only the plot area listens: over the padding around it, such
 * as over the axes, the browser handles the wheel.
 *
 * **Speed.** Wheel deltas count 30 pixels per line and 400 per page, and zoom by 0.002 of the
 * extent per pixel, at most by half the extent per event (time-chart's constants).
 *
 * **The viewport decides.** The plugin never changes a scale: it asks the viewport for new domains,
 * and the viewport applies its domain bounds, extent limits and aspect lock. Zooming in stops at
 * the minimum extent with the point under the pointer kept in place, and a step the constraints
 * reduce to nothing changes nothing and emits no `viewportchange`.
 *
 * **Auto and follow stop.** The first zoom puts both axes in `fixed` mode, so streamed data no
 * longer refits the view or scrolls it. The handle's `viewport.reset()` restores the initial view
 * and modes; the plugin draws no reset button (Architecture §3).
 *
 * **Touch.** While touch zoom is on, the plugin takes pinch zooming from the browser over the plot
 * area, so pinching there zooms the chart rather than the page. One-finger drags stay the
 * browser's, unless `chartPan` takes them. Installed without `chartPan`, a pinch also moves the
 * zoomed axis with the fingers; the other axis is `chartPan`'s to move.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. When it's removed, its listeners go and the event surface's `touch-action`
 * is restored.
 *
 * @param options - See {@link ChartZoomOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartZoom'` unless {@link ChartZoomOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks(), chartZoom(), chartPan()]}
 *   series={series}
 * />
 * ```
 */
export function chartZoom<const TName extends string = 'chartZoom'>(
  options: ChartZoomOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartZoomOptions<TName>> {
  return {
    name: options.name ?? ('chartZoom' as TName),
    type: 'chartZoom',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartZoom(ctx, installOptions),
  };
}
