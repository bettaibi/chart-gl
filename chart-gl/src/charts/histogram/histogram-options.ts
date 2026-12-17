import { ChartGLError } from '../../data/chart-gl-error.js';
import { checkBinOptions, type BinOptions } from '../../transforms/bin-transform.js';

/**
 * Options for {@link histogram}. Every option is optional. Changing the bin options
 * ({@link HistogramOptions.count}, {@link HistogramOptions.thresholds} and
 * {@link HistogramOptions.domain}) re-bins every series and uploads the new bins; changing
 * anything else uploads nothing.
 *
 * The bin options follow d3-array's `bin()`, through the bin transform (`createBinTransform`):
 * thresholds partition a domain, each bin includes its lower edge and excludes its upper edge,
 * except the last bin, which includes both, and values outside the domain aren't counted. Give at
 * most one of `count` and `thresholds`. Every series is binned with the same options, each over
 * its own values: with an automatic domain, two series get different bin edges.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface HistogramOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two histograms in one chart, each
   * restricted to its own series with {@link HistogramOptions.series}, need distinct names
   * (AD-003).
   *
   * @defaultValue `'histogram'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin bins and draws. Without it, it draws every series holding a
   * columns store, as every chart type draws every series it accepts (series assignment,
   * FEAT-005). With another chart type in the same chart, restrict both, so each series is drawn
   * once. Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The approximate number of bins. As in d3-array, the thresholds are rounded to nice values
   * (multiples of 1, 2 or 5 times a power of ten), so the actual number of bins can differ: over
   * values from 0.02 to 0.97, a count of 10 gives 10 bins 0.1 wide, but 7 gives 5 bins 0.2 wide.
   * Without {@link HistogramOptions.domain}, the domain is also extended to nice values, so the
   * first and last bins are as wide as the others. A positive integer, at most 1,000,000. Can't be
   * combined with {@link HistogramOptions.thresholds}.
   *
   * @defaultValue Sturges' rule, d3-array's default: a count of ⌈log₂ n⌉ + 1 for n finite values,
   *   21 for a million values, which the rounding above then turns into a number of bins.
   */
  readonly count?: number;
  /**
   * Explicit thresholds: the edges between bins, finite and strictly ascending. Thresholds at or
   * below the domain's lower bound, or above its upper bound, are dropped, as in d3-array, so
   * thresholds outside the domain are no error. The array is copied, and compared by content, so
   * an inline array is no change. Can't be combined with {@link HistogramOptions.count}.
   *
   * @defaultValue `undefined`: derived from {@link HistogramOptions.count}.
   */
  readonly thresholds?: ArrayLike<number>;
  /**
   * The domain `[min, max]` the bins cover: finite, with `min ≤ max`. Values outside it aren't
   * counted. Compared by content.
   *
   * With a domain and either {@link HistogramOptions.count} or
   * {@link HistogramOptions.thresholds}, the bins are fixed: values appended or trimmed through the
   * handle update the counts in O(k) for k values, and the bin edges never move. Without one, the
   * domain follows the data, so every change re-bins every value.
   *
   * @defaultValue `undefined`: the extent of the series' finite values, extended to nice values
   *   when the thresholds come from a count, exactly as d3-array does.
   */
  readonly domain?: readonly [number, number];
}

/** The options as the plugin uses them: validated, with the bin options copied. */
export interface ResolvedHistogramOptions {
  readonly series: readonly string[] | undefined;
  /** What every series' bin transform is given. */
  readonly bins: BinOptions;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates the options and copies the bin options, so later changes to the caller's arrays have
 * no effect.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "histogram"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option, with the bin transform's
 *   rules. Messages name options, never values.
 */
export function resolveHistogramOptions(options: HistogramOptions, subject: string): ResolvedHistogramOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { series, count, thresholds, domain } = options;
  if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  const bins: BinOptions = {
    ...(count === undefined ? {} : { count }),
    ...(thresholds === undefined ? {} : { thresholds }),
    ...(domain === undefined ? {} : { domain }),
  };
  // The bin transform's own rules, so the plugin rejects exactly what the transform would.
  checkBinOptions(bins, subject);
  return {
    series,
    bins: {
      ...(count === undefined ? {} : { count }),
      // Copies, made after the check, so they're numeric: a plain loop, never spread arguments
      // (Architecture §11).
      ...(thresholds === undefined ? {} : { thresholds: Float64Array.from(thresholds) }),
      ...(domain === undefined ? {} : { domain: [domain[0], domain[1]] as const }),
    },
  };
}

/** Whether two resolved bin options are the same, by content. */
export function sameBinOptions(a: BinOptions, b: BinOptions): boolean {
  if (a.count !== b.count || a.domain?.[0] !== b.domain?.[0] || a.domain?.[1] !== b.domain?.[1]) return false;
  const left = a.thresholds;
  const right = b.thresholds;
  if (left === undefined || right === undefined) return left === right;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
  return true;
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}
