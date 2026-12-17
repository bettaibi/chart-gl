import { ChartGLError } from '../../data/chart-gl-error.js';

/** time-chart's marker radius, in CSS pixels (`nearestPoint`'s `r: 3px`). */
export const DEFAULT_MARKER_RADIUS = 3;

/** time-chart's marker outline width, in CSS pixels: its default series line width. */
export const DEFAULT_MARKER_OUTLINE_WIDTH = 1;

/** time-chart's guide-line dash pattern (`stroke-dasharray: 2 1`). */
export const LINE_DASH_ARRAY = '2 1';

/** time-chart's guide-line width, in CSS pixels. */
export const LINE_WIDTH = 1;

/**
 * Options for {@link chartCrosshair}. Every option is optional. Colours not set here follow the
 * theme (FEAT-008) and `refreshTheme()`.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartCrosshairOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartCrosshair'`.
   */
  readonly name?: TName;
  /**
   * Whether to draw a marker on each point under the pointer, as the chart's `hover` event reports
   * it. `false` leaves only the guide lines.
   *
   * @defaultValue `true`, as in time-chart, where `crosshair` and `nearestPoint` were both default
   * plugins.
   */
  readonly markers?: boolean;
  /**
   * The guide lines' colour: any CSS colour.
   *
   * @defaultValue the theme's `axisColor` (`--chartgl-axis-color`), which defaults to the text
   * colour, as time-chart's `currentColor` did.
   */
  readonly color?: string;
  /**
   * The markers' radius in CSS pixels: a finite number above 0.
   *
   * @defaultValue `3`, as in time-chart.
   */
  readonly markerRadius?: number;
  /**
   * The markers' fill: any CSS colour. Their outline is always the hovered item's colour: its
   * series' colour, or the item's own, such as a bar category's.
   *
   * @defaultValue the theme's overlay background (`--chartgl-overlay-background`), as time-chart's
   * `--background-overlay` was.
   */
  readonly markerFill?: string;
  /**
   * The width of the markers' outline in CSS pixels: a finite number above 0.
   *
   * @defaultValue `1`, time-chart's default series line width.
   */
  readonly markerOutlineWidth?: number;
}

/**
 * The options as the plugin uses them: validated, with defaults applied. A colour is `undefined`
 * while it follows the theme.
 */
export interface ResolvedChartCrosshairOptions {
  readonly markers: boolean;
  readonly color: string | undefined;
  readonly markerRadius: number;
  readonly markerFill: string | undefined;
  readonly markerOutlineWidth: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveColor(value: unknown, subject: string, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalidOption(subject, `"${key}" must be a CSS colour string.`);
  return value.trim() === '' ? undefined : value;
}

function resolveSize(value: unknown, fallback: number, subject: string, key: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw invalidOption(subject, `"${key}" must be a finite number above 0.`);
  }
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartCrosshair"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartCrosshairOptions(
  options: ChartCrosshairOptions,
  subject: string,
): ResolvedChartCrosshairOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { markers = true } = options;
  if (typeof markers !== 'boolean') throw invalidOption(subject, '"markers" must be a boolean.');
  return {
    markers,
    color: resolveColor(options.color, subject, 'color'),
    markerRadius: resolveSize(options.markerRadius, DEFAULT_MARKER_RADIUS, subject, 'markerRadius'),
    markerFill: resolveColor(options.markerFill, subject, 'markerFill'),
    markerOutlineWidth: resolveSize(
      options.markerOutlineWidth,
      DEFAULT_MARKER_OUTLINE_WIDTH,
      subject,
      'markerOutlineWidth',
    ),
  };
}

/** Whether two resolved options draw the same crosshair. */
export function sameCrosshairOptions(a: ResolvedChartCrosshairOptions, b: ResolvedChartCrosshairOptions): boolean {
  return (
    a.markers === b.markers &&
    a.color === b.color &&
    a.markerRadius === b.markerRadius &&
    a.markerFill === b.markerFill &&
    a.markerOutlineWidth === b.markerOutlineWidth
  );
}
