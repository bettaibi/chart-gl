import { ChartGLError } from '../../data/chart-gl-error.js';
import type { StackOffset } from '../../transforms/stack-transform.js';

/** The stack offset {@link stackedAreaChart} uses unless told otherwise (FEAT-018 §20, decided by the user). */
export const DEFAULT_STACK_OFFSET: StackOffset = 'diverging';

/**
 * Options for {@link stackedAreaChart}. Every option is optional, and changing any of them never
 * re-uploads series data. Changing {@link StackedAreaChartOptions.offset} restacks the layers, so
 * it re-uploads the stacked bounds, which the chart derives from the series.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface StackedAreaChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two stacked area charts in one chart,
   * each restricted to its own series with {@link StackedAreaChartOptions.series}, need distinct
   * names (AD-003).
   *
   * @defaultValue `'stackedAreaChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin stacks, one layer each. Without it, it stacks every series
   * holding a columns store, as every chart type draws every series it accepts (series
   * assignment, FEAT-005). With another chart type in the same chart, restrict both, so each
   * series is drawn once. Layers stack in the chart's series order whatever the order of this
   * list. Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * How the layers stack:
   *
   * - `'diverging'`: values of 0 or more stack upward from 0, and negative values stack downward
   *   from 0, so positive and negative parts never overlap. Suits mixed-sign data.
   * - `'zero-based'`: each layer starts where the layer below it ends, from 0, whatever the sign
   *   of its values. A negative value then draws its band below the layer under it, overlapping
   *   it.
   *
   * For data of one sign the two give the same picture. Changing it restacks every layer.
   *
   * @defaultValue `'diverging'`.
   */
  readonly offset?: StackOffset;
  /**
   * The opacity of every layer's fill, from 0 (transparent) to 1 (opaque), multiplied with the
   * series colour's own alpha, as for `areaChart`.
   *
   * @defaultValue `undefined`: the theme's `fillOpacity`, from the `--chartgl-fill-opacity` custom
   *   property, which defaults to `0.4`.
   */
  readonly fillOpacity?: number;
}

/** The options as the plugin uses them: validated, with defaults applied where they're fixed. */
export interface ResolvedStackedAreaChartOptions {
  /** The `offset` option, or its default. */
  readonly offset: StackOffset;
  /** The `fillOpacity` option; `undefined` takes the theme's. */
  readonly fillOpacity: number | undefined;
  /** The `series` option. */
  readonly series: readonly string[] | undefined;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options and applies the offset's default.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "stackedAreaChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values.
 */
export function resolveStackedAreaChartOptions(
  options: StackedAreaChartOptions,
  subject: string,
): ResolvedStackedAreaChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { fillOpacity, series, offset = DEFAULT_STACK_OFFSET } = options;
  if (offset !== 'diverging' && offset !== 'zero-based') {
    throw invalidOption(subject, '"offset" must be "diverging" or "zero-based".');
  }
  if (fillOpacity !== undefined && !(typeof fillOpacity === 'number' && fillOpacity >= 0 && fillOpacity <= 1)) {
    throw invalidOption(subject, '"fillOpacity" must be a number from 0 to 1.');
  }
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  return { offset, fillOpacity, series };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
