import type { IndexLabels } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/** The default {@link BarChartOptions.categoryPadding}. */
export const DEFAULT_CATEGORY_PADDING = 0.2;
/** The default {@link BarChartOptions.barPadding}. */
export const DEFAULT_BAR_PADDING = 0.1;

/**
 * Options for {@link barChart}. Every option is optional, and changing any of them never
 * re-uploads data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface BarChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two bar charts in one chart, each
   * restricted to some series with {@link BarChartOptions.series}, need distinct names (AD-003).
   *
   * @defaultValue `'barChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin draws. Without it, it draws every series holding a columns
   * store, as every chart type draws every series it accepts (series assignment, FEAT-005). With
   * another chart type in the same chart, restrict both, so each series is drawn once. Compared by
   * content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The category labels, which the x axis' ticks and the tooltip show in place of index numbers:
   * either an array, where the label of category `i` is at `i`, or a function from a category
   * index to its label, returning `undefined` for an index without one. Labels are rendered as
   * text only, never as HTML, and may repeat: categories are identified by index.
   *
   * With an array, every series must have exactly one value per category when its data is set
   * or replaced, and when the array changes; see {@link barChart}. With no series, the x axis
   * still spans every category, so the labels show on an empty plot.
   *
   * The function form suits streaming, where categories arrive through the handle faster than
   * a new array could be passed: it's called for the categories in view only, and no count is
   * checked. Return labels for indices your data has; the plugin can't tell when they change, so
   * call the handle's `update()` after changing what it returns, as after appending data.
   *
   * Compared by identity: a new array, or a new function, replaces the labels.
   *
   * @defaultValue `undefined`: no labels, so ticks and the tooltip show category indices.
   */
  readonly categories?: IndexLabels;
  /**
   * The fraction of each category's band left empty between neighbouring categories' bars, from 0
   * (bars of neighbouring categories touch) to just below 1. A category's band is one x unit wide,
   * centred on its index, and its bars share the rest of it.
   *
   * @defaultValue `0.2`: bars fill 80% of each band.
   */
  readonly categoryPadding?: number;
  /**
   * The gap between neighbouring bars of one category, when several series are shown side by side,
   * as a fraction of one bar's share of the band, from 0 (bars touch) to just below 1. With one
   * visible series there are no gaps, and the bar fills the band less the category padding.
   *
   * @defaultValue `0.1`.
   */
  readonly barPadding?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedBarChartOptions {
  readonly series: readonly string[] | undefined;
  readonly categories: IndexLabels | undefined;
  readonly categoryPadding: number;
  readonly barPadding: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isPadding(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value < 1;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "barChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveBarChartOptions(options: BarChartOptions, subject: string): ResolvedBarChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { series, categories, categoryPadding, barPadding } = options;
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (categories !== undefined && typeof categories !== 'function') {
    // A plain loop, never spread arguments, over what can be millions of labels (Architecture §11).
    let valid = Array.isArray(categories);
    for (let index = 0; valid && index < categories.length; index++) valid = typeof categories[index] === 'string';
    if (!valid) throw invalidOption(subject, '"categories" must be an array of strings or a function.');
  }
  if (categoryPadding !== undefined && !isPadding(categoryPadding)) {
    throw invalidOption(subject, '"categoryPadding" must be a number from 0 to less than 1.');
  }
  if (barPadding !== undefined && !isPadding(barPadding)) {
    throw invalidOption(subject, '"barPadding" must be a number from 0 to less than 1.');
  }
  return {
    series,
    categories,
    categoryPadding: categoryPadding ?? DEFAULT_CATEGORY_PADDING,
    barPadding: barPadding ?? DEFAULT_BAR_PADDING,
  };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
