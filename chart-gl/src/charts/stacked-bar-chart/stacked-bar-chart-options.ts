import type { IndexLabels } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { StackOffset } from '../../transforms/stack-transform.js';

/** The default {@link StackedBarChartOptions.categoryPadding}: `barChart`'s. */
export const DEFAULT_CATEGORY_PADDING = 0.2;

/**
 * The stack offset {@link stackedBarChart} uses unless told otherwise: `stackedAreaChart`'s
 * (FEAT-018 §20, which the user said covers FEAT-020 too).
 */
export const DEFAULT_STACK_OFFSET: StackOffset = 'diverging';

/**
 * Options for {@link stackedBarChart}. Every option is optional, and changing any of them never
 * re-uploads series data. Changing {@link StackedBarChartOptions.offset} restacks the series, so
 * it re-uploads the stacked bounds, which the chart derives from the series.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface StackedBarChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two stacked bar charts in one chart, each
   * restricted to its own series with {@link StackedBarChartOptions.series}, need distinct names
   * (AD-003).
   *
   * @defaultValue `'stackedBarChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin stacks, one segment of each bar per series. Without it, it
   * stacks every series holding a columns store, as every chart type draws every series it accepts
   * (series assignment, FEAT-005). With another chart type in the same chart, restrict both, so
   * each series is drawn once. Series stack in the chart's series order whatever the order of this
   * list. Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The category labels, which the x axis' ticks and the tooltip show in place of index numbers,
   * exactly as `barChart`'s `categories`: either an array, where the label of category `i` is at
   * `i`, or a function from a category index to its label, returning `undefined` for an index
   * without one. Labels are rendered as text only, never as HTML, and may repeat: categories are
   * identified by index.
   *
   * With an array, every series must have exactly one value per category when its data is set or
   * replaced, and when the array changes; see {@link stackedBarChart}. With no series, the x axis
   * still spans every category, so the labels show on an empty plot.
   *
   * The function form suits streaming: it's called for the categories in view only, and no count
   * is checked. Call the handle's `update()` after changing what it returns.
   *
   * Compared by identity: a new array, or a new function, replaces the labels.
   *
   * @defaultValue `undefined`: no labels, so ticks and the tooltip show category indices.
   */
  readonly categories?: IndexLabels;
  /**
   * The fraction of each category's band left empty between neighbouring categories' bars, from 0
   * (neighbouring bars touch) to just below 1. A category's band is one x unit wide, centred on its
   * index, and its one stacked bar fills the rest of it.
   *
   * @defaultValue `0.2`: each bar fills 80% of its band, as in `barChart`.
   */
  readonly categoryPadding?: number;
  /**
   * How the series stack within each bar:
   *
   * - `'diverging'`: values of 0 or more stack upward from 0, and negative values stack downward
   *   from 0, so positive and negative segments never overlap. Suits mixed-sign data.
   * - `'zero-based'`: each segment starts where the segment below it ends, from 0, whatever the
   *   sign of its value. A negative value then draws its segment downward from the one under it,
   *   overlapping it.
   *
   * For data of one sign the two give the same bars. Changing it restacks every series.
   *
   * @defaultValue `'diverging'`.
   */
  readonly offset?: StackOffset;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedStackedBarChartOptions {
  readonly series: readonly string[] | undefined;
  readonly categories: IndexLabels | undefined;
  readonly categoryPadding: number;
  readonly offset: StackOffset;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "stackedBarChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveStackedBarChartOptions(
  options: StackedBarChartOptions,
  subject: string,
): ResolvedStackedBarChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { series, categories, categoryPadding, offset = DEFAULT_STACK_OFFSET } = options;
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (categories !== undefined && typeof categories !== 'function') {
    // A plain loop, never spread arguments, over what can be millions of labels (Architecture §11).
    let valid = Array.isArray(categories);
    for (let index = 0; valid && index < categories.length; index++) valid = typeof categories[index] === 'string';
    if (!valid) throw invalidOption(subject, '"categories" must be an array of strings or a function.');
  }
  if (categoryPadding !== undefined && !(typeof categoryPadding === 'number' && categoryPadding >= 0 && categoryPadding < 1)) {
    throw invalidOption(subject, '"categoryPadding" must be a number from 0 to less than 1.');
  }
  if (offset !== 'diverging' && offset !== 'zero-based') {
    throw invalidOption(subject, '"offset" must be "diverging" or "zero-based".');
  }
  return { series, categories, categoryPadding: categoryPadding ?? DEFAULT_CATEGORY_PADDING, offset };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
