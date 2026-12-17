import type { GestureCondition, ModifierKey, PointerKind } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/** The rectangle's default fill opacity: about time-chart's grey at 0.5 over a light background. */
export const DEFAULT_FILL_OPACITY = 0.25;

/** The rectangle's outline opacity: time-chart drew the whole rectangle at 0.5. */
export const STROKE_OPACITY = 0.5;

/**
 * Options for {@link chartSelectZoom}. Every option is optional, and each can change on any render:
 * the plugin's `update` applies it without reinstalling, from the next gesture on.
 *
 * @typeParam TName - The plugin's name, as a literal type.
 */
export interface ChartSelectZoomOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartSelectZoom'`.
   */
  readonly name?: TName;
  /**
   * The pointer-downs that start a selection: one condition, or a list of them, any of which
   * starts one. Each condition gives the mouse buttons, the modifier keys held, exactly, and the
   * pointer types, as for `PluginContext.onGesture`; a field left out takes `onGesture`'s default:
   * primary button, no modifier, any pointer type.
   *
   * The default, primary-button drag with Ctrl held (⌘ on macOS), matches `chartZoom`'s Ctrl/⌘ +
   * wheel and collides with neither `chartPan`, which takes plain drags, a range selector on
   * Shift + drag, nor `chartSelect` on Alt + drag. Pick a gesture no other installed plugin claims:
   * where two overlap, the plugin later in the `plugins` array gets the drag.
   *
   * Touch contacts carry no modifier key, so the default can't start from a touch screen. A
   * gesture a finger can start, one with `modifiers: []` that allows touch, takes one-finger drags
   * over the plot area from the browser so they select rather than scroll the page; with
   * `chartPan` also installed, it takes one-finger panning from `chartPan` when it comes later in
   * the `plugins` array.
   *
   * @defaultValue Ctrl or ⌘ + primary-button drag, with a mouse or a pen:
   * `[{ buttons: [0], modifiers: ['ctrl'], pointerTypes: ['mouse', 'pen'] }, { buttons: [0], modifiers: ['meta'], pointerTypes: ['mouse', 'pen'] }]`.
   */
  readonly gesture?: GestureCondition | readonly GestureCondition[];
  /**
   * Whether a selection zooms the x axis. Turned off, the rectangle spans the plot's full width and
   * the x domain is left as it is.
   *
   * @defaultValue `true`.
   */
  readonly x?: boolean;
  /**
   * Whether a selection zooms the y axis. Turned off, the rectangle spans the plot's full height
   * and the y domain is left as it is.
   *
   * @defaultValue `true`.
   */
  readonly y?: boolean;
  /**
   * Whether a second pointer going down during a selection, such as a second finger, cancels it.
   * Off, the second pointer is ignored and the selection carries on.
   *
   * @defaultValue `false`.
   */
  readonly cancelOnSecondPointer?: boolean;
  /**
   * The rectangle's outline colour: any CSS colour. It's drawn at 50% opacity. A colour the browser
   * doesn't accept is reported as `INVALID_DATA` in development builds, and the theme's is used.
   *
   * @defaultValue the theme's `--chartgl-axis-color`, which defaults to the text colour.
   */
  readonly stroke?: string;
  /**
   * The rectangle's fill colour: any CSS colour, drawn at {@link ChartSelectZoomOptions.fillOpacity}.
   * A colour the browser doesn't accept is reported as `INVALID_DATA` in development builds, and the
   * theme's is used.
   *
   * @defaultValue the theme's `--chartgl-axis-color`, which defaults to the text colour.
   */
  readonly fill?: string;
  /**
   * The opacity of the rectangle's fill, from 0 to 1.
   *
   * @defaultValue `0.25`.
   */
  readonly fillOpacity?: number;
}

/** A gesture condition with every field set. */
export interface ResolvedGesture {
  readonly buttons: readonly number[] | 'any';
  readonly modifiers: readonly ModifierKey[] | 'any';
  readonly pointerTypes: readonly PointerKind[] | 'any';
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartSelectZoomOptions {
  readonly gestures: readonly ResolvedGesture[];
  readonly x: boolean;
  readonly y: boolean;
  readonly cancelOnSecondPointer: boolean;
  /** `undefined`: the theme's. */
  readonly stroke: string | undefined;
  /** `undefined`: the theme's. */
  readonly fill: string | undefined;
  readonly fillOpacity: number;
}

const DEFAULT_GESTURES: readonly ResolvedGesture[] = [
  { buttons: [0], modifiers: ['ctrl'], pointerTypes: ['mouse', 'pen'] },
  { buttons: [0], modifiers: ['meta'], pointerTypes: ['mouse', 'pen'] },
];

const MODIFIERS: ReadonlySet<unknown> = new Set<ModifierKey>(['shift', 'alt', 'ctrl', 'meta']);
const POINTER_TYPES: ReadonlySet<unknown> = new Set<PointerKind>(['mouse', 'pen', 'touch']);

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isListOf(value: unknown, allowed: (item: unknown) => boolean): value is readonly unknown[] {
  return Array.isArray(value) && value.every(allowed);
}

function resolveCondition(condition: unknown, subject: string): ResolvedGesture {
  if (typeof condition !== 'object' || condition === null) {
    throw invalidOption(subject, '"gesture" must be an object or an array of objects.');
  }
  const { buttons = [0], modifiers = [], pointerTypes = 'any' } = condition as GestureCondition;
  if (buttons !== 'any' && !isListOf(buttons, (button) => Number.isInteger(button) && (button as number) >= 0)) {
    throw invalidOption(subject, '"gesture.buttons" must be an array of PointerEvent.button values, or "any".');
  }
  if (modifiers !== 'any' && !isListOf(modifiers, (key) => MODIFIERS.has(key))) {
    throw invalidOption(subject, '"gesture.modifiers" must be an array of "shift", "alt", "ctrl" and "meta", or "any".');
  }
  if (pointerTypes !== 'any' && !isListOf(pointerTypes, (kind) => POINTER_TYPES.has(kind))) {
    throw invalidOption(subject, '"gesture.pointerTypes" must be an array of "mouse", "pen" and "touch", or "any".');
  }
  return {
    buttons: buttons === 'any' ? 'any' : [...buttons],
    modifiers: modifiers === 'any' ? 'any' : [...modifiers],
    pointerTypes: pointerTypes === 'any' ? 'any' : [...pointerTypes],
  };
}

function resolveGestures(gesture: unknown, subject: string): readonly ResolvedGesture[] {
  if (gesture === undefined) return DEFAULT_GESTURES;
  if (!Array.isArray(gesture)) return [resolveCondition(gesture, subject)];
  if (gesture.length === 0) throw invalidOption(subject, '"gesture" must hold at least one condition.');
  return gesture.map((condition) => resolveCondition(condition, subject));
}

function resolveFlag(value: unknown, fallback: boolean, subject: string, key: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalidOption(subject, `"${key}" must be a boolean.`);
  return value;
}

function resolveColor(value: unknown, subject: string, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalidOption(subject, `"${key}" must be a CSS colour string.`);
  return value.trim() === '' ? undefined : value;
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartSelectZoom"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartSelectZoomOptions(
  options: ChartSelectZoomOptions,
  subject: string,
): ResolvedChartSelectZoomOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { fillOpacity = DEFAULT_FILL_OPACITY } = options;
  if (!(typeof fillOpacity === 'number' && fillOpacity >= 0 && fillOpacity <= 1)) {
    throw invalidOption(subject, '"fillOpacity" must be a number from 0 to 1.');
  }
  return {
    gestures: resolveGestures(options.gesture, subject),
    x: resolveFlag(options.x, true, subject, 'x'),
    y: resolveFlag(options.y, true, subject, 'y'),
    cancelOnSecondPointer: resolveFlag(options.cancelOnSecondPointer, false, subject, 'cancelOnSecondPointer'),
    stroke: resolveColor(options.stroke, subject, 'stroke'),
    fill: resolveColor(options.fill, subject, 'fill'),
    fillOpacity,
  };
}

function sameList<T>(a: readonly T[] | 'any', b: readonly T[] | 'any'): boolean {
  if (a === 'any' || b === 'any') return a === b;
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Whether two gesture lists start on the same pointer-downs, condition by condition. */
export function sameGestures(a: readonly ResolvedGesture[], b: readonly ResolvedGesture[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (gesture, index) =>
        sameList(gesture.buttons, b[index].buttons) &&
        sameList(gesture.modifiers, b[index].modifiers) &&
        sameList(gesture.pointerTypes, b[index].pointerTypes),
    )
  );
}
