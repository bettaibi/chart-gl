import { ChartGLError } from '../data/chart-gl-error.js';
import type { TouchHandling } from './plugin-contracts.js';

/** Each handled gesture, and the `touch-action` keyword that leaves it to the browser. */
const GESTURES = [
  ['panX', 'pan-x'],
  ['panY', 'pan-y'],
  ['pinchZoom', 'pinch-zoom'],
] as const satisfies readonly (readonly [keyof TouchHandling, string])[];

/**
 * The CSS `touch-action` for a set of plugins' handling: the browser keeps every gesture no
 * plugin handles.
 *
 * @returns `undefined` when no plugin handles any gesture, so the property is left unset and the
 *   browser's default, `auto`, applies; `'none'` when every gesture is handled; otherwise the
 *   keywords of the gestures the browser keeps, such as `'pan-y pinch-zoom'`.
 */
export function touchActionFor(handlings: Iterable<TouchHandling>): string | undefined {
  const handled = new Set<keyof TouchHandling>();
  for (const handling of handlings) {
    for (const [gesture] of GESTURES) {
      if (handling[gesture] === true) handled.add(gesture);
    }
  }
  if (handled.size === 0) return undefined;
  const kept = GESTURES.filter(([gesture]) => !handled.has(gesture)).map(([, keyword]) => keyword);
  return kept.length === 0 ? 'none' : kept.join(' ');
}

/**
 * Checks a plugin's touch handling and copies it.
 *
 * @throws {@link ChartGLError} `INVALID_PLUGIN` if it isn't an object of booleans.
 */
export function readTouchHandling(pluginName: string, handling: TouchHandling): TouchHandling {
  const problem = (text: string) =>
    new ChartGLError('INVALID_PLUGIN', `plugin ${JSON.stringify(pluginName)}: setTouchHandling(): ${text}`);
  if (typeof handling !== 'object' || handling === null) throw problem('the handling must be an object, or undefined.');
  const copy: Partial<Record<keyof TouchHandling, boolean>> = {};
  for (const [gesture] of GESTURES) {
    const value: unknown = handling[gesture];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') throw problem(`"${gesture}" must be a boolean.`);
    copy[gesture] = value;
  }
  return copy;
}

/**
 * Keeps the event surface's `touch-action` in step with every plugin's touch handling, so plugins
 * that each handle some gestures don't overwrite one another: the surface's value is always the
 * combination of all of them (FEAT-012, legacy `syncTouchAction`).
 */
export class TouchActionArbiter<TOwner> {
  readonly #surface: HTMLElement;
  readonly #handlings = new Map<TOwner, TouchHandling>();
  /** The value last written, so an unchanged combination doesn't touch the style. */
  #applied: string | undefined;

  constructor(surface: HTMLElement) {
    this.#surface = surface;
  }

  /** Sets one owner's handling, replacing what it set before. `undefined` drops it. */
  set(owner: TOwner, handling: TouchHandling | undefined): void {
    if (handling === undefined) this.#handlings.delete(owner);
    else this.#handlings.set(owner, handling);
    this.#apply();
  }

  /** Drops one owner's handling, as when its plugin is disposed. */
  release(owner: TOwner): void {
    if (this.#handlings.delete(owner)) this.#apply();
  }

  #apply(): void {
    const next = touchActionFor(this.#handlings.values());
    if (next === this.#applied) return;
    this.#applied = next;
    if (next === undefined) this.#surface.style.removeProperty('touch-action');
    else this.#surface.style.setProperty('touch-action', next);
  }
}
