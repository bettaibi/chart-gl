import type { GestureCondition, ModifierKey, PointerKind, SelectionShape } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';

/**
 * Options for {@link chartSelect}. Every option is optional, and each can change on any render:
 * the plugin's `update` applies it without reinstalling or clearing the selection.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)` is
 *   typed.
 */
export interface ChartSelectOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins.
   *
   * @defaultValue `'chartSelect'`.
   */
  readonly name?: TName;
  /**
   * The shape the end user draws: `'box'`, an axis-aligned rectangle from where the drag starts to
   * where it ends, or `'lasso'`, a free-form loop following the pointer, closed from its last point
   * back to its first. The runtime API's `setShape` changes it too; a later change of this option
   * applies again.
   *
   * @defaultValue `'box'`.
   */
  readonly shape?: SelectionShape;
  /**
   * The pointer-downs that start a selection: the mouse buttons, the modifier keys held, exactly,
   * and the pointer types, as for `PluginContext.onGesture`. Each field left out takes its default
   * here.
   *
   * The default, Alt + primary-button drag (Option on macOS), collides with neither `chartPan`,
   * which takes plain drags, nor a range selector on Shift + drag. Pick a gesture no other installed
   * plugin claims: where two overlap, the plugin later in the `plugins` array gets the drag.
   * Touch contacts carry no modifier key, so with a modifier required a selection can't start from
   * a touch screen; offer touch users the runtime API, or a gesture without modifiers. A gesture
   * a finger can start takes one-finger drags over the plot area from the browser, so they select
   * rather than scroll the page.
   *
   * @defaultValue `{ buttons: [0], modifiers: ['alt'], pointerTypes: 'any' }`.
   */
  readonly gesture?: GestureCondition;
  /**
   * While a selection holds points, what the opacity of the points it doesn't hold is multiplied
   * by, from 0 (hidden) to 1 (not dimmed). Selected points keep their normal appearance.
   *
   * @defaultValue the theme's `--chartgl-dim-opacity`, `0.15` unless set.
   */
  readonly dimOpacity?: number;
}

/** A gesture condition with every field set. */
export interface ResolvedGesture {
  readonly buttons: readonly number[] | 'any';
  readonly modifiers: readonly ModifierKey[] | 'any';
  readonly pointerTypes: readonly PointerKind[] | 'any';
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedChartSelectOptions {
  readonly shape: SelectionShape;
  readonly gesture: ResolvedGesture;
  /** `undefined`: the theme's. */
  readonly dimOpacity: number | undefined;
}

const MODIFIERS: ReadonlySet<unknown> = new Set<ModifierKey>(['shift', 'alt', 'ctrl', 'meta']);
const POINTER_TYPES: ReadonlySet<unknown> = new Set<PointerKind>(['mouse', 'pen', 'touch']);

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isListOf(value: unknown, allowed: (item: unknown) => boolean): value is readonly unknown[] {
  return Array.isArray(value) && value.every(allowed);
}

function resolveGesture(gesture: unknown, subject: string): ResolvedGesture {
  if (gesture === undefined) return { buttons: [0], modifiers: ['alt'], pointerTypes: 'any' };
  if (typeof gesture !== 'object' || gesture === null) throw invalidOption(subject, '"gesture" must be an object.');
  const { buttons = [0], modifiers = ['alt'], pointerTypes = 'any' } = gesture as GestureCondition;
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

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "chartSelect"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 */
export function resolveChartSelectOptions(options: ChartSelectOptions, subject: string): ResolvedChartSelectOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const { shape = 'box', dimOpacity } = options;
  if (shape !== 'box' && shape !== 'lasso') throw invalidOption(subject, '"shape" must be "box" or "lasso".');
  if (dimOpacity !== undefined && !(typeof dimOpacity === 'number' && dimOpacity >= 0 && dimOpacity <= 1)) {
    throw invalidOption(subject, '"dimOpacity" must be a number from 0 to 1.');
  }
  return { shape, gesture: resolveGesture(options.gesture, subject), dimOpacity };
}

function sameList<T>(a: readonly T[] | 'any', b: readonly T[] | 'any'): boolean {
  if (a === 'any' || b === 'any') return a === b;
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Whether two gestures start on the same pointer-downs. */
export function sameGesture(a: ResolvedGesture, b: ResolvedGesture): boolean {
  return sameList(a.buttons, b.buttons) && sameList(a.modifiers, b.modifiers) && sameList(a.pointerTypes, b.pointerTypes);
}
