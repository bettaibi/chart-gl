// Pan (FEAT-012): mouse drag and touch drag. Refactored from time-chart's `chartZoom/mouse.ts` and
// the panning half of `chartZoom/touch.ts`, split from zooming along the line Architecture §7
// draws. It claims its drags through the core's gesture arbiter (FEAT-005 FR 27–30) and never
// touches a scale: it asks the viewport for new domains (AD-005).
import type {
  CartesianAxis,
  FeaturePlugin,
  GestureHandlers,
  PluginContext,
  PluginInstance,
} from '../../core/plugin-api.js';
import {
  resolveChartPanOptions,
  sameButtons,
  type ChartPanOptions,
  type ResolvedChartPanOptions,
} from './chart-pan-options.js';
import { axisShift, PanView } from './pan-view.js';

interface TouchPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/** A property's inline value and priority, to put back when the plugin goes. */
interface SavedStyle {
  readonly value: string;
  readonly priority: string;
}

function saveStyle(element: HTMLElement, property: string): SavedStyle {
  return { value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) };
}

function restoreStyle(element: HTMLElement, property: string, saved: SavedStyle): void {
  if (saved.value === '') element.style.removeProperty(property);
  else element.style.setProperty(property, saved.value, saved.priority);
}

/** Text selection is off while the plugin is installed, so a drag never selects the page's text. */
const USER_SELECT = ['user-select', '-webkit-user-select'] as const;

function spread(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
}

/**
 * The axis along which the fingers are more spread: the one a pinch zooms, which chartZoom works
 * out the same way (legacy `majorDirection`).
 */
function majorDirection(points: Iterable<TouchPoint>): CartesianAxis {
  const list = [...points];
  return spread(list.map((point) => point.clientX)) > spread(list.map((point) => point.clientY)) ? 'x' : 'y';
}

function installChartPan(ctx: PluginContext, initialOptions: ChartPanOptions): PluginInstance<undefined, ChartPanOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartPanOptions = resolveChartPanOptions(initialOptions, subject);
  const surface = ctx.eventSurface;
  const view = new PanView(ctx);
  const enabledAxes = (): CartesianAxis[] => (['x', 'y'] as const).filter((axis) => options[axis]);

  const savedUserSelect = USER_SELECT.map((property) => saveStyle(surface, property));
  for (const property of USER_SELECT) surface.style.setProperty(property, 'none');

  // The grabbing cursor, shown while a mouse or pen drag is under way (FR 12).
  let savedCursor: SavedStyle | undefined;
  const showGrabbing = (): void => {
    savedCursor ??= saveStyle(surface, 'cursor');
    surface.style.setProperty('cursor', 'grabbing');
  };
  const restoreCursor = (): void => {
    if (savedCursor === undefined) return;
    restoreStyle(surface, 'cursor', savedCursor);
    savedCursor = undefined;
  };

  // Mouse and pen: the data under the pointer follows it, on every enabled axis.
  let last: TouchPoint | undefined;
  const endDrag = (): void => {
    last = undefined;
    restoreCursor();
  };
  const dragHandlers: GestureHandlers = {
    start(event) {
      last = { clientX: event.clientX, clientY: event.clientY };
      showGrabbing();
    },
    move(event) {
      if (last === undefined) return;
      const shift = axisShift(surface, event.clientX - last.clientX, event.clientY - last.clientY);
      last = { clientX: event.clientX, clientY: event.clientY };
      if (shift !== undefined) view.pan(enabledAxes(), shift);
    },
    end: endDrag,
    cancel: endDrag,
  };

  // Touch: one finger moves every enabled axis. With two or more, the fingers' centre moves only
  // the axis a pinch doesn't zoom, since chartZoom fits the other one to the fingers (§20, the
  // legacy split). Below `minTouches` fingers, nothing moves.
  const touches = new Map<number, TouchPoint>();
  let major: CartesianAxis | undefined;
  const releaseTouch = (event: PointerEvent): void => {
    touches.delete(event.pointerId);
    if (touches.size === 0) major = undefined;
  };
  const touchHandlers: GestureHandlers = {
    start(event) {
      touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      if (major === undefined && touches.size >= 2) major = majorDirection(touches.values());
    },
    move(event) {
      const previous = touches.get(event.pointerId);
      if (previous === undefined) return;
      touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      const count = touches.size;
      if (count < options.minTouches) return;
      const axes = count === 1 ? enabledAxes() : enabledAxes().filter((axis) => axis !== major);
      // Only this finger moved, so the fingers' centre moved by its movement over their count.
      const shift = axisShift(surface, (event.clientX - previous.clientX) / count, (event.clientY - previous.clientY) / count);
      if (shift !== undefined) view.pan(axes, shift);
    },
    end: releaseTouch,
    cancel: releaseTouch,
  };

  // Drags are claimed through the gesture arbiter, so a drag another plugin claimed, such as a
  // modified drag or a range-handle grip, never pans (FR 15). Only plain drags are claimed: with
  // Shift, Alt, Ctrl or ⌘ held, the drag stays free for other plugins (§20, working assumption).
  let registrations: AbortController | undefined;
  const register = (): void => {
    registrations?.abort();
    // Aborting drops the claims of a drag under way without calling its handlers.
    endDrag();
    touches.clear();
    major = undefined;
    registrations = new AbortController();
    const { signal } = registrations;
    ctx.onGesture({ buttons: options.mouseButtons, modifiers: [], pointerTypes: ['mouse', 'pen'] }, dragHandlers, { signal });
    ctx.onGesture({ buttons: [0], modifiers: [], pointerTypes: ['touch'] }, touchHandlers, { signal });
  };

  // One-finger panning is taken from the browser along each enabled axis the view can still move
  // along, so elsewhere the page keeps scrolling natively (legacy `syncTouchAction`). Browsers read
  // it when a touch starts, so it's kept current on every frame.
  let handledX: boolean | undefined;
  let handledY: boolean | undefined;
  const syncTouchHandling = (): void => {
    const panX = options.x && view.canMove('x');
    const panY = options.y && view.canMove('y');
    if (panX === handledX && panY === handledY) return;
    handledX = panX;
    handledY = panY;
    ctx.setTouchHandling(panX || panY ? { panX, panY } : undefined);
  };

  register();
  syncTouchHandling();
  ctx.on('frame', syncTouchHandling);

  return {
    update(next) {
      const resolved = resolveChartPanOptions(next, subject);
      const buttonsChanged = !sameButtons(options.mouseButtons, resolved.mouseButtons);
      options = resolved;
      if (buttonsChanged) register();
      syncTouchHandling();
    },

    dispose() {
      restoreCursor();
      USER_SELECT.forEach((property, index) => restoreStyle(surface, property, savedUserSelect[index]));
    },
  };
}

/**
 * Pan for Cartesian charts (FEAT-012), refactored from time-chart's `chartZoom`:
 *
 * - **Mouse drag** over the plot area moves the view so the data under the pointer follows it, by
 *   default with any button. The pointer is captured for the drag, so it keeps panning when it
 *   leaves the chart, and the cursor shows `grabbing` until release.
 * - **One-finger touch drag** pans the same way.
 * - **Two-finger touch** is a pinch, which `chartZoom` zooms along the axis the fingers are more
 *   spread along. `chartPan` moves only the other axis, with the fingers' centre.
 *
 * **Plain drags only.** A drag with Shift, Alt, Ctrl or ⌘ held isn't claimed, so other plugins,
 * such as a range selector on Shift + drag, can use it. A drag another plugin has claimed never
 * pans.
 *
 * **The viewport decides.** The plugin never changes a scale: it asks the viewport for new domains,
 * and the viewport applies its domain bounds, extent limits and aspect lock, so a pan stops at a
 * bound. The first pan puts both axes in `fixed` mode, so streamed data no longer refits the view
 * or scrolls it. The handle's `viewport.reset()` restores the initial view and modes.
 *
 * **Touch and page scrolling.** Along each enabled axis the view can still move along, the plugin
 * takes one-finger panning from the browser over the plot area. Where it can't, as on an axis that
 * fits its data, the page scrolls natively instead.
 *
 * **Event surface.** While installed, text selection is off over the plot area. On removal the
 * plugin restores the event surface's cursor, `user-select` and `touch-action`, and its listeners
 * go.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin.
 *
 * @param options - See {@link ChartPanOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartPan'` unless {@link ChartPanOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks(), chartZoom(), chartPan({ y: false })]}
 *   series={series}
 * />
 * ```
 */
export function chartPan<const TName extends string = 'chartPan'>(
  options: ChartPanOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartPanOptions<TName>> {
  return {
    name: options.name ?? ('chartPan' as TName),
    type: 'chartPan',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartPan(ctx, installOptions),
  };
}
