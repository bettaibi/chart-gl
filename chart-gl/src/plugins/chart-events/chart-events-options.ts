import { ChartGLError } from '../../data/chart-gl-error.js';

/** time-chart's event-line dash pattern (`stroke-dasharray: 2 1`). */
export const LINE_DASH_ARRAY = '2 1';

/** time-chart's event-line width, in CSS pixels. */
export const LINE_WIDTH = 1;

/** time-chart's event-line opacity. */
export const LINE_OPACITY = 0.7;

/** How far right of its line an event's name starts, in CSS pixels, as in time-chart. */
export const NAME_OFFSET = 5;

/** One marked x position: a deployment, an epoch boundary, a phase change. */
export interface EventMarker {
  /** The text drawn beside the top of the line. Rendered as text only, never as HTML. */
  readonly name: string;
  /**
   * Where the line is drawn, in x data units: epoch milliseconds on a `time` axis, the category's
   * index on an `index` axis. An event whose `x` isn't a finite number isn't drawn.
   */
  readonly x: number;
}

/**
 * Options for {@link chartEvents}. Every option is optional.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartEventsOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Give each instance its own name to
   * install several.
   *
   * @defaultValue `'chartEvents'`.
   */
  readonly name?: TName;
  /**
   * The events to mark. The list is copied: changing the array afterwards changes nothing until
   * it's passed again, here or through {@link ChartEventsApi.setEvents}. Only events whose `x` lies
   * within the visible x domain are drawn.
   *
   * @defaultValue `[]`.
   */
  readonly events?: readonly EventMarker[];
  /**
   * The lines' colour: any CSS colour. Names always take the theme's text colour.
   *
   * @defaultValue the theme's `textColor` (`--chartgl-text-color`), as time-chart's
   * `currentColor` was.
   */
  readonly color?: string;
}

/**
 * The runtime API of {@link chartEvents}, which the chart handle's `plugin(name)` returns.
 */
export interface ChartEventsApi {
  /**
   * Replaces the events, redrawing on the next frame. The list is copied. The list stays until
   * the next call, or until the `events` option changes content: whichever came last wins.
   *
   * A list that isn't an array of `{ name: string, x: number }` is rejected: development builds
   * throw `ChartGLError('INVALID_DATA')`, production builds ignore the call. An event whose `x`
   * isn't finite isn't drawn, and development builds report it through `onError`.
   */
  setEvents(events: readonly EventMarker[]): void;
}

/** A validated event list: the drawable events, copied, and how many were left out. */
export interface ResolvedEventList {
  readonly events: readonly EventMarker[];
  /** Events whose `x` isn't a finite number. */
  readonly skipped: number;
}

/** The options as the plugin uses them. A colour is `undefined` while it follows the theme. */
export interface ResolvedChartEventsOptions {
  readonly events: ResolvedEventList;
  readonly color: string | undefined;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Validates and copies an event list.
 *
 * @param source - Names the list in error messages, such as `"events"` or `setEvents()`.
 * @throws ChartGLError `INVALID_DATA` if the list isn't an array of `{ name: string, x: number }`.
 *   Messages give positions, never names or values (Architecture §15).
 */
export function resolveEventList(value: unknown, subject: string, source: string): ResolvedEventList {
  if (value === undefined) return { events: [], skipped: 0 };
  if (!Array.isArray(value)) throw invalidOption(subject, `${source} must be an array of { name, x }.`);
  const events: EventMarker[] = [];
  let skipped = 0;
  value.forEach((item: unknown, index) => {
    if (typeof item !== 'object' || item === null) {
      throw invalidOption(subject, `${source}[${index}] must be an object { name, x }.`);
    }
    const { name, x } = item as Partial<Record<keyof EventMarker, unknown>>;
    if (typeof name !== 'string') throw invalidOption(subject, `${source}[${index}].name must be a string.`);
    if (typeof x !== 'number') throw invalidOption(subject, `${source}[${index}].x must be a number.`);
    if (Number.isFinite(x)) events.push({ name, x });
    else skipped++;
  });
  return { events, skipped };
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartEvents"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartEventsOptions(options: ChartEventsOptions, subject: string): ResolvedChartEventsOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { color } = options;
  if (color !== undefined && typeof color !== 'string') throw invalidOption(subject, '"color" must be a CSS colour string.');
  return {
    events: resolveEventList(options.events, subject, '"events"'),
    color: color === undefined || color.trim() === '' ? undefined : color,
  };
}

/** Whether two event lists draw the same markers. */
export function sameEventList(a: ResolvedEventList, b: ResolvedEventList): boolean {
  return (
    a.skipped === b.skipped &&
    a.events.length === b.events.length &&
    a.events.every((event, index) => {
      const other = b.events[index];
      return other !== undefined && event.name === other.name && Object.is(event.x, other.x);
    })
  );
}
