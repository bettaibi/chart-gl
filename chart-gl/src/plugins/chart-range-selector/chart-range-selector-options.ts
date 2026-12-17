import { ChartGLError } from '../../data/chart-gl-error.js';

/** time-chart's brush colour (`#4285f4`), the rectangle's fill and dashed outline. */
export const DEFAULT_BRUSH_COLOR = '#4285f4';

/** time-chart's brush fill opacity. */
export const DEFAULT_BRUSH_OPACITY = 0.2;

/**
 * A range the end user selected, in data units: what {@link ChartRangeSelectorOptions.onRangeSelected}
 * receives. Each pair is ordered, `xMin ≤ xMax` and `yMin ≤ yMax`, whichever way the drag went, and
 * holds absolute data values, the values the axes show: on a `time` axis, epoch milliseconds.
 */
export interface SelectedRange {
  /** The x value under the box's left edge. */
  readonly xMin: number;
  /** The x value under the box's right edge. */
  readonly xMax: number;
  /** The y value under the box's bottom edge. */
  readonly yMin: number;
  /** The y value under the box's top edge. */
  readonly yMax: number;
}

/**
 * Options for {@link chartRangeSelector}. Every option is optional, and each can change on any
 * render: the plugin's `update` applies it without reinstalling and keeps a completed selection.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)` is
 *   typed.
 */
export interface ChartRangeSelectorOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartRangeSelector'`.
   */
  readonly name?: TName;
  /**
   * Called once each time the end user completes a selection, with the selected range in data
   * units. Not called for a cancelled drag, a Shift-click that clears, or the runtime API's
   * `reset()`. A new function on every render is fine: the newest one is called.
   *
   * A function that throws is reported through the chart's `error` event as `PLUGIN_FAILED`; the
   * selection and its statistics are kept.
   *
   * @defaultValue `undefined`: nothing is called.
   */
  readonly onRangeSelected?: (range: SelectedRange) => void;
  /**
   * Whether a completed selection opens the statistics panel: per visible series with points in
   * the box, the point count and the min, max, mean and median of y. Turning it off hides the
   * panel; turning it on while a selection is shown opens it for that selection.
   *
   * @defaultValue `true`, as in time-chart.
   */
  readonly showStatistics?: boolean;
  /**
   * The colour of the selection rectangle's fill and dashed outline: any CSS colour. A colour the
   * browser doesn't accept is reported as `INVALID_DATA` in development builds, and the default
   * is used instead.
   *
   * @defaultValue `'#4285f4'`, as in time-chart.
   */
  readonly brushColor?: string;
  /**
   * The opacity of the selection rectangle's fill, from 0 to 1. The outline is always opaque.
   *
   * @defaultValue `0.2`, as in time-chart.
   */
  readonly brushOpacity?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartRangeSelectorOptions {
  readonly onRangeSelected: ((range: SelectedRange) => void) | undefined;
  readonly showStatistics: boolean;
  readonly brushColor: string;
  readonly brushOpacity: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartRangeSelector"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartRangeSelectorOptions(
  options: ChartRangeSelectorOptions,
  subject: string,
): ResolvedChartRangeSelectorOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { onRangeSelected, showStatistics = true, brushColor, brushOpacity = DEFAULT_BRUSH_OPACITY } = options;
  if (onRangeSelected !== undefined && typeof onRangeSelected !== 'function') {
    throw invalidOption(subject, '"onRangeSelected" must be a function.');
  }
  if (typeof showStatistics !== 'boolean') throw invalidOption(subject, '"showStatistics" must be a boolean.');
  if (brushColor !== undefined && typeof brushColor !== 'string') {
    throw invalidOption(subject, '"brushColor" must be a CSS colour string.');
  }
  if (!(typeof brushOpacity === 'number' && brushOpacity >= 0 && brushOpacity <= 1)) {
    throw invalidOption(subject, '"brushOpacity" must be a number from 0 to 1.');
  }
  return {
    onRangeSelected,
    showStatistics,
    brushColor: brushColor === undefined || brushColor.trim() === '' ? DEFAULT_BRUSH_COLOR : brushColor,
    brushOpacity,
  };
}
