import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  isStringArray,
  resolveCategoryPointOptions,
  type CategoryPointCloudOptions,
} from '../../renderers/gl-point/index.js';

/**
 * Options for {@link tsnePlot}. Every option is optional, and changing any of them never re-uploads
 * data (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface TsnePlotOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two t-SNE plots in one chart, each
   * restricted to some series with {@link TsnePlotOptions.series}, need distinct names.
   *
   * @defaultValue `'tsnePlot'`.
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
   * The category labels, in category order: the label of category `i` is at index `i`. The legend
   * lists one item per label, and a hovered point's tooltip row shows its category's label.
   * Category `i` is drawn in the theme palette's colour `i`, repeating from the start when there
   * are more categories than palette colours. Labels are rendered as text only, never as HTML, and
   * may repeat: categories are identified by index.
   *
   * With labels, development builds check that every point's category is below the number of
   * labels: a series with a point beyond is reported as `ChartGLError('INVALID_DATA')` and isn't
   * drawn.
   *
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: categories are labelled by their index, `"0"`, `"1"` and so on, and
   *   the legend lists categories 0 to the highest in the data, at most 256 of them.
   */
  readonly categories?: readonly string[];
  /**
   * Every point's diameter in CSS pixels, the same at any device pixel ratio: a finite number
   * greater than 0. Points are drawn at least one device pixel across.
   *
   * @defaultValue `3`: small enough that a million points still show their clusters' shape.
   */
  readonly pointSize?: number;
  /**
   * How far from a point, in CSS pixels, the pointer still hovers it: a finite number of at least 0.
   * Measured from the point's centre, on screen, whatever the axes' scales.
   *
   * @defaultValue the larger of `6` and half the {@link TsnePlotOptions.pointSize}, so the whole of
   *   a large marker hovers.
   */
  readonly hitRadius?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedTsnePlotOptions extends CategoryPointCloudOptions {
  readonly series: readonly string[] | undefined;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "tsnePlot"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveTsnePlotOptions(options: TsnePlotOptions, subject: string): ResolvedTsnePlotOptions {
  if (typeof options !== 'object' || options === null) {
    throw new ChartGLError('INVALID_DATA', `${subject}: the options must be an object.`);
  }
  const { series } = options;
  if (series !== undefined && !isStringArray(series)) {
    throw new ChartGLError('INVALID_DATA', `${subject}: "series" must be an array of series ids.`);
  }
  return { series, ...resolveCategoryPointOptions(options, subject) };
}
