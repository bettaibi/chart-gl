import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link chartLabel}. Every option is optional. The size and offset defaults are
 * time-chart's axis-label defaults.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartLabelOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartLabel'`.
   */
  readonly name?: TName;
  /**
   * The x axis' title, centred horizontally on the chart below the x axis. Rendered as text
   * only. An empty string draws no title.
   *
   * @defaultValue `undefined`: the title the chart type supplies, such as the PCA chart's
   *   `"PC1 (42.3%)"`, or no title when it supplies none.
   */
  readonly xTitle?: string;
  /**
   * The y axis' title, rotated −90° near the chart's left edge and centred vertically on the
   * chart. Rendered as text only. An empty string draws no title.
   *
   * @defaultValue `undefined`: the title the chart type supplies, or no title when it supplies
   *   none.
   */
  readonly yTitle?: string;
  /**
   * The titles' font size in CSS pixels: a finite number above 0. The titles are bold, in the
   * theme's `fontFamily` and `textColor`.
   *
   * @defaultValue `12`.
   */
  readonly fontSize?: number;
  /**
   * Where the x title sits relative to the x axis, in CSS pixels. A negative value puts it below
   * the axis: the top of the text sits about that far below the axis line. A positive value puts its
   * baseline that far above the axis line, inside the plot area.
   *
   * The default puts the title in the chart's bottom padding, below the tick labels, so the chart
   * needs a bottom padding of about 45 pixels to show it whole.
   *
   * @defaultValue `-25`.
   */
  readonly xOffset?: number;
  /**
   * Where the y title's baseline sits, in CSS pixels from the chart's left edge. Rotated −90°, the
   * text extends to the left of its baseline, so the offset needs to be at least the font size.
   *
   * @defaultValue `15`.
   */
  readonly yOffset?: number;
}

/**
 * The options as the plugin uses them: validated, with defaults applied. A title is `undefined`
 * when the chart type's title applies.
 */
export interface ResolvedChartLabelOptions {
  readonly xTitle: string | undefined;
  readonly yTitle: string | undefined;
  readonly fontSize: number;
  readonly xOffset: number;
  readonly yOffset: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveTitle(value: unknown, subject: string, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalidOption(subject, `"${key}" must be a string.`);
  return value;
}

function resolveNumber(value: unknown, fallback: number, subject: string, key: string, positive: boolean): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || (positive && value <= 0)) {
    throw invalidOption(subject, `"${key}" must be a finite number${positive ? ' above 0' : ''}.`);
  }
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartLabel"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartLabelOptions(options: ChartLabelOptions, subject: string): ResolvedChartLabelOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  return {
    xTitle: resolveTitle(options.xTitle, subject, 'xTitle'),
    yTitle: resolveTitle(options.yTitle, subject, 'yTitle'),
    fontSize: resolveNumber(options.fontSize, 12, subject, 'fontSize', true),
    xOffset: resolveNumber(options.xOffset, -25, subject, 'xOffset', false),
    yOffset: resolveNumber(options.yOffset, 15, subject, 'yOffset', false),
  };
}

/** Whether two resolved options draw the same titles. */
export function sameLabelOptions(a: ResolvedChartLabelOptions, b: ResolvedChartLabelOptions): boolean {
  return (
    a.xTitle === b.xTitle &&
    a.yTitle === b.yTitle &&
    a.fontSize === b.fontSize &&
    a.xOffset === b.xOffset &&
    a.yOffset === b.yOffset
  );
}
