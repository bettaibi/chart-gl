import { ChartGLError } from '../../data/chart-gl-error.js';

/** The default {@link RadarChartOptions.ringCount}. */
export const DEFAULT_RING_COUNT = 5;
/** The default {@link RadarChartOptions.hitRadius}, in CSS pixels. */
export const DEFAULT_HIT_RADIUS = 12;

/**
 * Formats a ring's value label. Its return value is rendered as text only, never parsed as HTML
 * (Architecture §11).
 *
 * @param value - The ring's value on the radial scale, such as `20` or the scale's maximum.
 * @returns The label. Anything other than a string is converted with `String`.
 */
export type RadarRingLabelFormatter = (value: number) => string;

/**
 * Options for {@link radarChart}. Every option is optional. Changing any of them redraws the radar
 * on the next frame; nothing is reinstalled. A {@link RadarChartOptions.ringLabelFormat} re-created
 * on every render is not a change: the chart always calls the newest one.
 *
 * There's one radial scale, shared by every dimension (FEAT-029 §20, decided): per-dimension
 * scales aren't offered.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface RadarChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'radarChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin may draw: series with a `{ label, value }` records store,
   * among these when set. Compared by content, so an inline array is no change. The first of them
   * gives the dimensions.
   *
   * @defaultValue `undefined`: every series with a `{ label, value }` records store.
   */
  readonly series?: readonly string[];
  /**
   * A fixed maximum for the radial scale, which then runs from 0 to it whatever the data and
   * whichever series are hidden. A finite number above 0. Values above it are drawn on the
   * outermost ring, and keep their own value on hover.
   *
   * @defaultValue `undefined`: the largest value across the visible series, or 1 when no visible
   *   value is above 0.
   */
  readonly max?: number;
  /**
   * About how many rings to draw, as d3's `ticks` takes its count: the rings sit at round values of
   * the radial scale, and there's always one more on the scale's maximum, the outermost. A finite
   * number of at least 1.
   *
   * @defaultValue `5`.
   */
  readonly ringCount?: number;
  /**
   * The rings' shape: `'polygon'` joins the spokes with straight lines, `'circle'` draws circles.
   * With fewer than three dimensions, rings are always circles.
   *
   * @defaultValue `'polygon'`.
   */
  readonly ringShape?: 'polygon' | 'circle';
  /**
   * Whether each ring's value is shown, along the first spoke, at 12 o'clock. A label that would
   * overlap the one outside it is left out; the outermost ring's always shows.
   *
   * @defaultValue `true`.
   */
  readonly ringLabels?: boolean;
  /**
   * Formats the ring labels. See {@link RadarRingLabelFormatter}. A formatter that throws is
   * reported through the chart's `error` event as `PLUGIN_FAILED`, once until it succeeds again,
   * and the default labels are shown meanwhile.
   *
   * @defaultValue `undefined`: the value in the browser's locale format, such as `1,234.5`, as the
   *   tooltip shows values.
   */
  readonly ringLabelFormat?: RadarRingLabelFormatter;
  /**
   * The opacity of every polygon's fill, from 0 (transparent) to 1 (opaque), multiplied with the
   * series colour's own alpha. The outline is always opaque.
   *
   * @defaultValue `undefined`: the theme's `fillOpacity`, from the `--chartgl-fill-opacity` custom
   *   property (0.4 unless the theme sets it).
   */
  readonly fillOpacity?: number;
  /**
   * How far from a vertex, in CSS pixels, the pointer still hovers it. A finite number of at least 0.
   *
   * @defaultValue `12`.
   */
  readonly hitRadius?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedRadarChartOptions {
  readonly series: readonly string[] | undefined;
  readonly max: number | undefined;
  readonly ringCount: number;
  readonly ringShape: 'polygon' | 'circle';
  readonly ringLabels: boolean;
  readonly ringLabelFormat: RadarRingLabelFormatter | undefined;
  /** The `fillOpacity` option; `undefined` takes the theme's. */
  readonly fillOpacity: number | undefined;
  readonly hitRadius: number;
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
 * @param subject - Names the plugin in error messages, such as `plugin "radarChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveRadarChartOptions(options: RadarChartOptions, subject: string): ResolvedRadarChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const {
    series,
    max,
    ringCount = DEFAULT_RING_COUNT,
    ringShape = 'polygon',
    ringLabels = true,
    ringLabelFormat,
    fillOpacity,
    hitRadius = DEFAULT_HIT_RADIUS,
  } = options;
  if (series !== undefined) {
    let valid = Array.isArray(series);
    for (let index = 0; valid && index < series.length; index++) valid = typeof series[index] === 'string';
    if (!valid) throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (max !== undefined && !(isFiniteNumber(max) && max > 0)) {
    throw invalidOption(subject, '"max" must be a finite number above 0.');
  }
  if (!(isFiniteNumber(ringCount) && ringCount >= 1)) {
    throw invalidOption(subject, '"ringCount" must be a finite number of at least 1.');
  }
  if (ringShape !== 'polygon' && ringShape !== 'circle') {
    throw invalidOption(subject, '"ringShape" must be "polygon" or "circle".');
  }
  if (typeof ringLabels !== 'boolean') throw invalidOption(subject, '"ringLabels" must be a boolean.');
  if (ringLabelFormat !== undefined && typeof ringLabelFormat !== 'function') {
    throw invalidOption(subject, '"ringLabelFormat" must be a function.');
  }
  if (fillOpacity !== undefined && !(isFiniteNumber(fillOpacity) && fillOpacity >= 0 && fillOpacity <= 1)) {
    throw invalidOption(subject, '"fillOpacity" must be a number from 0 to 1.');
  }
  if (!(isFiniteNumber(hitRadius) && hitRadius >= 0)) {
    throw invalidOption(subject, '"hitRadius" must be a finite number of pixels, at least 0.');
  }
  return { series, max, ringCount, ringShape, ringLabels, ringLabelFormat, fillOpacity, hitRadius };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Whether two resolved options draw the same radar. Formatters are stable wrappers: compared by identity. */
export function sameRadarOptions(a: ResolvedRadarChartOptions, b: ResolvedRadarChartOptions): boolean {
  return (
    sameRestriction(a.series, b.series) &&
    a.max === b.max &&
    a.ringCount === b.ringCount &&
    a.ringShape === b.ringShape &&
    a.ringLabels === b.ringLabels &&
    a.ringLabelFormat === b.ringLabelFormat &&
    a.fillOpacity === b.fillOpacity &&
    a.hitRadius === b.hitRadius
  );
}
