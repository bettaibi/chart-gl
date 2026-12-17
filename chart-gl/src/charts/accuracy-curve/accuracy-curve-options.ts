import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link accuracyCurve}. Every option is optional, and changing any of them never
 * re-uploads data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface AccuracyCurveOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two accuracy curves in one chart, each
   * restricted to some runs with {@link AccuracyCurveOptions.series}, need distinct names.
   *
   * @defaultValue `'accuracyCurve'`.
   */
  readonly name?: TName;
  /**
   * The ids of the runs this plugin draws. Without it, it draws every series holding a columns
   * store, as every chart type draws every series it accepts (series assignment, FEAT-005).
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The width of every run's metric line in CSS pixels, the same at any device pixel ratio: a
   * finite number greater than 0. As `lineChart`'s `lineWidth`.
   *
   * @defaultValue `1`, as `lineChart`.
   */
  readonly lineWidth?: number;
  /**
   * The opacity of every run's band, from 0 (transparent) to 1 (opaque), multiplied with the run
   * colour's own alpha. `0` hides every band without hiding the lines.
   *
   * @defaultValue `undefined`: the theme's `fillOpacity`, from the `--chartgl-fill-opacity` custom
   *   property, which defaults to `0.4`.
   */
  readonly bandOpacity?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedAccuracyCurveOptions {
  /** The `lineWidth` option, or its default. */
  readonly lineWidth: number;
  /** The `bandOpacity` option; `undefined` takes the theme's `fillOpacity`. */
  readonly bandOpacity: number | undefined;
  /** The `series` option. */
  readonly series: readonly string[] | undefined;
}

/** The default line width: `lineChart`'s. */
const DEFAULT_LINE_WIDTH = 1;

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "accuracyCurve"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values.
 */
export function resolveAccuracyCurveOptions(
  options: AccuracyCurveOptions,
  subject: string,
): ResolvedAccuracyCurveOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { lineWidth = DEFAULT_LINE_WIDTH, bandOpacity, series } = options;
  if (typeof lineWidth !== 'number' || !Number.isFinite(lineWidth) || lineWidth <= 0) {
    throw invalidOption(subject, '"lineWidth" must be a finite number greater than 0.');
  }
  if (bandOpacity !== undefined && !(typeof bandOpacity === 'number' && bandOpacity >= 0 && bandOpacity <= 1)) {
    throw invalidOption(subject, '"bandOpacity" must be a number from 0 to 1.');
  }
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  return { lineWidth, bandOpacity, series };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
