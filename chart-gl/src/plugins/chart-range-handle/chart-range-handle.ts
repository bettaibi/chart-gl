// The range handle (FEAT-033): two draggable vertical handles that define an x-range, with the
// region between them shaded and each value labelled, and an optional fixed reference pair.
// Extracted from time-chart's `plugins/range-handle-plugin.ts` with its behaviour kept, and these
// changes:
// - the handles are keyboard-operable ARIA sliders with a visible focus ring (FR 12);
// - the grips live in the plugin's HTML container, which the core stacks above the event surface,
//   instead of being appended to the shadow root by reaching into the core (AD-004). The pointer is
//   captured on the grip itself, so there are no document listeners, and `document.body`'s cursor
//   is never touched (§3, §20);
// - options change through `update(options)`, keeping the range (FR 13), where legacy mutated its
//   options object in place;
// - drawing happens in the chart's frame, so any number of moves cost one redraw per frame (§13),
//   and labels take the theme's overlay colours and font (FEAT-008);
// - a configurable step replaces legacy's hard-coded `Math.round` (§20).
import type { FeaturePlugin, PluginContext, PluginInstance, ViewportState, ChartLayout, ChartTheme } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  DEFAULT_FIXED_COLOR,
  DEFAULT_HANDLE_COLOR,
  resolveChartRangeHandleOptions,
  type ChartRangeHandleOptions,
  type RangeHandleRange,
  type ResolvedChartRangeHandleOptions,
} from './chart-range-handle-options.js';
import { RangeHandleGrips, type GripValue } from './range-handle-grips.js';
import { RangeHandleView } from './range-handle-view.js';
import { formatValue, moveHandle, sameRange, type HandleSide, type MoveRules } from './range-rules.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/**
 * The runtime API of {@link chartRangeHandle}, which the chart handle's `plugin(name)` returns.
 */
export interface ChartRangeHandleApi {
  /** The current range, in data units, as a new object: `min ≤ max`. */
  getRange(): RangeHandleRange;
  /**
   * Moves the handles to `min` and `max`, in data units, swapped when `min > max`, and redraws on
   * the next frame. Neither callback is called. Nothing is clamped or snapped: not to the data, the
   * fixed range, the widths or the step, as in time-chart. In single-bar mode the bar moves to the
   * middle of the two, so `setRange(v, v)` puts it at `v`. Works while the handles are hidden.
   *
   * A value that isn't a finite number is rejected: development builds throw
   * `ChartGLError('INVALID_DATA')`, production builds ignore the call.
   */
  setRange(min: number, max: number): void;
}

/** Where in the x domain each handle starts, as a fraction, without an initial range (FR 2). */
const DEFAULT_START = 0.25;
const DEFAULT_END = 0.75;

/** A drag under way. */
interface Drag {
  readonly side: 'start' | 'end';
  readonly pointerId: number;
}

/** In single-bar mode, one value: the middle of the range. */
function collapse(range: RangeHandleRange): RangeHandleRange {
  const middle = range.min + (range.max - range.min) / 2;
  return { min: middle, max: middle };
}

function installChartRangeHandle(
  ctx: PluginContext,
  initialOptions: ChartRangeHandleOptions,
): PluginInstance<ChartRangeHandleApi, ChartRangeHandleOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report colours the browser doesn't accept; the defaults are used. */
  const checkColors = (resolved: ResolvedChartRangeHandleOptions): ResolvedChartRangeHandleOptions => {
    const check = <T extends string | undefined>(color: string | undefined, key: string, fallback: T): string | T => {
      if (color === undefined || ctx.parseColor(color) !== undefined) return color ?? fallback;
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError('INVALID_DATA', `${subject}: "${key}" isn't a CSS colour the browser accepts; the default is used.`),
        );
      }
      return fallback;
    };
    const { fixedRange } = resolved;
    return {
      ...resolved,
      handleColor: check(resolved.handleColor, 'handleColor', DEFAULT_HANDLE_COLOR),
      regionColor: check(resolved.regionColor, 'regionColor', undefined),
      fixedRange:
        fixedRange === undefined
          ? undefined
          : {
              ...fixedRange,
              color: check(fixedRange.color, 'fixedRange.color', DEFAULT_FIXED_COLOR),
              regionColor: check(fixedRange.regionColor, 'fixedRange.regionColor', undefined),
            },
    };
  };

  let options = checkColors(resolveChartRangeHandleOptions(initialOptions, subject));

  // --- The range ---------------------------------------------------------------------------------

  /** FR 2: the initial range, or 25% and 75% of the x domain shown now. */
  const initialRange = (): RangeHandleRange => {
    if (options.initialRange !== undefined) return options.initialRange;
    const state = ctx.viewport.state;
    // The chart rejects the plugin on polar charts before installing it; [0, 1] only keeps types whole.
    const [low, high] = state.coordinateSystem === 'cartesian' ? state.x.domain : [0, 1];
    const span = high - low;
    return { min: low + span * DEFAULT_START, max: low + span * DEFAULT_END };
  };

  let range = options.singleBar ? collapse(initialRange()) : initialRange();
  let drag: Drag | undefined;
  let disposed = false;

  /**
   * The data's x extent across every series with data (FR 4.2): each ordered columns series' first
   * and last x, O(1) per series (§13). Other series, unordered or held as a matrix or records, add
   * the chart's own data extent, which the core keeps up to date incrementally; nothing is scanned.
   * `undefined` without data: no extent clamp then (§15).
   */
  const dataExtent = (): readonly [number, number] | undefined => {
    let low = Infinity;
    let high = -Infinity;
    let others = false;
    for (const series of ctx.listSeries()) {
      const { store } = series;
      if (store.kind !== 'columns' || !store.ordered) {
        others = true;
        continue;
      }
      const { x, length } = store;
      if (length === 0) continue;
      const first = x[0];
      const last = x[length - 1];
      if (Number.isFinite(first) && Number.isFinite(last) && first <= last) {
        low = Math.min(low, first);
        high = Math.max(high, last);
      } else {
        others = true;
      }
    }
    if (others) {
      const extent = ctx.viewport.dataExtent().x;
      if (extent !== undefined) {
        low = Math.min(low, extent[0]);
        high = Math.max(high, extent[1]);
      }
    }
    return low <= high ? [low, high] : undefined;
  };

  const moveRules = (): MoveRules => {
    const { fixedRange } = options;
    return {
      step: options.step,
      extent: dataExtent(),
      fixed: options.clampToFixedRange && fixedRange !== undefined ? { min: fixedRange.min, max: fixedRange.max } : undefined,
      singleBar: options.singleBar,
      minWidth: options.minWidth,
      maxWidth: options.maxWidth,
    };
  };

  // --- Callbacks ---------------------------------------------------------------------------------

  /** Whether each callback threw last time: reported once per run of failures, not per move. */
  const failing = { onRangeChange: false, onRangeChangeEnd: false };

  const notify = (key: 'onRangeChange' | 'onRangeChangeEnd'): void => {
    const callback = options[key];
    if (callback === undefined) return;
    try {
      callback({ min: range.min, max: range.max });
      failing[key] = false;
    } catch (error) {
      if (failing[key]) return;
      failing[key] = true;
      ctx.reportError(
        new ChartGLError('PLUGIN_FAILED', `${subject}: the "${key}" function threw; the range is kept.`, { cause: error }),
      );
    }
  };

  // --- Drawing -----------------------------------------------------------------------------------

  const view = new RangeHandleView(ctx.svgGroup);
  view.setStyle(options, ctx.theme);

  /** What was last drawn for: a frame redraws only when one of these changed or `dirty` is set. */
  let drawnState: ViewportState | undefined;
  let drawnLayout: ChartLayout | undefined;
  let drawnTheme: ChartTheme | undefined;
  let dirty = true;

  const invalidate = (): void => {
    dirty = true;
    ctx.requestUpdate();
  };

  /** The value a grip reports, with the values its handle can move between (FR 12). */
  const gripValue = (side: HandleSide, rules: MoveRules): GripValue => {
    const lower = Math.max(rules.extent?.[0] ?? -Infinity, rules.fixed?.min ?? -Infinity);
    const upper = Math.min(rules.extent?.[1] ?? Infinity, rules.fixed?.max ?? Infinity);
    const value = side === 'start' ? range.min : range.max;
    // Each handle moves between the lower bound or the other handle, and the upper bound or the
    // other handle; the single bar between both bounds.
    const min = side === 'start' || options.singleBar ? lower : range.min;
    const max = side === 'end' || options.singleBar ? upper : range.max;
    // A value set outside the bounds by `setRange` still lies within what's reported.
    return {
      value,
      text: formatValue(value),
      min: Number.isFinite(min) ? Math.min(min, value) : undefined,
      max: Number.isFinite(max) ? Math.max(max, value) : undefined,
    };
  };

  const draw = (): void => {
    const scales = ctx.viewport.scales;
    const plot = ctx.layout.plotArea;
    if (!options.visible || scales.coordinateSystem !== 'cartesian' || !(plot.width > 0 && plot.height > 0)) {
      view.hide();
      grips.hide();
      return;
    }
    const left = plot.left;
    const right = plot.left + plot.width;
    // FR 11: a value outside the view is drawn at the nearer plot edge; its label keeps the value.
    const toPixel = (value: number): number => {
      const pixel = scales.x(value);
      if (Number.isNaN(pixel)) return left;
      return Math.max(left, Math.min(right, pixel));
    };
    view.draw({ plot, toPixel, range, options });

    const rules = moveRules();
    grips.setSingle(options.singleBar);
    grips.place('start', toPixel(range.min), plot.top, plot.height, options.hitAreaWidth, gripValue('start', rules));
    if (!options.singleBar) {
      grips.place('end', toPixel(range.max), plot.top, plot.height, options.hitAreaWidth, gripValue('end', rules));
    }
  };

  // Drawn in the frame, after the viewport step has committed this frame's domains and fitted the
  // scales to the layout, so the handles move with the data on the same frame (FR 3).
  ctx.on('frame', () => {
    const state = ctx.viewport.state;
    const layout = ctx.layout;
    const theme = ctx.theme;
    if (!dirty && state === drawnState && layout === drawnLayout && theme === drawnTheme) return;
    dirty = false;
    drawnState = state;
    drawnLayout = layout;
    drawnTheme = theme;
    draw();
  });

  ctx.on('theme', (theme) => {
    view.setStyle(options, theme);
    grips.applyTheme(theme);
    invalidate();
  });

  // --- Dragging and keys -------------------------------------------------------------------------

  /** Applies a move the end user made; `true` if the range changed. */
  const applyMove = (side: HandleSide, target: number): boolean => {
    const next = moveHandle(range, side, target, moveRules());
    if (sameRange(next, range)) return false;
    range = next;
    invalidate();
    notify('onRangeChange');
    return true;
  };

  /** Ends the drag under way, releasing the pointer; `settle` calls `onRangeChangeEnd`. */
  const endDrag = (settle: boolean): void => {
    const active = drag;
    if (active === undefined) return;
    drag = undefined;
    grips.releasePointer(active.pointerId);
    if (settle) notify('onRangeChangeEnd');
  };

  /** The data x under a pointer event, through the viewport's x scale, or `undefined`. */
  const pointerValue = (event: PointerEvent): number | undefined => {
    const scales = ctx.viewport.scales;
    if (scales.coordinateSystem !== 'cartesian') return undefined;
    const plot = ctx.layout.plotArea;
    // The event surface covers the plot area exactly. Scaled by its box, so a CSS transform on the
    // host still maps to the overlay's pixels; a box with no size, as without layout, is unscaled.
    const bounds = ctx.eventSurface.getBoundingClientRect();
    const scale = bounds.width > 0 ? plot.width / bounds.width : 1;
    // A time scale inverts to a Date: its number is the epoch milliseconds the axis holds.
    const value = Number(scales.x.invert(plot.left + (event.clientX - bounds.left) * scale));
    return Number.isFinite(value) ? value : undefined;
  };

  const grips = new RangeHandleGrips(
    ctx.htmlContainer,
    {
      dragStart(side, event) {
        if (!options.visible || drag !== undefined) return;
        drag = { side: options.singleBar ? 'start' : side, pointerId: event.pointerId };
      },
      dragMove(event) {
        const active = drag;
        if (active === undefined || event.pointerId !== active.pointerId) return;
        const value = pointerValue(event);
        if (value !== undefined) applyMove(active.side, value);
      },
      dragEnd(event) {
        if (drag === undefined || event.pointerId !== drag.pointerId) return;
        endDrag(true);
      },
      step(side, direction) {
        if (!options.visible || drag !== undefined) return;
        const handle = options.singleBar ? 'start' : side;
        const current = handle === 'start' ? range.min : range.max;
        // FR 7: a step that moves the handle settles at once.
        if (applyMove(handle, current + direction * options.step)) notify('onRangeChangeEnd');
      },
    },
    ctx.signal,
  );
  grips.applyTheme(ctx.theme);
  grips.setSingle(options.singleBar);

  ctx.requestUpdate();

  // --- Runtime API -------------------------------------------------------------------------------

  const api: ChartRangeHandleApi = {
    getRange() {
      return { min: range.min, max: range.max };
    },
    setRange(min, max) {
      if (!(Number.isFinite(min) && Number.isFinite(max))) {
        if (process.env.NODE_ENV !== 'production') {
          throw new ChartGLError('INVALID_DATA', `${subject}: setRange() takes two finite numbers.`);
        }
        return;
      }
      if (disposed) return;
      const ordered = { min: Math.min(min, max), max: Math.max(min, max) };
      range = options.singleBar ? collapse(ordered) : ordered;
      invalidate();
    },
  };

  return {
    api,

    update(next) {
      const resolved = checkColors(resolveChartRangeHandleOptions(next, subject));
      const previous = options;
      options = resolved;
      // FR 9: hiding ends a drag under way, which settles the range.
      if (!resolved.visible && previous.visible) {
        endDrag(true);
        grips.hide();
        view.hide();
      }
      // FR 6: one bar has one value.
      if (resolved.singleBar && !previous.singleBar) {
        range = collapse(range);
        if (drag !== undefined) drag = { ...drag, side: 'start' };
      }
      // FR 13: everything else keeps the range, `initialRange` included.
      view.setStyle(resolved, ctx.theme);
      invalidate();
    },

    dispose() {
      // FR 14: the pointer is released without calling back; the grips, their stylesheet and the
      // visuals go here, every listener with the context's signal.
      disposed = true;
      endDrag(false);
      grips.remove();
      view.remove();
    },
  };
}

/**
 * Two draggable vertical handles on a Cartesian chart that together define an x-range: a
 * sub-region, an analysis window or a crop (FEAT-033). The area between them is shaded, each
 * handle's value is labelled, and your app is told while the range changes and when it settles.
 *
 * - **Placement.** The handles start at {@link ChartRangeHandleOptions.initialRange}, or at 25% and
 *   75% of the x domain shown when the plugin is installed. Each is a full-height bar
 *   ({@link ChartRangeHandleOptions.handleWidth}, 3 px) with a dot on top, in
 *   {@link ChartRangeHandleOptions.handleColor}. They follow every zoom, pan and resize; a handle
 *   whose value is out of view is drawn at the nearer plot edge, its label still showing its value.
 * - **Dragging.** Press the primary button, or touch, within
 *   {@link ChartRangeHandleOptions.hitAreaWidth} pixels of a handle, where the cursor becomes a
 *   column-resize cursor, and drag. The handle takes the x under the pointer, then: snaps to
 *   {@link ChartRangeHandleOptions.step} (1 by default, as time-chart rounded); stays within the
 *   data's x extent across every series with data; stays inside the fixed range when
 *   {@link ChartRangeHandleOptions.clampToFixedRange} is on; doesn't cross the other handle; and
 *   keeps the range between {@link ChartRangeHandleOptions.minWidth} and
 *   {@link ChartRangeHandleOptions.maxWidth} by moving the dragged handle.
 * - **Keyboard.** Each handle is a slider in the tab order, start before end, with a focus ring in
 *   the theme's `--chartgl-focus-ring-color`. Left and Right Arrow move the focused handle one step,
 *   under the same rules as dragging. Screen readers announce "Range start" or "Range end" and the
 *   value; in single-bar mode there's one handle, "Range position".
 * - **Callbacks.** {@link ChartRangeHandleOptions.onRangeChange} is called whenever a drag or a key
 *   changes the range; {@link ChartRangeHandleOptions.onRangeChangeEnd} once when a drag ends and
 *   after each arrow-key step. Both receive `{ min, max }`.
 * - **Labels.** With {@link ChartRangeHandleOptions.showSelectionLabels} on, the default, each
 *   value is shown just below the plot, on the x axis' tick-label row, in a small box bordered in
 *   the handle colour: whole numbers as they are, others to 2 decimals. On a `time` axis that's
 *   epoch milliseconds. Labels are moved sideways to stay within the plot's width.
 * - **Fixed range.** {@link ChartRangeHandleOptions.fixedRange} draws a second, non-draggable pair of
 *   bars behind the handles, grey by default and optionally dashed, with an optional fill between
 *   them and labels above the plot.
 *
 * **Layout.** Labels are drawn in the chart's padding: below the plot over the x tick labels, and,
 * for the fixed range, above it. The default padding (top 10, bottom 20) clips them; give the chart
 * a bottom padding of about 28 and, with a fixed range, a top padding of about 30.
 *
 * **Coexistence.** The grips sit above the chart's event surface and capture the pointer, so
 * dragging one never pans, zooms, selects or moves the tooltip, whichever plugins are installed. A
 * wheel turned over a grip doesn't zoom either. Elsewhere on the plot, those plugins work as usual.
 *
 * **Theme and parts.** Labels take the theme's overlay background and text colour
 * (`--chartgl-overlay-background`, `--chartgl-overlay-text-color`) and font, and follow
 * `refreshTheme()`. Host CSS reaches the grips through the shadow part `range-handle-grip`, for
 * example to restyle the focus ring.
 *
 * It does no React work while dragging, emits no chart event, and changes nothing outside the
 * chart: no cursor or style on the host page. Cartesian charts only: installing it on a polar chart
 * is rejected with `UNSUPPORTED_COORDINATES`, which development builds throw and production builds
 * report while skipping the plugin. On removal, everything it drew goes, and a drag under way is
 * released without calling back.
 *
 * @param options - See {@link ChartRangeHandleOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartRangeHandle'` unless
 *   {@link ChartRangeHandleOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without reinstalling or losing the range. Its runtime API is
 *   {@link ChartRangeHandleApi}.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   padding={{ bottom: 28 }}
 *   plugins={[
 *     lineChart(),
 *     chartTicks(),
 *     chartPan(),
 *     chartRangeHandle({ onRangeChangeEnd: ({ min, max }) => setWindow([min, max]) }),
 *   ]}
 *   series={series}
 * />
 * ```
 */
export function chartRangeHandle<const TName extends string = 'chartRangeHandle'>(
  options: ChartRangeHandleOptions<TName> = {},
): FeaturePlugin<TName, ChartRangeHandleApi, ChartRangeHandleOptions<TName>> {
  return {
    name: options.name ?? ('chartRangeHandle' as TName),
    type: 'chartRangeHandle',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartRangeHandle(ctx, installOptions),
  };
}
