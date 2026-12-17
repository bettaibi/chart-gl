import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link chartPan}. Every option is optional, and each can change on any render:
 * the plugin's `update` applies it without reinstalling.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartPanOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartPan'`.
   */
  readonly name?: TName;
  /**
   * Whether dragging moves the x axis.
   *
   * @defaultValue `true`.
   */
  readonly x?: boolean;
  /**
   * Whether dragging moves the y axis.
   *
   * @defaultValue `true`.
   */
  readonly y?: boolean;
  /**
   * The mouse buttons that start a pan, as `PointerEvent.button` values: 0 is the primary button,
   * 1 the middle one and 2 the secondary one. `'any'` pans with every button. Pen contacts follow
   * the same rule.
   *
   * Pressing the secondary button may also open the browser's context menu.
   *
   * @defaultValue `'any'` (time-chart's `panMouseButtons`).
   */
  readonly mouseButtons?: readonly number[] | 'any';
  /**
   * How many fingers must be down for a touch drag to pan: a whole number, 1 or more. With fewer,
   * touches are left alone. With 2, one finger scrolls the page wherever the browser can, and two
   * fingers move the chart.
   *
   * @defaultValue `1` (time-chart's `touchMinPoints`).
   */
  readonly minTouches?: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartPanOptions {
  readonly x: boolean;
  readonly y: boolean;
  readonly mouseButtons: readonly number[] | 'any';
  readonly minTouches: number;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveFlag(value: unknown, subject: string, key: string): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartPan"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartPanOptions(options: ChartPanOptions, subject: string): ResolvedChartPanOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { mouseButtons = 'any', minTouches = 1 } = options;
  if (
    mouseButtons !== 'any' &&
    !(Array.isArray(mouseButtons) && mouseButtons.every((button) => Number.isInteger(button) && button >= 0))
  ) {
    throw invalidOption(subject, '"mouseButtons" must be an array of PointerEvent.button values, or "any".');
  }
  if (typeof minTouches !== 'number' || !Number.isInteger(minTouches) || minTouches < 1) {
    throw invalidOption(subject, '"minTouches" must be a whole number, 1 or more.');
  }
  return {
    x: resolveFlag(options.x, subject, 'x'),
    y: resolveFlag(options.y, subject, 'y'),
    mouseButtons: mouseButtons === 'any' ? 'any' : [...mouseButtons],
    minTouches,
  };
}

/** Whether two button settings start pans with the same buttons. */
export function sameButtons(a: readonly number[] | 'any', b: readonly number[] | 'any'): boolean {
  if (a === 'any' || b === 'any') return a === b;
  return a.length === b.length && a.every((button, index) => button === b[index]);
}
