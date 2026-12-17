import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link chartZoom}. Every option is optional, and each can change on any render:
 * the plugin's `update` applies it without reinstalling.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartZoomOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartZoom'`.
   */
  readonly name?: TName;
  /**
   * Whether the x axis zooms: with Ctrl/⌘ + wheel, Ctrl/⌘ + Alt + horizontal wheel, a trackpad
   * pinch, and a horizontal touch pinch.
   *
   * @defaultValue `true`.
   */
  readonly x?: boolean;
  /**
   * Whether the y axis zooms: with Ctrl/⌘ + Alt + vertical wheel, and a vertical touch pinch.
   * Plain Ctrl/⌘ + wheel and trackpad pinches zoom x only.
   *
   * @defaultValue `true`.
   */
  readonly y?: boolean;
  /**
   * Whether the wheel zooms while Ctrl or ⌘ is held, which also covers trackpad pinches: browsers
   * deliver them as wheel events with Ctrl set. When off, those events are left to the browser,
   * which zooms the page.
   *
   * @defaultValue `true` (time-chart's `enableWheelZoom`).
   */
  readonly wheel?: boolean;
  /**
   * Whether a two-finger touch pinch zooms. When on, the plugin takes pinch zooming from the
   * browser over the plot area, so the page doesn't zoom there.
   *
   * @defaultValue `true` (time-chart's `enableTouchZoom`).
   */
  readonly touch?: boolean;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartZoomOptions {
  readonly x: boolean;
  readonly y: boolean;
  readonly wheel: boolean;
  readonly touch: boolean;
}

function resolveFlag(value: unknown, subject: string, key: string): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw new ChartGLError('INVALID_DATA', `${subject}: "${key}" must be a boolean.`);
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartZoom"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartZoomOptions(options: ChartZoomOptions, subject: string): ResolvedChartZoomOptions {
  if (typeof options !== 'object' || options === null) {
    throw new ChartGLError('INVALID_DATA', `${subject}: the options must be an object.`);
  }
  return {
    x: resolveFlag(options.x, subject, 'x'),
    y: resolveFlag(options.y, subject, 'y'),
    wheel: resolveFlag(options.wheel, subject, 'wheel'),
    touch: resolveFlag(options.touch, subject, 'touch'),
  };
}
