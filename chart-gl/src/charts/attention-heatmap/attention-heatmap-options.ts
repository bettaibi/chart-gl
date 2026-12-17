import { ChartGLError } from '../../data/chart-gl-error.js';
import type { GlHeatmapRowOrigin } from '../../renderers/gl-heatmap/index.js';

/**
 * The cell values mapped onto the colormap's two ends: `'auto'` for the matrix's smallest to
 * largest finite value, or a fixed `[min, max]`, two finite numbers with `min < max`.
 */
export type AttentionHeatmapDomain = 'auto' | readonly [min: number, max: number];

/**
 * Options for {@link attentionHeatmap}. Every option is optional, and changing any of them never
 * re-uploads the matrix (Architecture §10).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface AttentionHeatmapOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Two heatmaps in one chart, each
   * restricted to some series with {@link AttentionHeatmapOptions.series}, need distinct names
   * (AD-003).
   *
   * @defaultValue `'attentionHeatmap'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin draws. Without it, it draws every series holding a matrix
   * store, as every chart type draws every series it accepts (series assignment, FEAT-005).
   * Compared by content, so an inline array is no change.
   *
   * @defaultValue `undefined`: every series with a matrix store.
   */
  readonly series?: readonly string[];
  /**
   * The colormap cells take their colour from: the name of a d3-scale-chromatic interpolator, with
   * or without its `interpolate` prefix, such as `'magma'` or `'interpolateBlues'`. An unknown name
   * falls back to the theme's colormap, and development builds report it through the chart's
   * `error` event as `INVALID_DATA`. Changing it rebuilds a 256-texel lookup texture only.
   *
   * @defaultValue `undefined`: the theme's colormap, `--chartgl-colormap` (viridis by default),
   *   which the heatmap follows through `refreshTheme()`.
   */
  readonly colormap?: string;
  /**
   * The cell values mapped onto the colormap's two ends. `'auto'` spans each matrix's smallest to
   * largest finite value, recomputed when the matrix is replaced; `NaN` and ±Infinity are left
   * out. With a fixed `[min, max]`, values below `min` take the colormap's low-end colour and
   * values above `max` its high-end colour. When every value is the same, every cell takes the
   * colormap's middle colour. Changing it updates a uniform only.
   *
   * @defaultValue `'auto'`.
   */
  readonly colorDomain?: AttentionHeatmapDomain;
  /**
   * Where row 0 (the first query token) is drawn: `'top'`, as a printed matrix reads, or
   * `'bottom'`, as Cartesian y grows. Column 0 (the first key token) is always at the left. Row
   * `r` is centred on `y = -r` with `'top'` and on `y = r` with `'bottom'`, which is what `y`
   * tick values and viewport requests use. Changing it uploads nothing.
   *
   * @defaultValue `'top'`.
   */
  readonly rowOrigin?: GlHeatmapRowOrigin;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedAttentionHeatmapOptions {
  readonly series: readonly string[] | undefined;
  readonly colormap: string | undefined;
  readonly colorDomain: AttentionHeatmapDomain;
  readonly rowOrigin: GlHeatmapRowOrigin;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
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
 * @param subject - Names the plugin in error messages, such as `plugin "attentionHeatmap"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveAttentionHeatmapOptions(
  options: AttentionHeatmapOptions,
  subject: string,
): ResolvedAttentionHeatmapOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { series, colormap, colorDomain = 'auto', rowOrigin = 'top' } = options;
  if (series !== undefined) {
    let valid = Array.isArray(series);
    for (let index = 0; valid && index < series.length; index++) valid = typeof series[index] === 'string';
    if (!valid) throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (colormap !== undefined && typeof colormap !== 'string') {
    throw invalidOption(subject, '"colormap" must be the name of a d3-scale-chromatic colormap.');
  }
  if (colorDomain !== 'auto' && !isFixedDomain(colorDomain)) {
    throw invalidOption(subject, '"colorDomain" must be "auto" or [min, max], two finite numbers with min < max.');
  }
  if (rowOrigin !== 'top' && rowOrigin !== 'bottom') {
    throw invalidOption(subject, '"rowOrigin" must be "top" or "bottom".');
  }
  return { series, colormap, colorDomain, rowOrigin };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Whether two domains are equal: both `'auto'`, or the same two numbers. */
export function sameDomain(a: AttentionHeatmapDomain, b: AttentionHeatmapDomain): boolean {
  if (a === b) return true;
  if (a === 'auto' || b === 'auto') return false;
  return a[0] === b[0] && a[1] === b[1];
}
