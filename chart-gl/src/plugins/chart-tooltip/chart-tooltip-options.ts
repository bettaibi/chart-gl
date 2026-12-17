import type { Hit, PlotPoint, XScaleType } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * The header's default x label: time-chart's. Set {@link ChartTooltipOptions.xLabel} to `''` to
 * show the x value alone (FEAT-013 §20: kept as legacy until the user decides).
 */
export const DEFAULT_X_LABEL = 'X';

/** time-chart's distance between the pointer and the panel, in CSS pixels. */
export const DEFAULT_OFFSET = 12;

/** What a {@link TooltipXFormatter} is told about the x value it formats, besides the value. */
export interface TooltipXFormatContext {
  /** The x axis' scale type, which decides what the value means: see {@link TooltipXFormatter}. */
  readonly scaleType: XScaleType;
  /**
   * What the header would show without a formatter: the browser's locale number format for a
   * `linear` axis, its locale date and time format for a `time` axis, and the category label for
   * an `index` axis (the category position as a number when the chart type supplies no label).
   * Return it, or build on it, to keep the default.
   */
  readonly defaultLabel: string;
}

/**
 * Formats the x value in the tooltip's header: the pointer's position on the x axis. What it
 * returns is rendered as text only, never parsed as HTML (Architecture §11).
 *
 * @param value - The pointer's x in data units, not rounded: the number itself on a `linear` axis,
 *   milliseconds since the epoch on a `time` axis (`new Date(value)` gives the date), and the
 *   fractional category position on an `index` axis (`Math.round(value)` gives the category).
 * @param context - The axis' scale type and the default label.
 */
export type TooltipXFormatter = (value: number, context: TooltipXFormatContext) => string;

/** What a {@link TooltipValueFormatter} is told about the value it formats, besides the value. */
export interface TooltipValueFormatContext {
  /**
   * The hit the row is for: its plugin, series, index and every value it carries, such as a pie
   * slice's share alongside its value.
   */
  readonly hit: Hit;
  /** Which of the hit's values is formatted: `'y'`, or `'value'` for hits without a `y`. */
  readonly key: string;
  /** What the row would show without a formatter: the value in the browser's locale number format. */
  readonly defaultLabel: string;
}

/**
 * Formats a row's value. What it returns is rendered as text only, never parsed as HTML
 * (Architecture §11): a formatter returning `"<b>1</b>"` shows those eight characters.
 *
 * @param value - The hit's `y` value, or its `value` when it has no `y`.
 * @param context - The hit, which value is formatted, and the default label.
 */
export type TooltipValueFormatter = (value: number, context: TooltipValueFormatContext) => string;

/**
 * Looks up a per-point label, such as a design ID, by series and point index, so a chart of 10M
 * points needs no object per point (Architecture §10, Per-point metadata). What it returns is
 * shown next to the series' name, as text only, never parsed as HTML.
 *
 * @param seriesId - The id of the series the hit belongs to.
 * @param index - The hit's index in that series' store: the point index for a columns store.
 * @param hit - The whole hit, for its plugin and values.
 * @returns The label, or `undefined` or `''` for no label on this row.
 */
export type TooltipPointLabel = (seriesId: string, index: number, hit: Hit) => string | undefined;

/**
 * Builds the tooltip's whole content, in place of the default header and rows. Called at most once
 * per animation frame, only while something is under the pointer.
 *
 * Return a DOM `Node` you built, such as an element made with `document.createElement` and filled
 * through `textContent`, or a string, which is shown as text, never parsed as HTML (Architecture
 * §11). There's no HTML-string form. Returning the same node as the previous call leaves it in
 * place, so a function may keep one node and update it.
 *
 * @param hits - What is under the pointer: every chart-type plugin's hits, in plugin order and
 *   then in each plugin's order. Never empty.
 * @param pointer - The pointer's position in plot-area pixels, from the plot area's top-left corner.
 */
export type TooltipContentFunction = (hits: readonly Hit[], pointer: PlotPoint) => Node | string;

/**
 * Options for {@link chartTooltip}. Every option is optional.
 *
 * Every option is at the top level, so that an inline function, re-created on every render, isn't
 * a change: the plugin calls the newest one through a stable wrapper (FEAT-009), from the next
 * frame the pointer moves in.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartTooltipOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartTooltip'`.
   */
  readonly name?: TName;
  /**
   * The label before the x value in the header, on Cartesian charts. Rendered as text only. `''`
   * shows the x value alone.
   *
   * @defaultValue `'X'`, as in time-chart.
   */
  readonly xLabel?: string;
  /**
   * Formats the header's x value. See {@link TooltipXFormatter}.
   *
   * @defaultValue `undefined`: the default label described in
   * {@link TooltipXFormatContext.defaultLabel}.
   */
  readonly xFormat?: TooltipXFormatter;
  /**
   * Formats each row's value. See {@link TooltipValueFormatter}.
   *
   * @defaultValue `undefined`: the browser's locale number format, such as `1,234.568`.
   */
  readonly valueFormat?: TooltipValueFormatter;
  /**
   * Looks up a label per point, shown in each row next to the series' name. See
   * {@link TooltipPointLabel}.
   *
   * @defaultValue `undefined`: rows show no point label.
   */
  readonly getPointLabel?: TooltipPointLabel;
  /**
   * Replaces the default header and rows with your own content. See {@link TooltipContentFunction}.
   * `xLabel`, `xFormat`, `valueFormat` and `getPointLabel` don't apply while it's set.
   *
   * @defaultValue `undefined`: the default content.
   */
  readonly content?: TooltipContentFunction;
  /**
   * The distance between the pointer and the panel's nearest corner, in CSS pixels: a finite
   * number of at least 0.
   *
   * @defaultValue `12`, as in time-chart.
   */
  readonly offset?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartTooltipOptions {
  readonly xLabel: string;
  readonly xFormat: TooltipXFormatter | undefined;
  readonly valueFormat: TooltipValueFormatter | undefined;
  readonly getPointLabel: TooltipPointLabel | undefined;
  readonly content: TooltipContentFunction | undefined;
  readonly offset: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveFunction<T>(value: unknown, subject: string, key: string): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'function') throw invalidOption(subject, `"${key}" must be a function.`);
  return value as T;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartTooltip"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartTooltipOptions(options: ChartTooltipOptions, subject: string): ResolvedChartTooltipOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { xLabel = DEFAULT_X_LABEL, offset = DEFAULT_OFFSET } = options;
  if (typeof xLabel !== 'string') throw invalidOption(subject, '"xLabel" must be a string.');
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) {
    throw invalidOption(subject, '"offset" must be a finite number of at least 0.');
  }
  return {
    xLabel,
    xFormat: resolveFunction<TooltipXFormatter>(options.xFormat, subject, 'xFormat'),
    valueFormat: resolveFunction<TooltipValueFormatter>(options.valueFormat, subject, 'valueFormat'),
    getPointLabel: resolveFunction<TooltipPointLabel>(options.getPointLabel, subject, 'getPointLabel'),
    content: resolveFunction<TooltipContentFunction>(options.content, subject, 'content'),
    offset,
  };
}

/**
 * Whether two resolved options show the same tooltip. Functions are stable wrappers, so they're
 * compared by identity: only adding or removing one is a change.
 */
export function sameTooltipOptions(a: ResolvedChartTooltipOptions, b: ResolvedChartTooltipOptions): boolean {
  return (
    a.xLabel === b.xLabel &&
    a.xFormat === b.xFormat &&
    a.valueFormat === b.valueFormat &&
    a.getPointLabel === b.getPointLabel &&
    a.content === b.content &&
    a.offset === b.offset
  );
}
