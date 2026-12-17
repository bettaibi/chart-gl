import { ChartGLError } from '../../data/chart-gl-error.js';

/** time-chart's handle colour. */
export const DEFAULT_HANDLE_COLOR = '#4285f4';

/** The region's fill opacity when it takes the handle colour: time-chart's `26` hex alpha, about 15%. */
export const DEFAULT_REGION_OPACITY = 0.15;

/** time-chart's handle bar width, in CSS pixels. */
export const DEFAULT_HANDLE_WIDTH = 3;

/** time-chart's grip half-width, in CSS pixels: the grip spans this much on each side of a handle. */
export const DEFAULT_HIT_AREA_WIDTH = 8;

/** The step: time-chart rounded dragged values to whole data units (FEAT-033 §20). */
export const DEFAULT_STEP = 1;

/** time-chart's fixed-range bar colour. */
export const DEFAULT_FIXED_COLOR = '#999';

/** time-chart's fixed-range bar width, in CSS pixels. */
export const DEFAULT_FIXED_WIDTH = 2;

/**
 * A range in data units, `min ≤ max`: what {@link ChartRangeHandleOptions.onRangeChange},
 * {@link ChartRangeHandleOptions.onRangeChangeEnd} and the runtime API's `getRange()` give. On a
 * `time` axis, values are epoch milliseconds.
 */
export interface RangeHandleRange {
  /** The start handle's value: the lower bound. */
  readonly min: number;
  /** The end handle's value: the upper bound. */
  readonly max: number;
}

/**
 * A fixed, non-draggable pair of bars marking a reference interval: {@link ChartRangeHandleOptions.fixedRange}.
 * Drawn behind the draggable handles, each bar with a dot on top and a value label above the plot.
 */
export interface RangeHandleFixedRange {
  /** The left bar's value, in data units. Swapped with `max` when greater. */
  readonly min: number;
  /** The right bar's value, in data units. */
  readonly max: number;
  /**
   * The bars' and dots' colour, and the labels' border: any CSS colour. A colour the browser
   * doesn't accept is reported as `INVALID_DATA` in development builds, and the default is used.
   *
   * @defaultValue `'#999'`, as in time-chart.
   */
  readonly color?: string;
  /**
   * The bars' width, in CSS pixels. A positive number.
   *
   * @defaultValue `2`, as in time-chart.
   */
  readonly width?: number;
  /**
   * The bars' dash pattern, as SVG's `stroke-dasharray` takes it: non-negative numbers separated
   * by commas or spaces, such as `'5,5'`. Empty or left out draws solid bars.
   *
   * @defaultValue `undefined`: solid.
   */
  readonly dashArray?: string;
  /**
   * A fill between the two bars, drawn behind everything else the plugin draws: any CSS colour.
   * It stays when {@link RangeHandleFixedRange.visible} is `false`, as in time-chart.
   *
   * @defaultValue `undefined`: no fill.
   */
  readonly regionColor?: string;
  /**
   * Whether the fixed bars, their dots and their labels are drawn. Clamping
   * ({@link ChartRangeHandleOptions.clampToFixedRange}) applies either way.
   *
   * @defaultValue `true`.
   */
  readonly visible?: boolean;
}

/**
 * Options for {@link chartRangeHandle}. Every option is optional, and each can change on any
 * render: the plugin's `update` applies it without reinstalling and keeps the current range.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)` is
 *   typed.
 */
export interface ChartRangeHandleOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartRangeHandle'`.
   */
  readonly name?: TName;
  /**
   * Whether the handles, the region between them and every label are drawn and respond to the
   * pointer and keyboard. `false` hides them and takes the handles out of the tab order; the range
   * is kept, and `true` shows them again where they were. Hiding during a drag ends the drag,
   * calling `onRangeChangeEnd`.
   *
   * @defaultValue `true`.
   */
  readonly visible?: boolean;
  /**
   * Where the handles start, in data units. Swapped when `min > max`. Read once, when the plugin is
   * installed: changing it later doesn't move the handles; use the runtime API's `setRange` for
   * that. In single-bar mode, the bar starts at the middle of this range.
   *
   * @defaultValue `undefined`: 25% and 75% of the x domain shown when the plugin is installed.
   */
  readonly initialRange?: RangeHandleRange;
  /**
   * Called each time the end user changes the range: on every pointer move during a drag that
   * moves a handle, and on every arrow-key step that moves one. Not called by the runtime API's
   * `setRange`. A new function on every render is fine: the newest one is called.
   *
   * A function that throws is reported through the chart's `error` event as `PLUGIN_FAILED`, once
   * per run of failures; the range is kept.
   *
   * @defaultValue `undefined`: nothing is called.
   */
  readonly onRangeChange?: (range: RangeHandleRange) => void;
  /**
   * Called once when the end user settles the range: when a drag ends (the pointer is released or
   * cancelled), and after every arrow-key step that moves a handle. Not called by `setRange`.
   * Errors are handled as for {@link ChartRangeHandleOptions.onRangeChange}.
   *
   * @defaultValue `undefined`: nothing is called.
   */
  readonly onRangeChangeEnd?: (range: RangeHandleRange) => void;
  /**
   * The colour of the handle bars and dots, and of the value labels' border: any CSS colour. A
   * colour the browser doesn't accept is reported as `INVALID_DATA` in development builds, and the
   * default is used.
   *
   * @defaultValue `'#4285f4'`, as in time-chart.
   */
  readonly handleColor?: string;
  /**
   * The fill of the region between the handles: any CSS colour, drawn as given.
   *
   * @defaultValue `undefined`: the handle colour at 15% opacity, as in time-chart.
   */
  readonly regionColor?: string;
  /**
   * The width of each handle bar, in CSS pixels. A positive number.
   *
   * @defaultValue `3`, as in time-chart.
   */
  readonly handleWidth?: number;
  /**
   * How far the invisible grip that starts a drag reaches on each side of a handle, in CSS pixels.
   * A positive number: the grip is twice this wide.
   *
   * @defaultValue `8`, as in time-chart.
   */
  readonly hitAreaWidth?: number;
  /**
   * Single-bar mode: one bar instead of two, so `min` and `max` are always equal. There's one
   * keyboard-focusable handle. Turning it on at runtime moves the bar to the middle of the current
   * range, without calling a callback.
   *
   * @defaultValue `false`.
   */
  readonly singleBar?: boolean;
  /**
   * Whether each draggable handle's value is labelled, in a small bordered box just below the
   * plot, on the x axis' tick-label row. Fixed-range labels are always drawn when the fixed range
   * is visible.
   *
   * @defaultValue `true`, as in time-chart.
   */
  readonly showSelectionLabels?: boolean;
  /**
   * The narrowest range the end user can make, in data units: a non-negative number. A drag or step
   * that would make it narrower moves the dragged handle away from the other one, even past the
   * data's extent or the fixed range, as in time-chart.
   *
   * @defaultValue `undefined`: no minimum.
   */
  readonly minWidth?: number;
  /**
   * The widest range the end user can make, in data units: a non-negative number, at least
   * `minWidth`. A drag or step that would make it wider stops the dragged handle that far from the
   * other one.
   *
   * @defaultValue `undefined`: no maximum.
   */
  readonly maxWidth?: number;
  /**
   * A second, non-draggable pair of bars marking a reference interval. See
   * {@link RangeHandleFixedRange}.
   *
   * @defaultValue `undefined`: none.
   */
  readonly fixedRange?: RangeHandleFixedRange;
  /**
   * Whether the end user is kept inside the fixed range: the start handle can't go below
   * `fixedRange.min`, nor the end handle above `fixedRange.max`, and in single-bar mode the bar stays
   * between both. Ignored without `fixedRange`. `setRange` isn't clamped.
   *
   * @defaultValue `false`.
   */
  readonly clampToFixedRange?: boolean;
  /**
   * What dragged values snap to, and how far an arrow key moves a handle, in data units: a positive
   * number. Dragged values are rounded to the nearest multiple of it. Make it smaller for fractional
   * x data, such as `0.01` for data between 0 and 1.
   *
   * @defaultValue `1`: whole data units, as time-chart rounded.
   */
  readonly step?: number;
}

/** {@link RangeHandleFixedRange} as the plugin uses it: validated, ordered, with defaults applied. */
export interface ResolvedFixedRange {
  readonly min: number;
  readonly max: number;
  readonly color: string;
  readonly width: number;
  readonly dashArray: string | undefined;
  readonly regionColor: string | undefined;
  readonly visible: boolean;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartRangeHandleOptions {
  readonly visible: boolean;
  readonly initialRange: RangeHandleRange | undefined;
  readonly onRangeChange: ((range: RangeHandleRange) => void) | undefined;
  readonly onRangeChangeEnd: ((range: RangeHandleRange) => void) | undefined;
  readonly handleColor: string;
  readonly regionColor: string | undefined;
  readonly handleWidth: number;
  readonly hitAreaWidth: number;
  readonly singleBar: boolean;
  readonly showSelectionLabels: boolean;
  readonly minWidth: number | undefined;
  readonly maxWidth: number | undefined;
  readonly fixedRange: ResolvedFixedRange | undefined;
  readonly clampToFixedRange: boolean;
  readonly step: number;
}

/** A dash pattern: non-negative numbers separated by commas or whitespace. */
const DASH_ARRAY_PATTERN = /^\s*(?:\d+(?:\.\d+)?|\.\d+)(?:(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?|\.\d+))*\s*$/;

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** An optional string option: `undefined`, or blank, gives `undefined`. */
function optionalColor(value: unknown, key: string, subject: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalidOption(subject, `"${key}" must be a CSS colour string.`);
  return value.trim() === '' ? undefined : value;
}

function optionalWidth(value: unknown, key: string, subject: string): number | undefined {
  if (value === undefined) return undefined;
  if (!(isFiniteNumber(value) && value >= 0)) throw invalidOption(subject, `"${key}" must be a finite number of 0 or more.`);
  return value;
}

function positive(value: unknown, fallback: number, key: string, subject: string): number {
  if (value === undefined) return fallback;
  if (!(isFiniteNumber(value) && value > 0)) throw invalidOption(subject, `"${key}" must be a finite number greater than 0.`);
  return value;
}

function boolean(value: unknown, fallback: boolean, key: string, subject: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

function resolveRange(value: unknown, key: string, subject: string): RangeHandleRange | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw invalidOption(subject, `"${key}" must be an object with finite "min" and "max".`);
  }
  const { min, max } = value as { min?: unknown; max?: unknown };
  if (!isFiniteNumber(min) || !isFiniteNumber(max)) {
    throw invalidOption(subject, `"${key}" must be an object with finite "min" and "max".`);
  }
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

function resolveFixedRange(value: unknown, subject: string): ResolvedFixedRange | undefined {
  const range = resolveRange(value, 'fixedRange', subject);
  if (range === undefined) return undefined;
  const fixed = value as RangeHandleFixedRange;
  const { dashArray } = fixed;
  if (dashArray !== undefined && typeof dashArray !== 'string') {
    throw invalidOption(subject, '"fixedRange.dashArray" must be a string.');
  }
  const dash = dashArray === undefined || dashArray.trim() === '' ? undefined : dashArray.trim();
  if (dash !== undefined && !DASH_ARRAY_PATTERN.test(dash)) {
    throw invalidOption(subject, '"fixedRange.dashArray" must be non-negative numbers separated by commas or spaces.');
  }
  return {
    min: range.min,
    max: range.max,
    color: optionalColor(fixed.color, 'fixedRange.color', subject) ?? DEFAULT_FIXED_COLOR,
    width: positive(fixed.width, DEFAULT_FIXED_WIDTH, 'fixedRange.width', subject),
    dashArray: dash,
    regionColor: optionalColor(fixed.regionColor, 'fixedRange.regionColor', subject),
    visible: boolean(fixed.visible, true, 'fixedRange.visible', subject),
  };
}

function callback(value: unknown, key: string, subject: string): ((range: RangeHandleRange) => void) | undefined {
  if (value !== undefined && typeof value !== 'function') throw invalidOption(subject, `"${key}" must be a function.`);
  return value as ((range: RangeHandleRange) => void) | undefined;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartRangeHandle"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartRangeHandleOptions(
  options: ChartRangeHandleOptions,
  subject: string,
): ResolvedChartRangeHandleOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const minWidth = optionalWidth(options.minWidth, 'minWidth', subject);
  const maxWidth = optionalWidth(options.maxWidth, 'maxWidth', subject);
  if (minWidth !== undefined && maxWidth !== undefined && minWidth > maxWidth) {
    throw invalidOption(subject, '"minWidth" must not be greater than "maxWidth".');
  }
  return {
    visible: boolean(options.visible, true, 'visible', subject),
    initialRange: resolveRange(options.initialRange, 'initialRange', subject),
    onRangeChange: callback(options.onRangeChange, 'onRangeChange', subject),
    onRangeChangeEnd: callback(options.onRangeChangeEnd, 'onRangeChangeEnd', subject),
    handleColor: optionalColor(options.handleColor, 'handleColor', subject) ?? DEFAULT_HANDLE_COLOR,
    regionColor: optionalColor(options.regionColor, 'regionColor', subject),
    handleWidth: positive(options.handleWidth, DEFAULT_HANDLE_WIDTH, 'handleWidth', subject),
    hitAreaWidth: positive(options.hitAreaWidth, DEFAULT_HIT_AREA_WIDTH, 'hitAreaWidth', subject),
    singleBar: boolean(options.singleBar, false, 'singleBar', subject),
    showSelectionLabels: boolean(options.showSelectionLabels, true, 'showSelectionLabels', subject),
    minWidth,
    maxWidth,
    fixedRange: resolveFixedRange(options.fixedRange, subject),
    clampToFixedRange: boolean(options.clampToFixedRange, false, 'clampToFixedRange', subject),
    step: positive(options.step, DEFAULT_STEP, 'step', subject),
  };
}
