import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link pieChart}. Every option is optional. Changing any of them redraws the pie on
 * the next frame; nothing is reinstalled.
 *
 * Slices always follow the records' order, clockwise from 12 o'clock, and there's no option to
 * sort them or move the start (FEAT-028 §20, decided).
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface PieChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'pieChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin may draw. A pie draws one series: the first series with a
   * `{ label, value }` records store, among these when set. Compared by content, so an inline
   * array is no change.
   *
   * @defaultValue `undefined`: every series with a `{ label, value }` records store.
   */
  readonly series?: readonly string[];
  /**
   * The radius of the hole in the middle, as a fraction of the pie's radius: `0` for a full pie,
   * `0.6` for a donut whose hole spans 60% of its radius. A number from 0 up to, but not
   * including, 1. As a fraction, the hole keeps its proportion when the chart is resized.
   *
   * @defaultValue `0`: a full pie.
   */
  readonly innerRadius?: number;
  /**
   * The gap between neighbouring slices, in radians, as d3-shape's `pie.padAngle` takes it, such as
   * `0.02`. A finite number of at least 0. d3-shape caps it at a full turn divided by the number
   * of slices drawn, and keeps the gap's width constant from the centre outwards. A pie with a
   * single slice has no gap, so it stays a full circle.
   *
   * @defaultValue `0`: no gap.
   */
  readonly padAngle?: number;
  /**
   * The radius of the slices' rounded corners, in CSS pixels, as d3-shape's `arc.cornerRadius`
   * takes it. A finite number of at least 0. d3-shape caps it at half the ring's thickness, and
   * uses less on slices too thin for it.
   *
   * @defaultValue `0`: square corners.
   */
  readonly cornerRadius?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedPieChartOptions {
  readonly series: readonly string[] | undefined;
  readonly innerRadius: number;
  readonly padAngle: number;
  readonly cornerRadius: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "pieChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolvePieChartOptions(options: PieChartOptions, subject: string): ResolvedPieChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { series, innerRadius = 0, padAngle = 0, cornerRadius = 0 } = options;
  if (series !== undefined) {
    let valid = Array.isArray(series);
    for (let index = 0; valid && index < series.length; index++) valid = typeof series[index] === 'string';
    if (!valid) throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (!isFiniteNumber(innerRadius) || innerRadius < 0 || innerRadius >= 1) {
    throw invalidOption(subject, '"innerRadius" must be a number from 0 up to, but not including, 1: a fraction of the radius.');
  }
  if (!isFiniteNumber(padAngle) || padAngle < 0) {
    throw invalidOption(subject, '"padAngle" must be a finite number of radians, at least 0.');
  }
  if (!isFiniteNumber(cornerRadius) || cornerRadius < 0) {
    throw invalidOption(subject, '"cornerRadius" must be a finite number of pixels, at least 0.');
  }
  return { series, innerRadius, padAngle, cornerRadius };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}
