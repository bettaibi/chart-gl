import type { LineType } from '../../renderers/gl-line/index.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * How lines are drawn: for the whole chart in {@link LineChartOptions}, or for one series in
 * {@link LineChartOptions.seriesOptions}. Changing any of these never re-uploads data
 * (Architecture §10).
 */
export interface LineStyleOptions {
  /**
   * How points are connected: `'line'`, `'step'`, `'native-line'` or `'native-point'`. See
   * {@link LineType}.
   *
   * `'native-line'` uses the GPU's own line primitive, which most platforms draw 1 device pixel
   * wide whatever {@link LineStyleOptions.lineWidth} says. Use `'line'` for wider lines.
   *
   * @defaultValue `'line'`.
   */
  readonly lineType?: LineType;
  /**
   * The line width in CSS pixels, the same at any device pixel ratio: a finite number greater
   * than 0. For `'native-point'` it's the size of each point.
   *
   * @defaultValue `1`.
   */
  readonly lineWidth?: number;
  /**
   * For `'step'` lines: where the vertical transition sits within each interval between two
   * consecutive points, from `0` (at the first point's x) through `0.5` (halfway) to `1` (at the
   * next point's x).
   *
   * @defaultValue `1`: each value holds until the next point.
   */
  readonly stepLocation?: number;
}

/**
 * Options for {@link lineChart}. Every option is optional.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface LineChartOptions<TName extends string = string> extends LineStyleOptions {
  /**
   * The plugin's name, unique among the chart's plugins. Two line charts in one chart, each
   * restricted to some series with {@link LineChartOptions.series}, need distinct names.
   *
   * @defaultValue `'lineChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin draws. Without it, it draws every series holding a columns
   * store, as every chart type draws every series it accepts (series assignment, FEAT-005).
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * Per-series overrides of the line type, width and step location, keyed by series id. A field
   * left out takes the chart-wide option. An id that names no series is ignored, so overrides
   * can be set before their series exist.
   *
   * Compared one level deep like every plugin option: an inline object of inline objects counts
   * as a change on each render, which costs one cheap `update`, never a data upload, and redraws
   * only if a resolved value changed.
   *
   * @example
   * ```ts
   * lineChart({ seriesOptions: { threshold: { lineType: 'step', stepLocation: 0.5 } } })
   * ```
   *
   * @defaultValue `undefined`: every series uses the chart-wide options.
   */
  readonly seriesOptions?: Readonly<Record<string, LineStyleOptions>>;
}

/** A line style with every field decided. */
export interface ResolvedLineStyle {
  readonly lineType: LineType;
  readonly lineWidth: number;
  readonly stepLocation: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedLineChartOptions {
  /** The chart-wide style. */
  readonly base: ResolvedLineStyle;
  /** The style of each series with overrides, merged over {@link ResolvedLineChartOptions.base}. */
  readonly perSeries: ReadonlyMap<string, ResolvedLineStyle>;
  /** The `series` option. */
  readonly series: readonly string[] | undefined;
}

const LINE_TYPES: ReadonlySet<unknown> = new Set<LineType>(['line', 'step', 'native-line', 'native-point']);

/** The defaults of the chart-wide style: legacy time-chart's line width and step location. */
const DEFAULT_STYLE: ResolvedLineStyle = Object.freeze({ lineType: 'line', lineWidth: 1, stepLocation: 1 });

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveStyle(options: LineStyleOptions, fallback: ResolvedLineStyle, subject: string, path: string): ResolvedLineStyle {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, `"${path}" must be an object.`);
  const { lineType = fallback.lineType, lineWidth = fallback.lineWidth, stepLocation = fallback.stepLocation } = options;
  const prefix = path === '' ? '' : `${path}.`;
  if (!LINE_TYPES.has(lineType)) {
    throw invalidOption(subject, `"${prefix}lineType" must be "line", "step", "native-line" or "native-point".`);
  }
  if (typeof lineWidth !== 'number' || !Number.isFinite(lineWidth) || lineWidth <= 0) {
    throw invalidOption(subject, `"${prefix}lineWidth" must be a finite number greater than 0.`);
  }
  if (typeof stepLocation !== 'number' || !(stepLocation >= 0 && stepLocation <= 1)) {
    throw invalidOption(subject, `"${prefix}stepLocation" must be a number from 0 to 1.`);
  }
  return { lineType, lineWidth, stepLocation };
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "lineChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options and
 *   series ids, never values.
 */
export function resolveLineChartOptions(options: LineChartOptions, subject: string): ResolvedLineChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const base = resolveStyle(options, DEFAULT_STYLE, subject, '');
  const perSeries = new Map<string, ResolvedLineStyle>();
  const { seriesOptions, series } = options;
  if (seriesOptions !== undefined) {
    if (typeof seriesOptions !== 'object' || seriesOptions === null) {
      throw invalidOption(subject, '"seriesOptions" must be an object keyed by series id.');
    }
    for (const [id, style] of Object.entries(seriesOptions)) {
      perSeries.set(id, resolveStyle(style, base, subject, `seriesOptions[${JSON.stringify(id)}]`));
    }
  }
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  return { base, perSeries, series };
}

function sameStyle(a: ResolvedLineStyle, b: ResolvedLineStyle): boolean {
  return a.lineType === b.lineType && a.lineWidth === b.lineWidth && a.stepLocation === b.stepLocation;
}

/** Whether two resolved options draw every series the same way. */
export function sameDrawing(a: ResolvedLineChartOptions, b: ResolvedLineChartOptions): boolean {
  if (!sameStyle(a.base, b.base) || a.perSeries.size !== b.perSeries.size) return false;
  for (const [id, style] of a.perSeries) {
    const other = b.perSeries.get(id);
    if (other === undefined || !sameStyle(style, other)) return false;
  }
  return true;
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
