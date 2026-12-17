import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link areaChart}. Every option is optional, and changing any of them never
 * re-uploads data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface AreaChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two area charts in one chart, each
   * restricted to some series with {@link AreaChartOptions.series}, need distinct names (AD-003).
   *
   * @defaultValue `'areaChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin draws. Without it, it draws every series holding a columns
   * store, as every chart type draws every series it accepts (series assignment, FEAT-005). With a
   * line chart in the same chart, restrict both, so each series is drawn once. Compared by
   * content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The opacity of every area's fill, from 0 (transparent) to 1 (opaque), multiplied with the
   * series colour's own alpha. Below 1, overlapping areas stay distinguishable.
   *
   * @defaultValue `undefined`: the theme's `fillOpacity`, from the `--chartgl-fill-opacity` custom
   *   property, which defaults to `0.4`.
   */
  readonly fillOpacity?: number;
}

/** The options as the plugin uses them: validated. */
export interface ResolvedAreaChartOptions {
  /** The `fillOpacity` option; `undefined` takes the theme's. */
  readonly fillOpacity: number | undefined;
  /** The `series` option. */
  readonly series: readonly string[] | undefined;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "areaChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values.
 */
export function resolveAreaChartOptions(options: AreaChartOptions, subject: string): ResolvedAreaChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { fillOpacity, series } = options;
  if (fillOpacity !== undefined && !(typeof fillOpacity === 'number' && fillOpacity >= 0 && fillOpacity <= 1)) {
    throw invalidOption(subject, '"fillOpacity" must be a number from 0 to 1.');
  }
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  return { fillOpacity, series };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
