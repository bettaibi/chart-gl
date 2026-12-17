import { ChartGLError } from '../../data/chart-gl-error.js';

/** A corner of the chart, where {@link chartLegend} places the legend. */
export type LegendPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';

const POSITIONS: readonly LegendPosition[] = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];

/**
 * Options for {@link chartLegend}. Every option is optional, and every one can change on any render:
 * `update` applies it without reinstalling the plugin.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartLegendOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartLegend'`.
   */
  readonly name?: TName;
  /**
   * The corner of the chart the legend sits in, 20 CSS pixels from both of its edges.
   *
   * @defaultValue `'top-right'`, as in time-chart.
   */
  readonly position?: LegendPosition;
  /**
   * Whether the item list sits behind a **Legend** button that opens and closes it, as time-chart's
   * dropdown did. The button is a real `<button>` that exposes whether the list is open through
   * `aria-expanded`.
   *
   * @defaultValue `false`: the items are always visible, so every series' colour can be read
   * without opening anything.
   */
  readonly collapsible?: boolean;
  /**
   * Whether a collapsible legend starts closed. It applies when the legend becomes collapsible: when
   * it's installed with `collapsible: true`, or when `collapsible` changes to `true`. Afterwards the
   * user opens and closes it, and changing this option alone doesn't move it. Ignored while
   * `collapsible` is `false`.
   *
   * @defaultValue `true`: closed, as time-chart's dropdown started.
   */
  readonly defaultCollapsed?: boolean;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartLegendOptions {
  readonly position: LegendPosition;
  readonly collapsible: boolean;
  readonly defaultCollapsed: boolean;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveBoolean(value: unknown, fallback: boolean, subject: string, key: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartLegend"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartLegendOptions(options: ChartLegendOptions, subject: string): ResolvedChartLegendOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { position = 'top-right' } = options;
  if (!POSITIONS.includes(position)) {
    throw invalidOption(subject, `"position" must be one of ${POSITIONS.map((value) => `'${value}'`).join(', ')}.`);
  }
  return {
    position,
    collapsible: resolveBoolean(options.collapsible, false, subject, 'collapsible'),
    defaultCollapsed: resolveBoolean(options.defaultCollapsed, true, subject, 'defaultCollapsed'),
  };
}
