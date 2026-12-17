import { ChartGLError } from '../../data/chart-gl-error.js';

/** The default {@link DesignSpaceChartOptions.pointSize}, in CSS pixels, as `tsnePlot`'s. */
export const DEFAULT_POINT_SIZE = 3;
/** The default {@link DesignSpaceChartOptions.sizeRange}, in CSS pixels. */
export const DEFAULT_SIZE_RANGE: readonly [number, number] = [2, 10];
/** The smallest default {@link DesignSpaceChartOptions.hitRadius}, in CSS pixels, as `tsnePlot`'s. */
export const MIN_DEFAULT_HIT_RADIUS = 6;

/**
 * What colours a design-space chart's points:
 * - `'auto'`: each series by its own columns: its `color` metric when it has a `color` column,
 *   otherwise its `category` when it has a `category` column, otherwise its series colour.
 * - `'metric'`: the `color` column, through the colormap. A series without one takes its series
 *   colour.
 * - `'category'`: the `category` column, through the theme palette. A series without one takes its
 *   series colour.
 * - `'series'`: the series colour, whatever the columns.
 */
export type DesignSpaceColorBy = 'auto' | 'metric' | 'category' | 'series';

/**
 * A domain a metric is scaled over: `'auto'`, the smallest and largest finite value across the
 * visible series, or a fixed `[min, max]`.
 */
export type DesignSpaceDomain = 'auto' | readonly [min: number, max: number];

/**
 * Options for {@link designSpaceChart}. Every option is optional, and changing any of them never
 * re-uploads data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface DesignSpaceChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two design-space charts in one chart, each
   * restricted to some series with {@link DesignSpaceChartOptions.series}, need distinct names.
   *
   * @defaultValue `'designSpaceChart'`.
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
   * What colours the points. See {@link DesignSpaceColorBy}. Every series holds each of its colour
   * columns on the GPU, so switching uploads nothing.
   *
   * @defaultValue `'auto'`: the `color` metric when a series has one, otherwise its `category`,
   *   otherwise its series colour.
   */
  readonly colorBy?: DesignSpaceColorBy;
  /**
   * The colormap metric colours are taken from: the name of a d3-scale-chromatic interpolator, with
   * or without its `interpolate` prefix, in any case, such as `'viridis'`, `'interpolateMagma'` or
   * `'RdYlBu'`. Its low end colours the domain's minimum, and its high end the maximum. An unknown
   * name falls back to the theme's colormap, and development builds report it through the chart's
   * `error` event as `INVALID_DATA`.
   *
   * @defaultValue `undefined`: the theme's colormap, `--chartgl-colormap` (viridis by default),
   *   followed through `refreshTheme()`.
   */
  readonly colormap?: string;
  /**
   * The `color` values mapped onto the colormap's two ends. `'auto'` spans the smallest to the
   * largest finite `color` value across the visible series coloured by metric, and grows as points
   * are appended; it never shrinks when points are trimmed, and is computed again when a series is
   * replaced, shown or hidden. A fixed `[min, max]` needs two finite numbers with `min < max`:
   * values below `min` take the colormap's low-end colour and values above `max` its high-end
   * colour. When every value is the same, every point takes the colormap's middle colour.
   *
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `'auto'`.
   */
  readonly colorDomain?: DesignSpaceDomain;
  /**
   * The category labels, in category order: the label of category `i` is at index `i`. While points
   * are coloured by category, the legend lists one item per label, and a hovered point's tooltip
   * row shows its category's label. Category `i` is drawn in the theme palette's colour `i`,
   * repeating from the start when there are more categories than palette colours. Labels are
   * rendered as text only, never as HTML, and may repeat: categories are identified by index.
   *
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: categories are labelled by their index, `"0"`, `"1"` and so on, and
   *   the legend lists categories 0 to the highest in the data, at most 256 of them.
   */
  readonly categories?: readonly string[];
  /**
   * The diameter, in CSS pixels, of the points of a series without a `size` column: a finite
   * number greater than 0. Points are drawn at least one device pixel across.
   *
   * @defaultValue `3`, as the t-SNE plot's.
   */
  readonly pointSize?: number;
  /**
   * The diameters, in CSS pixels, that the ends of {@link DesignSpaceChartOptions.sizeDomain} map
   * to, `[smallest, largest]`, linearly in between, for a series with a `size` column: two finite
   * numbers of at least 0 with `smallest <= largest`. Values beyond the domain take the end sizes.
   *
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `[2, 10]`.
   */
  readonly sizeRange?: readonly [smallest: number, largest: number];
  /**
   * The `size` values mapped onto the ends of {@link DesignSpaceChartOptions.sizeRange}. `'auto'`
   * spans the smallest to the largest finite `size` value across the visible series, and grows as
   * points are appended, as {@link DesignSpaceChartOptions.colorDomain} does. A fixed `[min, max]`
   * needs two finite numbers with `min < max`. When every value is the same, every point takes the
   * size halfway through the range.
   *
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `'auto'`.
   */
  readonly sizeDomain?: DesignSpaceDomain;
  /**
   * How far from a point's centre, in CSS pixels, the pointer still hovers it: a finite number of
   * at least 0. Measured on screen, whatever the axes' scales.
   *
   * @defaultValue the larger of `6` and half the largest point drawn, the larger of
   *   {@link DesignSpaceChartOptions.pointSize} and the largest of
   *   {@link DesignSpaceChartOptions.sizeRange}, so the whole of a large marker hovers.
   */
  readonly hitRadius?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedDesignSpaceChartOptions {
  readonly series: readonly string[] | undefined;
  readonly colorBy: DesignSpaceColorBy;
  readonly colormap: string | undefined;
  readonly colorDomain: DesignSpaceDomain;
  readonly categories: readonly string[] | undefined;
  readonly pointSize: number;
  readonly sizeRange: readonly [number, number];
  readonly sizeDomain: DesignSpaceDomain;
  readonly hitRadius: number;
}

const COLOR_BY: readonly DesignSpaceColorBy[] = ['auto', 'metric', 'category', 'series'];

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isStringArray(value: unknown): value is readonly string[] {
  if (!Array.isArray(value)) return false;
  // A plain loop, never spread arguments, over what can be many labels (Architecture §11).
  for (let index = 0; index < value.length; index++) if (typeof value[index] !== 'string') return false;
  return true;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Whether `value` is a pair of finite numbers, the first strictly below the second. */
function isFixedDomain(value: unknown): value is readonly [number, number] {
  return Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]) && value[0] < value[1];
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "designSpaceChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveDesignSpaceChartOptions(
  options: DesignSpaceChartOptions,
  subject: string,
): ResolvedDesignSpaceChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const {
    series,
    colorBy = 'auto',
    colormap,
    colorDomain = 'auto',
    categories,
    pointSize = DEFAULT_POINT_SIZE,
    sizeRange = DEFAULT_SIZE_RANGE,
    sizeDomain = 'auto',
    hitRadius,
  } = options;
  if (series !== undefined && !isStringArray(series)) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (!COLOR_BY.includes(colorBy)) {
    throw invalidOption(subject, '"colorBy" must be "auto", "metric", "category" or "series".');
  }
  if (colormap !== undefined && typeof colormap !== 'string') {
    throw invalidOption(subject, '"colormap" must be the name of a d3-scale-chromatic colormap.');
  }
  if (colorDomain !== 'auto' && !isFixedDomain(colorDomain)) {
    throw invalidOption(subject, '"colorDomain" must be "auto" or [min, max], two finite numbers with min < max.');
  }
  if (categories !== undefined && !isStringArray(categories)) {
    throw invalidOption(subject, '"categories" must be an array of strings.');
  }
  if (!isFiniteNumber(pointSize) || pointSize <= 0) {
    throw invalidOption(subject, '"pointSize" must be a finite number greater than 0.');
  }
  if (
    !Array.isArray(sizeRange) ||
    sizeRange.length !== 2 ||
    !isFiniteNumber(sizeRange[0]) ||
    !isFiniteNumber(sizeRange[1]) ||
    sizeRange[0] < 0 ||
    sizeRange[0] > sizeRange[1]
  ) {
    throw invalidOption(
      subject,
      '"sizeRange" must be [smallest, largest], two finite numbers of at least 0 with smallest <= largest.',
    );
  }
  if (sizeDomain !== 'auto' && !isFixedDomain(sizeDomain)) {
    throw invalidOption(subject, '"sizeDomain" must be "auto" or [min, max], two finite numbers with min < max.');
  }
  if (hitRadius !== undefined && !(isFiniteNumber(hitRadius) && hitRadius >= 0)) {
    throw invalidOption(subject, '"hitRadius" must be a finite number of at least 0.');
  }
  return {
    series,
    colorBy,
    colormap,
    colorDomain,
    categories,
    pointSize,
    sizeRange,
    sizeDomain,
    hitRadius: hitRadius ?? Math.max(MIN_DEFAULT_HIT_RADIUS, Math.max(pointSize, sizeRange[1]) / 2),
  };
}

/** Whether two string lists, such as `series` restrictions or category labels, are equal. */
export function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Whether two domains are equal: both `'auto'`, or the same two numbers. */
export function sameDomain(a: DesignSpaceDomain, b: DesignSpaceDomain): boolean {
  if (a === b) return true;
  if (a === 'auto' || b === 'auto') return false;
  return a[0] === b[0] && a[1] === b[1];
}
