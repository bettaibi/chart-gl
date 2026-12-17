// The range selector (FEAT-032): the end user Shift-drags a box over the plot, the host app receives
// the box's data-space range, and a panel shows count, min, max, mean and median per visible series.
// Extracted from time-chart's `plugins/range-selector-plugin.ts`, with the changes the architecture
// asks for:
// - the panel is built with text-only DOM APIs and styled through CSSOM from the theme's overlay
//   colours, where legacy assigned an HTML string holding series names to `innerHTML` (§7, §11);
// - statistics loop over the stores with binary search for ordered x, where legacy built per-point
//   objects and spread them into `Math.min`, which overflows the call stack on large selections;
// - the box is drawn exactly under the pointer and the range is read from those same pixels: legacy
//   measured the pointer relative to the plot area but drew and inverted host-relative, offsetting
//   both by the padding;
// - the drag is claimed through the core's gesture arbiter (FEAT-005 FR 27–30), so it never pans,
//   and every listener goes with the plugin's signal, the document `keyup` one included.
import type {
  FeaturePlugin,
  GestureHandlers,
  PluginContext,
  PluginInstance,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  DEFAULT_BRUSH_COLOR,
  resolveChartRangeSelectorOptions,
  type ChartRangeSelectorOptions,
  type ResolvedChartRangeSelectorOptions,
  type SelectedRange,
} from './chart-range-selector-options.js';
import { RangeBox } from './range-box.js';
import { computeRangeStatistics, MedianScratch } from './range-statistics.js';
import { StatisticsPanel, type SeriesStatisticsModel } from './statistics-panel.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/**
 * The runtime API of {@link chartRangeSelector}, which the chart handle's `plugin(name)` returns.
 */
export interface ChartRangeSelectorApi {
  /**
   * Clears the selection rectangle and the statistics panel, and cancels a selection under way.
   * `onRangeSelected` isn't called.
   */
  reset(): void;
}

/**
 * A release whose drag is under this many CSS pixels both across and down is a click, which clears
 * the selection (FR 4), as in time-chart.
 */
const CLICK_SIZE = 5;

/** A property's inline value and priority, to put back when the gesture ends. */
interface SavedStyle {
  readonly value: string;
  readonly priority: string;
}

/** The gesture's styles: a crosshair cursor, and no page text selection from the Shift-drag. */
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
  readonly saved: readonly SavedStyle[];
}

function installChartRangeSelector(
  ctx: PluginContext,
  initialOptions: ChartRangeSelectorOptions,
): PluginInstance<ChartRangeSelectorApi, ChartRangeSelectorOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report a brush colour the browser doesn't accept; the default is used. */
  const checkColor = (resolved: ResolvedChartRangeSelectorOptions): ResolvedChartRangeSelectorOptions => {
    if (ctx.parseColor(resolved.brushColor) !== undefined) return resolved;
    if (process.env.NODE_ENV !== 'production') {
      ctx.reportError(
        new ChartGLError(
          'INVALID_DATA',
          `${subject}: "brushColor" isn't a CSS colour the browser accepts; the default colour is used.`,
        ),
      );
    }
    return { ...resolved, brushColor: DEFAULT_BRUSH_COLOR };
  };

  let options = checkColor(resolveChartRangeSelectorOptions(initialOptions, subject));
  const surface = ctx.eventSurface;
  const document = surface.ownerDocument;

  const box = new RangeBox(ctx);
  box.setStyle(options.brushColor, options.brushOpacity);
  const panel = new StatisticsPanel(ctx.htmlContainer);
  panel.applyTheme(ctx.theme);
  panel.fitHeight(ctx.layout.height);

  /** The completed selection, in data units, or `null` when there's none. */
  let selection: SelectedRange | null = null;
  let gesture: Gesture | undefined;

  // --- Pixels and data ---------------------------------------------------------------------------

  /** A pointer event's position in plot-area pixels, measured against the event surface's box. */
  const plotPosition = (event: PointerEvent): [number, number] | undefined => {
    const bounds = surface.getBoundingClientRect();
    const { width, height } = ctx.layout.plotArea;
    if (!(width > 0 && height > 0)) return undefined;
    // The event surface covers the plot area exactly, so this is plot-relative: no padding to add
    // or subtract. Scaled by the box, so a CSS transform on the host still maps to plot pixels; a
    // box with no size, as without layout, is taken as unscaled.
    const scaleX = bounds.width > 0 ? width / bounds.width : 1;
    const scaleY = bounds.height > 0 ? height / bounds.height : 1;
    return [(event.clientX - bounds.left) * scaleX, (event.clientY - bounds.top) * scaleY];
  };

  const insidePlot = (x: number, y: number): boolean => {
    const { width, height } = ctx.layout.plotArea;
    return x >= 0 && x <= width && y >= 0 && y <= height;
  };

  /**
   * The data range under a box between two corners in plot-area pixels, through the viewport's
   * scales, which map data to the SVG overlay's pixels: the same pixels the box is drawn in.
   * `undefined` when the view can't map it.
   */
  const rangeOf = (x0: number, y0: number, x1: number, y1: number): SelectedRange | undefined => {
    const scales = ctx.viewport.scales;
    if (scales.coordinateSystem !== 'cartesian') return undefined;
    const { left, top } = ctx.layout.plotArea;
    // A time scale inverts to a Date: its number is the epoch milliseconds the axis holds.
    const xa = Number(scales.x.invert(left + x0));
    const xb = Number(scales.x.invert(left + x1));
    const ya = scales.y.invert(top + y0);
    const yb = scales.y.invert(top + y1);
    if (![xa, xb, ya, yb].every(Number.isFinite)) return undefined;
    return { xMin: Math.min(xa, xb), xMax: Math.max(xa, xb), yMin: Math.min(ya, yb), yMax: Math.max(ya, yb) };
  };

  /**
   * Draws the completed selection where its data range lies in the current view, clipped to the
   * plot area, so it stays on the same data through zoom, pan and resize (§15).
   */
  const drawSelection = (): void => {
    if (selection === null) return;
    const scales = ctx.viewport.scales;
    if (scales.coordinateSystem !== 'cartesian') {
      box.hide();
      return;
    }
    const { left, top, width, height } = ctx.layout.plotArea;
    const xa = scales.x(selection.xMin);
    const xb = scales.x(selection.xMax);
    const ya = scales.y(selection.yMin);
    const yb = scales.y(selection.yMax);
    const x0 = Math.max(Math.min(xa, xb), left);
    const x1 = Math.min(Math.max(xa, xb), left + width);
    const y0 = Math.max(Math.min(ya, yb), top);
    const y1 = Math.min(Math.max(ya, yb), top + height);
    // Out of view, or a view that can't map it: nothing to draw until it's back.
    if (!(x1 >= x0 && y1 >= y0)) {
      box.hide();
      return;
    }
    box.draw(x0, y0, x1, y1);
  };

  // --- Selection and statistics ------------------------------------------------------------------

  /** Opens the panel for the selection, or hides it when no visible series has a point inside. */
  const showStatistics = (range: SelectedRange): void => {
    const scratch = new MedianScratch();
    const models: SeriesStatisticsModel[] = [];
    for (const series of ctx.listSeries()) {
      // Matrix and records series hold no x/y columns to select over (FR 7).
      if (!series.visible || series.store.kind !== 'columns') continue;
      const statistics = computeRangeStatistics(series.store, range, scratch);
      if (statistics !== undefined) models.push({ name: series.name, color: series.color, statistics });
    }
    if (models.length === 0) {
      panel.hide();
      return;
    }
    panel.fitHeight(ctx.layout.height);
    panel.show(range, models, ctx.theme);
  };

  /** Clears the rectangle and the panel. */
  const clearSelection = (): void => {
    selection = null;
    box.hide();
    panel.hide();
  };

  const complete = (range: SelectedRange): void => {
    selection = range;
    drawSelection();
    const callback = options.onRangeSelected;
    if (callback !== undefined) {
      try {
        callback({ ...range });
      } catch (error) {
        ctx.reportError(
          new ChartGLError('PLUGIN_FAILED', `${subject}: the "onRangeSelected" function threw; the selection is kept.`, {
            cause: error,
          }),
        );
      }
      // The callback may have reset the selection or started another one through the API.
      if (selection !== range) return;
    }
    if (options.showStatistics) showStatistics(range);
  };

  // --- The gesture -------------------------------------------------------------------------------

  const endGesture = (): void => {
    const active = gesture;
    if (active === undefined) return;
    gesture = undefined;
    GESTURE_STYLES.forEach(([property], index) => {
      const saved = active.saved[index];
      if (saved.value === '') surface.style.removeProperty(property);
      else surface.style.setProperty(property, saved.value, saved.priority);
    });
  };

  /** Cancels the drag under way: the rectangle goes and nothing is reported (FR 3). */
  const cancelGesture = (): void => {
    if (gesture === undefined) return;
    endGesture();
    box.hide();
  };

  const drawGesture = (active: Gesture, x: number, y: number): void => {
    const { left, top } = ctx.layout.plotArea;
    box.draw(left + active.startX, top + active.startY, left + x, top + y);
  };

  const handlers: GestureHandlers = {
    start(event) {
      cancelGesture();
      // FR 9: a new selection replaces the previous rectangle and panel.
      clearSelection();
      const position = plotPosition(event);
      if (position === undefined) return;
      const saved = GESTURE_STYLES.map(([property]) => ({
        value: surface.style.getPropertyValue(property),
        priority: surface.style.getPropertyPriority(property),
      }));
      for (const [property, value] of GESTURE_STYLES) surface.style.setProperty(property, value);
      const [x, y] = position;
      gesture = { pointerId: event.pointerId, startX: x, startY: y, saved };
      drawGesture(gesture, x, y);
    },
    move(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      // Shift released while the window didn't see the `keyup`, such as after a focus change.
      if (!event.shiftKey) {
        cancelGesture();
        return;
      }
      const position = plotPosition(event);
      // The core captures the pointer, so leaving the plot area shows up here, not as `pointerleave`.
      if (position === undefined || !insidePlot(position[0], position[1])) {
        cancelGesture();
        return;
      }
      drawGesture(active, position[0], position[1]);
    },
    end(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      // Released without Shift, or outside the plot area: cancelled (FR 3).
      const position = event.shiftKey ? plotPosition(event) : undefined;
      if (position === undefined || !insidePlot(position[0], position[1])) {
        cancelGesture();
        return;
      }
      endGesture();
      const [x, y] = position;
      // FR 4: a release this close to the start is a click, which leaves nothing selected. The
      // previous selection was cleared when the drag started.
      if (Math.abs(x - active.startX) < CLICK_SIZE && Math.abs(y - active.startY) < CLICK_SIZE) {
        clearSelection();
        return;
      }
      const range = rangeOf(active.startX, active.startY, x, y);
      if (range === undefined) {
        clearSelection();
        return;
      }
      complete(range);
    },
    cancel: cancelGesture,
  };

  // Shift + primary-button drags only, with no other modifier: chartPan takes plain drags and
  // chartSelect Alt + drags by default, so each gesture reaches one plugin (FR 12). Touch contacts
  // carry no modifier, so they never start a selection.
  ctx.onGesture({ buttons: [0], modifiers: ['shift'], pointerTypes: ['mouse', 'pen'] }, handlers);

  // Releasing Shift cancels the drag (FR 3). Released with the plugin's signal (FR 14).
  document.addEventListener(
    'keyup',
    (event) => {
      if (event.key === 'Shift') cancelGesture();
    },
    { signal: ctx.signal },
  );

  // The completed box follows its data range through zoom, pan and resize.
  ctx.on('viewport', drawSelection);
  ctx.on('resize', (layout) => {
    panel.fitHeight(layout.height);
    drawSelection();
  });
  ctx.on('theme', (theme) => panel.applyTheme(theme));

  // --- Runtime API -------------------------------------------------------------------------------

  const api: ChartRangeSelectorApi = {
    reset() {
      cancelGesture();
      clearSelection();
    },
  };

  return {
    api,

    update(next) {
      const resolved = checkColor(resolveChartRangeSelectorOptions(next, subject));
      const previous = options;
      options = resolved;
      if (resolved.brushColor !== previous.brushColor || resolved.brushOpacity !== previous.brushOpacity) {
        box.setStyle(resolved.brushColor, resolved.brushOpacity);
      }
      // FR 11: the selection is kept; the panel follows the statistics option.
      if (resolved.showStatistics !== previous.showStatistics) {
        if (!resolved.showStatistics) panel.hide();
        else if (selection !== null) showStatistics(selection);
      }
    },

    dispose() {
      // FR 14: the rectangle, the panel and the gesture's styles go here; every listener, the
      // document's `keyup` included, and the gesture registration go with the context's signal.
      endGesture();
      box.remove();
      panel.remove();
      selection = null;
    },
  };
}

/**
 * A range selector for Cartesian charts (FEAT-032): the end user holds Shift and drags a box over
 * the plot, your app receives the box's range in data units, and a panel shows summary statistics
 * of the points inside.
 *
 * - **Selecting.** Shift + primary-button drag, starting inside the plot area. A translucent,
 *   dash-outlined rectangle follows the pointer from where the drag started. On release, with Shift
 *   still held, it stays in place, and {@link ChartRangeSelectorOptions.onRangeSelected} receives
 *   `{ xMin, xMax, yMin, yMax }`: the absolute data values under the rectangle's edges, ordered
 *   whichever way the drag went. On a `time` axis, x values are epoch milliseconds.
 * - **Cancelling.** Releasing Shift, releasing the button without Shift, or moving the pointer out
 *   of the plot area cancels the drag: the rectangle goes and nothing is reported.
 * - **Clearing.** A Shift-click, a release less than 5 pixels from the start both across and
 *   down, clears the selection and the panel without calling `onRangeSelected`, as does the
 *   runtime API's `reset()`. Starting a new selection replaces the previous one.
 * - **Statistics.** With {@link ChartRangeSelectorOptions.showStatistics} on, the default, a
 *   completed selection opens a panel in the chart's top-left corner: a "Range Statistics" title,
 *   the X and Y ranges to 2 decimals and, for each visible series with at least one point inside
 *   the box on both axes, its name in its colour, then Points, Min, Max, Mean and Median of y to 4
 *   decimals. Points with a non-finite y are left out. The panel stays hidden when no series has a
 *   point inside, and scrolls when its content doesn't fit. Statistics use each series' own y
 *   values, stacked charts included; series held as matrix or records stores, such as heatmaps,
 *   aren't included. They're computed once, when the selection completes, and stay as computed if
 *   series change afterwards.
 * - **Scale.** Each statistic is exact. Ordered series find the points in the box's x range by
 *   binary search; others are scanned once. The median copies the values inside the box into one
 *   typed array and selects the middle in linear time, so a box over ten million points takes
 *   tens of milliseconds and 40 MB for that moment, without a stack overflow.
 * - **Zoom and pan.** The completed rectangle stays on the same data range when the view changes,
 *   clipped to the plot area.
 *
 * **Coexistence.** It claims Shift + primary-button drags through the chart's gesture arbiter, so
 * with `chartPan` installed a Shift-drag selects without panning and a plain drag pans without
 * selecting. `chartSelect`'s default Alt + drag doesn't collide either. Touch contacts carry no
 * modifier key, so a selection can't start from a touch screen.
 *
 * **Text, never HTML.** Series names are rendered as text: a series named `<b>Loss</b>` shows those
 * eleven characters. Colours are applied through CSSOM.
 *
 * **Theme and parts.** The rectangle's colour and fill opacity come from
 * {@link ChartRangeSelectorOptions.brushColor} and {@link ChartRangeSelectorOptions.brushOpacity}.
 * The panel takes the theme's overlay colours and font (`--chartgl-overlay-background`,
 * `--chartgl-overlay-border-color`, `--chartgl-overlay-text-color`, `--chartgl-font-family`,
 * `--chartgl-font-size`) and follows `refreshTheme()`. Host CSS styles it through these shadow
 * parts: `range-statistics` (the panel), `range-statistics-title`, `range-statistics-ranges`,
 * `range-statistics-series`, `range-statistics-name` and `range-statistics-values`.
 *
 * Selection is a pointer gesture: there's no keyboard equivalent in this version, and the panel
 * isn't announced to screen readers. It emits no chart event: point-index selection is
 * `chartSelect`'s. Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. On removal, its rectangle, panel and listeners go.
 *
 * @param options - See {@link ChartRangeSelectorOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartRangeSelector'` unless
 *   {@link ChartRangeSelectorOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without reinstalling or losing the selection. Its runtime API is
 *   {@link ChartRangeSelectorApi}.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     lineChart(),
 *     chartTicks(),
 *     chartPan(),
 *     chartRangeSelector({ onRangeSelected: ({ xMin, xMax }) => setWindow([xMin, xMax]) }),
 *   ]}
 *   series={series}
 * />
 * ```
 */
export function chartRangeSelector<const TName extends string = 'chartRangeSelector'>(
  options: ChartRangeSelectorOptions<TName> = {},
): FeaturePlugin<TName, ChartRangeSelectorApi, ChartRangeSelectorOptions<TName>> {
  return {
    name: options.name ?? ('chartRangeSelector' as TName),
    type: 'chartRangeSelector',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartRangeSelector(ctx, installOptions),
  };
}
