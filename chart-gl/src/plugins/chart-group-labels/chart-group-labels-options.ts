import { ChartGLError } from '../../data/chart-gl-error.js';

/** How far right of its bracket a group's label starts, in CSS pixels, as in time-chart. */
export const LABEL_GAP = 4;

/** One labelled y-range: a group of rows or series. */
export interface GroupLabel {
  /** The text drawn beside the bracket, in bold. Rendered as text only, never as HTML. */
  readonly label: string;
  /**
   * One end of the bracket, in y data units. The bracket spans `yStart` to `yEnd` in either order.
   * A group whose ends aren't both finite numbers isn't drawn.
   */
  readonly yStart: number;
  /** The other end of the bracket, in y data units. */
  readonly yEnd: number;
  /**
   * The label's colour: any CSS colour. The bracket always takes
   * {@link ChartGroupLabelsOptions.strokeColor}.
   *
   * @defaultValue the theme's `textColor` (`--chartgl-text-color`).
   */
  readonly color?: string;
}

/**
 * Options for {@link chartGroupLabels}. Every option is optional. The size defaults are
 * time-chart's.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartGroupLabelsOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. Give each instance its own name to
   * install several.
   *
   * @defaultValue `'chartGroupLabels'`.
   */
  readonly name?: TName;
  /**
   * The groups to label. The list is copied: changing the array afterwards changes nothing until
   * it's passed again, here or through {@link ChartGroupLabelsApi.setGroups}. time-chart called this
   * `groupLabels`.
   *
   * @defaultValue `[]`.
   */
  readonly groups?: readonly GroupLabel[];
  /**
   * How far right of the plot area's right edge the brackets sit, in CSS pixels: a finite number.
   *
   * @defaultValue `10`.
   */
  readonly offset?: number;
  /**
   * The brackets' colour: any CSS colour.
   *
   * @defaultValue the theme's `axisColor` (`--chartgl-axis-color`), where time-chart used `#808080`.
   */
  readonly strokeColor?: string;
  /**
   * The brackets' line width in CSS pixels: a finite number above 0.
   *
   * @defaultValue `2`.
   */
  readonly strokeWidth?: number;
  /**
   * The labels' font size in CSS pixels: a finite number above 0. Labels are bold, in the theme's
   * `fontFamily`.
   *
   * @defaultValue `12`.
   */
  readonly fontSize?: number;
  /**
   * The length of the caps at both ends of each bracket, pointing back toward the plot, in CSS
   * pixels: a finite number of 0 or more. `0` draws no caps. time-chart called this
   * `horizontalCapLength`.
   *
   * @defaultValue `10`.
   */
  readonly capLength?: number;
}

/**
 * The runtime API of {@link chartGroupLabels}, which the chart handle's `plugin(name)` returns.
 */
export interface ChartGroupLabelsApi {
  /**
   * Replaces the groups, redrawing on the next frame, as time-chart's `setGroupLabels` did. The list
   * is copied. It stays until the next call, or until the `groups` option changes content:
   * whichever came last wins. The other options are kept.
   *
   * A list that isn't an array of `{ label: string, yStart: number, yEnd: number, color?: string }`
   * is rejected: development builds throw `ChartGLError('INVALID_DATA')`, production builds ignore
   * the call. A group whose ends aren't both finite isn't drawn, and development builds report it
   * through `onError`.
   */
  setGroups(groups: readonly GroupLabel[]): void;
}

/** A validated group list: the drawable groups, copied, and how many were left out. */
export interface ResolvedGroupList {
  readonly groups: readonly GroupLabel[];
  /** Groups whose `yStart` or `yEnd` isn't a finite number. */
  readonly skipped: number;
}

/** The visual options as the plugin uses them. A colour is `undefined` while it follows the theme. */
export interface ResolvedGroupLabelsStyle {
  readonly offset: number;
  readonly strokeColor: string | undefined;
  readonly strokeWidth: number;
  readonly fontSize: number;
  readonly capLength: number;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartGroupLabelsOptions {
  readonly groups: ResolvedGroupList;
  readonly style: ResolvedGroupLabelsStyle;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function emptyToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value;
}

/**
 * Validates and copies a group list.
 *
 * @param source - Names the list in error messages, such as `"groups"` or `setGroups()`.
 * @throws ChartGLError `INVALID_DATA` if the list isn't an array of groups. Messages give
 *   positions, never labels or values (Architecture §15).
 */
export function resolveGroupList(value: unknown, subject: string, source: string): ResolvedGroupList {
  if (value === undefined) return { groups: [], skipped: 0 };
  if (!Array.isArray(value)) throw invalidOption(subject, `${source} must be an array of { label, yStart, yEnd, color? }.`);
  const groups: GroupLabel[] = [];
  let skipped = 0;
  value.forEach((item: unknown, index) => {
    const at = `${source}[${index}]`;
    if (typeof item !== 'object' || item === null) throw invalidOption(subject, `${at} must be an object { label, yStart, yEnd }.`);
    const { label, yStart, yEnd, color } = item as Partial<Record<keyof GroupLabel, unknown>>;
    if (typeof label !== 'string') throw invalidOption(subject, `${at}.label must be a string.`);
    if (typeof yStart !== 'number') throw invalidOption(subject, `${at}.yStart must be a number.`);
    if (typeof yEnd !== 'number') throw invalidOption(subject, `${at}.yEnd must be a number.`);
    if (color !== undefined && typeof color !== 'string') throw invalidOption(subject, `${at}.color must be a CSS colour string.`);
    if (!(Number.isFinite(yStart) && Number.isFinite(yEnd))) {
      skipped++;
      return;
    }
    const own = emptyToUndefined(color);
    groups.push(own === undefined ? { label, yStart, yEnd } : { label, yStart, yEnd, color: own });
  });
  return { groups, skipped };
}

function resolveNumber(value: unknown, fallback: number, subject: string, key: string, minimum: 'any' | 'zero' | 'positive'): number {
  if (value === undefined) return fallback;
  const valid =
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (minimum === 'any' || (minimum === 'zero' ? value >= 0 : value > 0));
  if (!valid) {
    const bound = minimum === 'any' ? '' : minimum === 'zero' ? ' of 0 or more' : ' above 0';
    throw invalidOption(subject, `"${key}" must be a finite number${bound}.`);
  }
  return value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartGroupLabels"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartGroupLabelsOptions(
  options: ChartGroupLabelsOptions,
  subject: string,
): ResolvedChartGroupLabelsOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { strokeColor } = options;
  if (strokeColor !== undefined && typeof strokeColor !== 'string') {
    throw invalidOption(subject, '"strokeColor" must be a CSS colour string.');
  }
  return {
    groups: resolveGroupList(options.groups, subject, '"groups"'),
    style: {
      offset: resolveNumber(options.offset, 10, subject, 'offset', 'any'),
      strokeColor: emptyToUndefined(strokeColor),
      strokeWidth: resolveNumber(options.strokeWidth, 2, subject, 'strokeWidth', 'positive'),
      fontSize: resolveNumber(options.fontSize, 12, subject, 'fontSize', 'positive'),
      capLength: resolveNumber(options.capLength, 10, subject, 'capLength', 'zero'),
    },
  };
}

/** Whether two group lists draw the same brackets and labels. */
export function sameGroupList(a: ResolvedGroupList, b: ResolvedGroupList): boolean {
  return (
    a.skipped === b.skipped &&
    a.groups.length === b.groups.length &&
    a.groups.every((group, index) => {
      const other = b.groups[index];
      return (
        other !== undefined &&
        group.label === other.label &&
        Object.is(group.yStart, other.yStart) &&
        Object.is(group.yEnd, other.yEnd) &&
        group.color === other.color
      );
    })
  );
}

/** Whether two resolved styles draw the same way. */
export function sameGroupLabelsStyle(a: ResolvedGroupLabelsStyle, b: ResolvedGroupLabelsStyle): boolean {
  return (
    a.offset === b.offset &&
    a.strokeColor === b.strokeColor &&
    a.strokeWidth === b.strokeWidth &&
    a.fontSize === b.fontSize &&
    a.capLength === b.capLength
  );
}
