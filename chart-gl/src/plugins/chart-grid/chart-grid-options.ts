import { ChartGLError } from '../../data/chart-gl-error.js';

/** How the zero line is drawn. Every field is optional. See {@link ChartGridOptions.zeroLine}. */
export interface ZeroLineOptions {
  /**
   * The line's colour: any CSS colour.
   *
   * @defaultValue the theme's `axisColor` (`--chartgl-axis-color`).
   */
  readonly color?: string;
  /**
   * The line's width in CSS pixels: a finite number above 0.
   *
   * @defaultValue `1`.
   */
  readonly lineWidth?: number;
  /**
   * The line's opacity, from 0 to 1.
   *
   * @defaultValue `1`.
   */
  readonly opacity?: number;
  /**
   * The line's dash pattern, as SVG's `stroke-dasharray` takes it: dash and gap lengths in CSS
   * pixels, separated by commas or spaces. An empty string draws a solid line.
   *
   * @defaultValue `''`: solid.
   */
  readonly dashArray?: string;
}

/**
 * Options for {@link chartGrid}. Every option is optional. The defaults for colour, width,
 * opacity and dash are time-chart's grid defaults, with the colour taken from the theme.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartGridOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartGrid'`.
   */
  readonly name?: TName;
  /**
   * Whether to draw horizontal lines, at the y axis' tick values.
   *
   * @defaultValue `true`.
   */
  readonly showHorizontal?: boolean;
  /**
   * Whether to draw vertical lines, at the x axis' tick values.
   *
   * @defaultValue `true`.
   */
  readonly showVertical?: boolean;
  /**
   * A hint for how many vertical lines there are: a finite number above 0. Lines sit at the x
   * scale's tick values for this count, which d3 rounds to nice values, so the actual count
   * differs. On an `index` axis, lines sit at whole categories only.
   *
   * Give `chartTicks` the same `xTicks` and the lines sit on its ticks. With both left at their
   * defaults they do too on `linear` and `time` axes.
   *
   * @defaultValue `undefined`: the scale's default, 10.
   */
  readonly xTicks?: number;
  /** A hint for how many horizontal lines there are. See {@link ChartGridOptions.xTicks}. */
  readonly yTicks?: number;
  /**
   * The lines' colour: any CSS colour.
   *
   * @defaultValue the theme's `gridColor` (`--chartgl-grid-color`).
   */
  readonly color?: string;
  /**
   * The lines' width in CSS pixels: a finite number above 0.
   *
   * @defaultValue `1`.
   */
  readonly lineWidth?: number;
  /**
   * The lines' opacity, from 0 to 1.
   *
   * @defaultValue `0.5`.
   */
  readonly opacity?: number;
  /**
   * The lines' dash pattern, as SVG's `stroke-dasharray` takes it, such as `'4,2'`. An empty
   * string draws solid lines.
   *
   * @defaultValue `'2,2'`.
   */
  readonly dashArray?: string;
  /**
   * An emphasized horizontal line at y = 0, drawn only while 0 is within the y domain: `true` for
   * the default style, or a {@link ZeroLineOptions} to change it.
   *
   * Compared one level deep, so an inline object with the same values is no change.
   *
   * @defaultValue `false`.
   */
  readonly zeroLine?: boolean | ZeroLineOptions;
}

/** A line style with every field decided. `color` is `undefined` while it follows the theme. */
export interface ResolvedLineStyle {
  readonly color: string | undefined;
  readonly lineWidth: number;
  readonly opacity: number;
  readonly dashArray: string;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartGridOptions {
  readonly showHorizontal: boolean;
  readonly showVertical: boolean;
  readonly xTicks: number | undefined;
  readonly yTicks: number | undefined;
  readonly grid: ResolvedLineStyle;
  /** `undefined` when the zero line is off. */
  readonly zeroLine: ResolvedLineStyle | undefined;
}

const DEFAULT_GRID_STYLE: ResolvedLineStyle = Object.freeze({
  color: undefined,
  lineWidth: 1,
  opacity: 0.5,
  dashArray: '2,2',
});

const DEFAULT_ZERO_LINE_STYLE: ResolvedLineStyle = Object.freeze({
  color: undefined,
  lineWidth: 1,
  opacity: 1,
  dashArray: '',
});

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveFlag(value: unknown, subject: string, key: string): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

function resolveCount(value: unknown, subject: string, key: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw invalidOption(subject, `"${key}" must be a finite number above 0.`);
  }
  return value;
}

function resolveStyle(
  options: ZeroLineOptions,
  defaults: ResolvedLineStyle,
  subject: string,
  prefix: string,
): ResolvedLineStyle {
  const { color, lineWidth = defaults.lineWidth, opacity = defaults.opacity, dashArray = defaults.dashArray } = options;
  if (color !== undefined && typeof color !== 'string') throw invalidOption(subject, `"${prefix}color" must be a CSS colour string.`);
  if (typeof lineWidth !== 'number' || !Number.isFinite(lineWidth) || lineWidth <= 0) {
    throw invalidOption(subject, `"${prefix}lineWidth" must be a finite number above 0.`);
  }
  if (typeof opacity !== 'number' || !(opacity >= 0 && opacity <= 1)) {
    throw invalidOption(subject, `"${prefix}opacity" must be a number from 0 to 1.`);
  }
  if (typeof dashArray !== 'string') throw invalidOption(subject, `"${prefix}dashArray" must be a string.`);
  return { color: color?.trim() === '' ? undefined : color, lineWidth, opacity, dashArray: dashArray.trim() };
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartGrid"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartGridOptions(options: ChartGridOptions, subject: string): ResolvedChartGridOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { zeroLine } = options;
  let resolvedZeroLine: ResolvedLineStyle | undefined;
  if (zeroLine === true) {
    resolvedZeroLine = DEFAULT_ZERO_LINE_STYLE;
  } else if (typeof zeroLine === 'object' && zeroLine !== null) {
    resolvedZeroLine = resolveStyle(zeroLine, DEFAULT_ZERO_LINE_STYLE, subject, 'zeroLine.');
  } else if (zeroLine !== undefined && zeroLine !== false) {
    throw invalidOption(subject, '"zeroLine" must be a boolean or an object.');
  }
  return {
    showHorizontal: resolveFlag(options.showHorizontal, subject, 'showHorizontal'),
    showVertical: resolveFlag(options.showVertical, subject, 'showVertical'),
    xTicks: resolveCount(options.xTicks, subject, 'xTicks'),
    yTicks: resolveCount(options.yTicks, subject, 'yTicks'),
    grid: resolveStyle(options, DEFAULT_GRID_STYLE, subject, ''),
    zeroLine: resolvedZeroLine,
  };
}

function sameStyle(a: ResolvedLineStyle | undefined, b: ResolvedLineStyle | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.color === b.color && a.lineWidth === b.lineWidth && a.opacity === b.opacity && a.dashArray === b.dashArray;
}

/** Whether two resolved options draw the same grid. */
export function sameGridOptions(a: ResolvedChartGridOptions, b: ResolvedChartGridOptions): boolean {
  return (
    a.showHorizontal === b.showHorizontal &&
    a.showVertical === b.showVertical &&
    a.xTicks === b.xTicks &&
    a.yTicks === b.yTicks &&
    sameStyle(a.grid, b.grid) &&
    sameStyle(a.zeroLine, b.zeroLine)
  );
}
