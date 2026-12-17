import type { CartesianAxis, ScaleType } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/** What a {@link TickFormatter} is told about the tick it formats, besides its value. */
export interface TickFormatContext {
  /** The axis the tick is on. */
  readonly axis: CartesianAxis;
  /** The axis' scale type, which decides what the value means: see {@link TickFormatter}. */
  readonly scaleType: ScaleType;
  /** The tick's position among the ticks being labelled on this axis, from 0. */
  readonly index: number;
  /**
   * The label the axis would show without a formatter: d3's number format for a `linear` axis,
   * d3's multi-scale time format for a `time` axis, and the category label for an `index` axis
   * (the position as a number when the chart type supplies no label). Return it, or build on it,
   * to keep the default.
   */
  readonly defaultLabel: string;
}

/**
 * Formats one tick label. Its return value is rendered as text only, never parsed as HTML
 * (Architecture §11): a formatter returning `"<b>x</b>"` shows those seven characters.
 *
 * @param value - The tick's value in data units: the number itself on a `linear` axis,
 *   milliseconds since the epoch on a `time` axis (`new Date(value)` gives the date), and the
 *   integer category position on an `index` axis.
 * @param context - The axis, its scale type, the tick's position and its default label.
 */
export type TickFormatter = (value: number, context: TickFormatContext) => string;

/**
 * Options for {@link chartTicks}. Every option is optional.
 *
 * Every option is at the top level, so that an inline formatter, re-created on every render, is
 * not a change: the plugin calls the newest one through a stable wrapper (FEAT-009). A new
 * formatter therefore shows from the axes' next redraw, the next time the view, the size, the
 * theme or another option changes.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartTicksOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartTicks'`.
   */
  readonly name?: TName;
  /**
   * Whether to draw the x axis, along the bottom edge of the plot area.
   *
   * @defaultValue `true`.
   */
  readonly showX?: boolean;
  /**
   * Whether to draw the y axis, along the left edge of the plot area.
   *
   * @defaultValue `true`.
   */
  readonly showY?: boolean;
  /**
   * A hint for how many ticks the x axis has: a finite number above 0. d3 picks round values
   * near that count, so the actual count differs.
   *
   * On an `index` axis the ticks step through whole categories, and the hint caps how many there
   * are; labels that would still overlap are thinned further.
   *
   * @defaultValue `undefined`: the scale's default, 10, on `linear` and `time` axes, and every
   * category that fits without overlapping on `index` axes. `chartGrid`'s `xTicks` has the same
   * default, so the grid's vertical lines sit on these ticks.
   */
  readonly xTicks?: number;
  /** A hint for how many ticks the y axis has. See {@link ChartTicksOptions.xTicks}. */
  readonly yTicks?: number;
  /**
   * Formats the x tick labels. See {@link TickFormatter}. A formatter that throws is reported
   * through the chart's `error` event as `PLUGIN_FAILED`, and the axis keeps its previous ticks
   * and labels until a redraw succeeds.
   *
   * @defaultValue `undefined`: the default labels described in {@link TickFormatContext.defaultLabel}.
   */
  readonly xFormat?: TickFormatter;
  /** Formats the y tick labels. See {@link ChartTicksOptions.xFormat}. */
  readonly yFormat?: TickFormatter;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartTicksOptions {
  readonly showX: boolean;
  readonly showY: boolean;
  readonly xTicks: number | undefined;
  readonly yTicks: number | undefined;
  readonly xFormat: TickFormatter | undefined;
  readonly yFormat: TickFormatter | undefined;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveFlag(value: unknown, subject: string, key: string): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

function resolveCount(value: unknown, subject: string, key: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw invalidOption(subject, `"${key}" must be a finite number above 0.`);
  }
  return value;
}

function resolveFormat(value: unknown, subject: string, key: string): TickFormatter | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'function') throw invalidOption(subject, `"${key}" must be a function.`);
  return value as TickFormatter;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartTicks"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartTicksOptions(options: ChartTicksOptions, subject: string): ResolvedChartTicksOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  return {
    showX: resolveFlag(options.showX, subject, 'showX'),
    showY: resolveFlag(options.showY, subject, 'showY'),
    xTicks: resolveCount(options.xTicks, subject, 'xTicks'),
    yTicks: resolveCount(options.yTicks, subject, 'yTicks'),
    xFormat: resolveFormat(options.xFormat, subject, 'xFormat'),
    yFormat: resolveFormat(options.yFormat, subject, 'yFormat'),
  };
}

/** Whether two resolved options draw the same axes. Formatters are stable wrappers: compared by identity. */
export function sameTicksOptions(a: ResolvedChartTicksOptions, b: ResolvedChartTicksOptions): boolean {
  return (
    a.showX === b.showX &&
    a.showY === b.showY &&
    a.xTicks === b.xTicks &&
    a.yTicks === b.yTicks &&
    a.xFormat === b.xFormat &&
    a.yFormat === b.yFormat
  );
}
