// Select zoom (FEAT-035): the end user drags a rectangle over the plot and the view zooms to it.
// Extracted from time-chart's `plugins_extra/selectZoom.ts`, with the changes the architecture asks
// for:
// - the zoom is a viewport request (AD-005), so the viewport's bounds, extent limits and aspect lock
//   apply, where legacy set the scales' domains and nulled `xRange`/`yRange` itself;
// - the drag is claimed through the core's gesture arbiter (FEAT-005 FR 27–30), on Ctrl/⌘ + drag
//   by default, so it coexists with chartPan's plain drags, where legacy took every primary drag;
// - colours come from the theme (FEAT-008), set as SVG presentation attributes (Architecture §11),
//   where legacy injected a `<style>` element;
// - a drag under 5 pixels along an axis leaves that axis alone (§20), where legacy zoomed to a
//   sliver on any movement.
import type {
  CartesianAxis,
  Domain,
  FeaturePlugin,
  GestureHandlers,
  PluginContext,
  PluginInstance,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  resolveChartSelectZoomOptions,
  sameGestures,
  STROKE_OPACITY,
  type ChartSelectZoomOptions,
  type ResolvedChartSelectZoomOptions,
} from './chart-select-zoom-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * An axis whose drag spans fewer CSS pixels than this is left unchanged (§20, decided with the
 * user): the same click size as the range selector's.
 */
const MIN_DRAG = 5;

/** A property's inline value and priority, to put back when the gesture ends. */
interface SavedStyle {
  readonly value: string;
  readonly priority: string;
}

/** The gesture's styles: a crosshair cursor, and no page text selection from the drag. */
const GESTURE_STYLES = [
  ['cursor', 'crosshair'],
  ['user-select', 'none'],
  ['-webkit-user-select', 'none'],
] as const;

/** A selection drag under way. */
interface Gesture {
  readonly pointerId: number;
  /** Where it started, in plot-area pixels. */
  readonly startX: number;
  readonly startY: number;
  /** The axes it zooms, as the options were when it started (FR 8). */
  readonly x: boolean;
  readonly y: boolean;
  readonly saved: readonly SavedStyle[];
}

function installChartSelectZoom(
  ctx: PluginContext,
  initialOptions: ChartSelectZoomOptions,
): PluginInstance<undefined, ChartSelectZoomOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report a colour option the browser doesn't accept. It then follows the theme. */
  const checkColors = (resolved: ResolvedChartSelectZoomOptions): ResolvedChartSelectZoomOptions => {
    const check = (color: string | undefined, key: string): string | undefined => {
      if (color === undefined || ctx.parseColor(color) !== undefined) return color;
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError('INVALID_DATA', `${subject}: "${key}" isn't a CSS colour the browser accepts; the theme's colour is used.`),
        );
      }
      return undefined;
    };
    return { ...resolved, stroke: check(resolved.stroke, 'stroke'), fill: check(resolved.fill, 'fill') };
  };

  let options = checkColors(resolveChartSelectZoomOptions(initialOptions, subject));
  const surface = ctx.eventSurface;
  const document = surface.ownerDocument;

  // --- The rectangle -----------------------------------------------------------------------------

  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('class', 'chart-select-zoom');
  // The overlay already ignores pointer events; saying so keeps the box inert under host CSS too.
  group.setAttribute('pointer-events', 'none');
  group.setAttribute('display', 'none');
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('stroke-width', '1');
  rect.setAttribute('stroke-opacity', String(STROKE_OPACITY));
  rect.setAttribute('vector-effect', 'non-scaling-stroke');
  group.appendChild(rect);
  ctx.svgGroup.appendChild(group);

  const applyStyle = (): void => {
    rect.setAttribute('stroke', options.stroke ?? ctx.theme.axisColor);
    rect.setAttribute('fill', options.fill ?? ctx.theme.axisColor);
    rect.setAttribute('fill-opacity', String(options.fillOpacity));
  };
  applyStyle();

  // --- Pixels and data ---------------------------------------------------------------------------

  /** A pointer event's position in plot-area pixels, measured against the event surface's box. */
  const plotPosition = (event: PointerEvent): [number, number] | undefined => {
    const bounds = surface.getBoundingClientRect();
    const { width, height } = ctx.layout.plotArea;
    if (!(width > 0 && height > 0)) return undefined;
    // The event surface covers the plot area exactly, so this is plot-relative. Scaled by the box,
    // so a CSS transform on the host still maps to plot pixels; a box with no size, as without
    // layout, is taken as unscaled. Positions past the plot's edges are kept (FR 6).
    const scaleX = bounds.width > 0 ? width / bounds.width : 1;
    const scaleY = bounds.height > 0 ? height / bounds.height : 1;
    return [(event.clientX - bounds.left) * scaleX, (event.clientY - bounds.top) * scaleY];
  };

  /**
   * Draws the rectangle from the gesture's start to a point in plot-area pixels. A disabled axis
   * spans the whole plot area (FR 2).
   */
  const drawBox = (active: Gesture, x: number, y: number): void => {
    const { width, height } = ctx.layout.plotArea;
    const [x0, x1] = active.x ? [Math.min(active.startX, x), Math.max(active.startX, x)] : [0, width];
    const [y0, y1] = active.y ? [Math.min(active.startY, y), Math.max(active.startY, y)] : [0, height];
    const { left, top } = ctx.layout.plotArea;
    rect.setAttribute('x', String(left + x0));
    rect.setAttribute('y', String(top + y0));
    rect.setAttribute('width', String(x1 - x0));
    rect.setAttribute('height', String(y1 - y0));
    group.removeAttribute('display');
  };

  /**
   * The data range between two plot-area pixel positions on `axis`, ordered the way the axis'
   * current domain runs, since the viewport rejects a request that reverses it. `undefined` when
   * the view can't map it.
   */
  const rangeOf = (axis: CartesianAxis, p0: number, p1: number): Domain | undefined => {
    const scales = ctx.viewport.scales;
    const state = ctx.viewport.state;
    if (scales.coordinateSystem !== 'cartesian' || state.coordinateSystem !== 'cartesian') return undefined;
    const { left, top } = ctx.layout.plotArea;
    // The scales map data to the SVG overlay's pixels. A time scale inverts to a Date: its number
    // is the epoch milliseconds the axis holds.
    const a = axis === 'x' ? Number(scales.x.invert(left + p0)) : scales.y.invert(top + p0);
    const b = axis === 'x' ? Number(scales.x.invert(left + p1)) : scales.y.invert(top + p1);
    if (!(Number.isFinite(a) && Number.isFinite(b)) || a === b) return undefined;
    const [lower, upper] = a < b ? [a, b] : [b, a];
    const current = state[axis].domain;
    return current[0] <= current[1] ? [lower, upper] : [upper, lower];
  };

  /**
   * Asks the viewport to show the selected range on each enabled axis the drag spanned (FR 3). One
   * request for both axes, so the view changes once; the viewport applies its constraints (FR 4).
   */
  const zoomTo = (active: Gesture, x: number, y: number): void => {
    const xRange =
      active.x && Math.abs(x - active.startX) >= MIN_DRAG ? rangeOf('x', active.startX, x) : undefined;
    const yRange =
      active.y && Math.abs(y - active.startY) >= MIN_DRAG ? rangeOf('y', active.startY, y) : undefined;
    if (xRange === undefined && yRange === undefined) return;
    ctx.viewport.request({
      ...(xRange === undefined ? {} : { x: xRange }),
      ...(yRange === undefined ? {} : { y: yRange }),
      userInteraction: true,
    });
  };

  // --- The gesture -------------------------------------------------------------------------------

  let gesture: Gesture | undefined;

  /** Ends the gesture: the rectangle hides and the event surface's styles go back. */
  const endGesture = (): void => {
    const active = gesture;
    if (active === undefined) return;
    gesture = undefined;
    group.setAttribute('display', 'none');
    GESTURE_STYLES.forEach(([property], index) => {
      const saved = active.saved[index];
      if (saved.value === '') surface.style.removeProperty(property);
      else surface.style.setProperty(property, saved.value, saved.priority);
    });
  };

  /**
   * Cancels the selection under way without changing the view (FR 5). The pointer is released, so
   * the arbiter ends its claim; the rest of the gesture's events would be ignored anyway.
   */
  const cancelGesture = (): void => {
    const active = gesture;
    if (active === undefined) return;
    endGesture();
    try {
      if (surface.hasPointerCapture(active.pointerId)) surface.releasePointerCapture(active.pointerId);
    } catch {
      // The pointer is already gone: nothing is captured.
    }
  };

  const handlers: GestureHandlers = {
    start(event) {
      // Another pointer matching the gesture while one is under way: a second pointer (FR 5).
      if (gesture !== undefined) {
        if (options.cancelOnSecondPointer) cancelGesture();
        return;
      }
      const position = plotPosition(event);
      if (position === undefined) return;
      const saved = GESTURE_STYLES.map(([property]) => ({
        value: surface.style.getPropertyValue(property),
        priority: surface.style.getPropertyPriority(property),
      }));
      for (const [property, value] of GESTURE_STYLES) surface.style.setProperty(property, value);
      const [x, y] = position;
      gesture = { pointerId: event.pointerId, startX: x, startY: y, x: options.x, y: options.y, saved };
      drawBox(gesture, x, y);
    },
    move(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      // The core captures the pointer, so the drag carries on past the plot's edges (FR 6).
      const position = plotPosition(event);
      if (position !== undefined) drawBox(active, position[0], position[1]);
    },
    end(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      endGesture();
      const position = plotPosition(event);
      if (position !== undefined) zoomTo(active, position[0], position[1]);
    },
    cancel(event) {
      if (gesture !== undefined && event.pointerId === gesture.pointerId) endGesture();
    },
  };

  // Claimed through the gesture arbiter, so a drag another plugin claimed never selects and a
  // selection never pans (FR 7). Re-registered when the gesture option changes.
  let registration: AbortController | undefined;
  const register = (): void => {
    registration?.abort();
    // Aborting drops the claim of a gesture under way without calling its handlers.
    endGesture();
    registration = new AbortController();
    const { signal } = registration;
    for (const { buttons, modifiers, pointerTypes } of options.gestures) {
      ctx.onGesture({ buttons, modifiers, pointerTypes }, handlers, { signal });
    }
    // A gesture a finger can start, which the default's modifiers can't, needs one-finger drags
    // taken from the browser, or they'd scroll the page instead.
    const fromTouch = options.gestures.some(
      ({ buttons, modifiers, pointerTypes }) =>
        (pointerTypes === 'any' || pointerTypes.includes('touch')) &&
        (modifiers === 'any' || modifiers.length === 0) &&
        (buttons === 'any' || buttons.includes(0)),
    );
    ctx.setTouchHandling(fromTouch ? { panX: true, panY: true } : undefined);
  };
  register();

  // A second pointer that another plugin claims, or none, still reaches this raw listener. It runs
  // after the arbiter's, so a matching second pointer was already handled in `start`.
  const listening = { signal: ctx.signal };
  surface.addEventListener(
    'pointerdown',
    (event) => {
      if (gesture !== undefined && event.pointerId !== gesture.pointerId && options.cancelOnSecondPointer) {
        cancelGesture();
      }
    },
    listening,
  );

  // Escape cancels a selection under way (FR 5). Listened for on the document, so it works whether
  // or not the chart has keyboard focus: a selection is only ever under way while the end user is
  // dragging in this chart.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && gesture !== undefined) cancelGesture();
    },
    listening,
  );

  ctx.on('theme', applyStyle);

  return {
    update(next) {
      const resolved = checkColors(resolveChartSelectZoomOptions(next, subject));
      const gesturesChanged = !sameGestures(options.gestures, resolved.gestures);
      options = resolved;
      applyStyle();
      if (gesturesChanged) register();
    },

    dispose() {
      // FR 9: the rectangle and the gesture's styles go here. The arbiter releases the claim and
      // the pointer capture of a gesture under way, and listeners go with the context's signal.
      endGesture();
      group.remove();
    },
  };
}

/**
 * Select zoom for Cartesian charts (FEAT-035), refactored from time-chart's `selectZoom`: the end
 * user drags a rectangle over the plot, and the view zooms straight to it.
 *
 * - **Selecting.** By default, hold Ctrl (⌘ on macOS) and drag with the primary button, starting
 *   inside the plot area. A translucent rectangle follows the pointer. The pointer is captured, so
 *   the drag carries on past the plot's edges, and the selection may then reach beyond the visible
 *   range. With {@link ChartSelectZoomOptions.x} off, the rectangle spans the plot's full width;
 *   with {@link ChartSelectZoomOptions.y} off, its full height.
 * - **Zooming.** On release, each enabled axis the drag spanned by 5 pixels or more zooms to
 *   exactly the selected data range; the other axis is left alone. A shorter drag on both axes, a
 *   click included, changes nothing. There's no animation.
 * - **Cancelling.** Escape, or a `pointercancel`, abandons the selection without changing the view.
 *   With {@link ChartSelectZoomOptions.cancelOnSecondPointer} on, a second pointer going down does
 *   too; otherwise it's ignored.
 *
 * **The viewport decides.** The plugin never changes a scale: it asks the viewport for the new
 * domains in a single request, and the viewport applies its domain bounds, extent limits and
 * aspect lock, so the result may be wider than the rectangle. The zoomed axes become `fixed`, so
 * streamed data no longer refits or scrolls them. The handle's `viewport.reset()` returns to the
 * initial view.
 *
 * **Coexistence.** It claims its gesture through the chart's gesture arbiter, so with `chartPan`
 * installed a Ctrl/⌘ + drag zooms without panning and a plain drag pans without selecting.
 * `chartRangeSelector`'s Shift + drag and `chartSelect`'s Alt + drag don't collide either. Touch
 * contacts carry no modifier key, so with the default a selection can't start from a touch
 * screen; see {@link ChartSelectZoomOptions.gesture} to change it.
 *
 * **Theme.** The rectangle's outline and fill take the theme's `--chartgl-axis-color`, drawn at 50%
 * and 25% opacity, and follow `refreshTheme()`.
 * {@link ChartSelectZoomOptions.stroke}, {@link ChartSelectZoomOptions.fill} and
 * {@link ChartSelectZoomOptions.fillOpacity} override them.
 *
 * Select zoom is a pointer gesture: keyboard users can set the view through the handle's
 * `viewport`. Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. On removal, its rectangle and listeners go, a selection under way is
 * abandoned, and the view stays as it is.
 *
 * @param options - See {@link ChartSelectZoomOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartSelectZoom'` unless
 *   {@link ChartSelectZoomOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without reinstalling, from the next gesture on.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks(), chartZoom(), chartPan(), chartSelectZoom()]}
 *   series={series}
 * />
 * ```
 */
export function chartSelectZoom<const TName extends string = 'chartSelectZoom'>(
  options: ChartSelectZoomOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartSelectZoomOptions<TName>> {
  return {
    name: options.name ?? ('chartSelectZoom' as TName),
    type: 'chartSelectZoom',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartSelectZoom(ctx, installOptions),
  };
}
