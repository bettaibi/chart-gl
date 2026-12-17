import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  isStringArray,
  resolveCategoryPointOptions,
  type CategoryPointCloudOptions,
} from '../../renderers/gl-point/index.js';

/** The share of the largest absolute score the longest loading vector reaches with `'auto'` scaling. */
export const AUTO_LOADING_REACH = 0.8;

/**
 * One loading vector of the biplot: how one original variable loads on the two displayed
 * components.
 */
export interface PcaLoading {
  /** The variable's name, drawn at the arrow's tip. Rendered as text only, never as HTML. */
  readonly label: string;
  /** The variable's loading on the component shown on x. */
  readonly x: number;
  /** The variable's loading on the component shown on y. */
  readonly y: number;
}

/** Which axis a title is for. */
export type PcaAxis = 'x' | 'y';

/**
 * Writes an axis title from the component number and its explained-variance ratio, such as
 * `(1, 0.423, 'x') => 'PC1 (42.3%)'`. Its result is rendered as text only.
 *
 * @param component - The component number shown on the axis, from
 *   {@link PcaVisualizationOptions.components}.
 * @param ratio - Its explained-variance ratio, as given: normally from 0 to 1.
 * @param axis - The axis the title is for.
 */
export type PcaTitleFormatter = (component: number, ratio: number, axis: PcaAxis) => string;

/**
 * Options for {@link pcaVisualization}. Every option is optional, and changing any of them never
 * re-uploads point data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface PcaVisualizationOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'pcaVisualization'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin draws. Without it, it draws every series holding a columns
   * store. Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a columns store.
   */
  readonly series?: readonly string[];
  /**
   * The category labels, in category order: the label of category `i` is at index `i`. The legend
   * lists one item per label, and a hovered point's tooltip row shows its category's label.
   * Category `i` is drawn in the theme palette's colour `i`, repeating from the start when there
   * are more categories than palette colours. Labels are rendered as text only.
   *
   * With labels, development builds check that every point's category is below the number of
   * labels: a series with a point beyond is reported as `ChartGLError('INVALID_DATA')` and isn't
   * drawn. Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: categories are labelled by their index, `"0"`, `"1"` and so on, and
   *   the legend lists categories 0 to the highest in the data, at most 256 of them.
   */
  readonly categories?: readonly string[];
  /**
   * Every point's diameter in CSS pixels, the same at any device pixel ratio: a finite number
   * greater than 0.
   *
   * @defaultValue `3`.
   */
  readonly pointSize?: number;
  /**
   * How far from a point, in CSS pixels, the pointer still hovers it: a finite number of at least 0.
   *
   * @defaultValue the larger of `6` and half the {@link PcaVisualizationOptions.pointSize}.
   */
  readonly hitRadius?: number;
  /**
   * The explained-variance ratios of the two displayed components, x's then y's, such as
   * `[0.423, 0.181]`. With them, the chart supplies the axis titles `"PC1 (42.3%)"` and
   * `"PC2 (18.1%)"`, which `chartLabel` draws. Each must be a finite number. A ratio outside 0 to 1
   * is shown as given, with a development warning.
   *
   * @defaultValue `undefined`: the chart supplies no axis titles.
   */
  readonly explainedVariance?: readonly [number, number];
  /**
   * The component numbers shown on x and y, used in the axis titles: positive integers, such as
   * `[2, 3]` for a plot of PC2 against PC3. They only label the axes: the scores you pass are what
   * is drawn.
   *
   * @defaultValue `[1, 2]`.
   */
  readonly components?: readonly [number, number];
  /**
   * Writes each axis title from its component number and explained-variance ratio. Called only
   * when {@link PcaVisualizationOptions.explainedVariance} is given. A formatter that throws is
   * reported, and that axis gets no title.
   *
   * @defaultValue `PC<n> (<p>%)` with one decimal place, such as `"PC1 (42.3%)"`.
   */
  readonly formatTitle?: PcaTitleFormatter;
  /**
   * The loading vectors of the biplot, each drawn as an arrow from the data origin `(0, 0)` to its
   * loading times {@link PcaVisualizationOptions.loadingScale}, with its label at the tip. A vector
   * whose `x` or `y` is NaN or ±Infinity isn't drawn, with a development warning naming its
   * position. Meant for tens of vectors, not thousands: each one is a few SVG elements.
   *
   * @defaultValue `undefined`: no biplot.
   */
  readonly loadings?: readonly PcaLoading[];
  /**
   * Whether the biplot's loading vectors are drawn.
   *
   * @defaultValue `true`: drawn whenever {@link PcaVisualizationOptions.loadings} are given.
   */
  readonly showLoadings?: boolean;
  /**
   * What loadings are multiplied by to place the arrows in score space: a finite number greater
   * than 0, or `'auto'`.
   *
   * `'auto'` scales the vectors so the longest reaches 80% of the largest absolute score on either
   * axis, across the chart's data. It follows the data as it changes, not the zoom. With no data,
   * `'auto'` draws no arrows.
   *
   * @defaultValue `'auto'`.
   */
  readonly loadingScale?: number | 'auto';
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedPcaVisualizationOptions extends CategoryPointCloudOptions {
  readonly series: readonly string[] | undefined;
  readonly explainedVariance: readonly [number, number] | undefined;
  readonly components: readonly [number, number];
  readonly formatTitle: PcaTitleFormatter | undefined;
  readonly loadings: readonly PcaLoading[];
  readonly showLoadings: boolean;
  readonly loadingScale: number | 'auto';
}

const DEFAULT_COMPONENTS: readonly [number, number] = Object.freeze([1, 2]) as readonly [number, number];
const NO_LOADINGS: readonly PcaLoading[] = Object.freeze([]);

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isNumberPair(value: unknown, accept: (item: number) => boolean): value is readonly [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    accept(value[0]) &&
    accept(value[1])
  );
}

function isLoading(value: unknown): value is PcaLoading {
  if (typeof value !== 'object' || value === null) return false;
  const { label, x, y } = value as Partial<PcaLoading>;
  return typeof label === 'string' && typeof x === 'number' && typeof y === 'number';
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "pcaVisualization"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options and
 *   positions, never values or labels.
 */
export function resolvePcaVisualizationOptions(
  options: PcaVisualizationOptions,
  subject: string,
): ResolvedPcaVisualizationOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const {
    series,
    explainedVariance,
    components = DEFAULT_COMPONENTS,
    formatTitle,
    loadings = NO_LOADINGS,
    showLoadings = true,
    loadingScale = 'auto',
  } = options;
  if (series !== undefined && !isStringArray(series)) {
    throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  const points = resolveCategoryPointOptions(options, subject);
  if (explainedVariance !== undefined && !isNumberPair(explainedVariance, Number.isFinite)) {
    throw invalidOption(subject, '"explainedVariance" must be an array of two finite numbers.');
  }
  if (!isNumberPair(components, (item) => Number.isInteger(item) && item > 0)) {
    throw invalidOption(subject, '"components" must be an array of two positive integers.');
  }
  if (formatTitle !== undefined && typeof formatTitle !== 'function') {
    throw invalidOption(subject, '"formatTitle" must be a function.');
  }
  if (!Array.isArray(loadings)) throw invalidOption(subject, '"loadings" must be an array.');
  for (let index = 0; index < loadings.length; index++) {
    if (!isLoading(loadings[index])) {
      throw invalidOption(subject, `"loadings[${index}]" must be an object with a string "label" and numbers "x" and "y".`);
    }
  }
  if (typeof showLoadings !== 'boolean') throw invalidOption(subject, '"showLoadings" must be a boolean.');
  if (
    loadingScale !== 'auto' &&
    !(typeof loadingScale === 'number' && Number.isFinite(loadingScale) && loadingScale > 0)
  ) {
    throw invalidOption(subject, '"loadingScale" must be "auto" or a finite number greater than 0.');
  }
  return {
    series,
    ...points,
    explainedVariance,
    components,
    formatTitle,
    loadings,
    showLoadings,
    loadingScale,
  };
}

/** The default axis title: `PC<n> (<p>%)`, with one decimal place. */
export function defaultPcaTitle(component: number, ratio: number): string {
  return `PC${component} (${(ratio * 100).toFixed(1)}%)`;
}

/** Whether two loading lists hold the same vectors, compared by content. */
export function sameLoadings(a: readonly PcaLoading[], b: readonly PcaLoading[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    const left = a[index];
    const right = b[index];
    if (left.label !== right.label || !Object.is(left.x, right.x) || !Object.is(left.y, right.y)) return false;
  }
  return true;
}

/** Whether two optional number pairs are equal. */
export function samePair(a: readonly [number, number] | undefined, b: readonly [number, number] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a[0] === b[0] && a[1] === b[1];
}
