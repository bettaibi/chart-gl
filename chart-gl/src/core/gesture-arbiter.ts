import { ChartGLError } from '../data/chart-gl-error.js';
import type { GestureCondition, GestureHandlers, ModifierKey, PointerKind } from './plugin-contracts.js';

const MODIFIER_KEYS: readonly ModifierKey[] = ['shift', 'alt', 'ctrl', 'meta'];
const POINTER_KINDS: ReadonlySet<unknown> = new Set<PointerKind>(['mouse', 'pen', 'touch']);
const MODIFIER_SET: ReadonlySet<unknown> = new Set(MODIFIER_KEYS);

/** A {@link GestureCondition} with its defaults applied. */
interface ResolvedCondition {
  readonly buttons: readonly number[] | 'any';
  readonly modifiers: ReadonlySet<ModifierKey> | 'any';
  readonly pointerTypes: readonly string[] | 'any';
}

/** One plugin's registration for gestures matching a condition. */
export interface GestureRegistration<TOwner> {
  readonly owner: TOwner;
  readonly condition: ResolvedCondition;
  readonly handlers: GestureHandlers;
}

/** A gesture a plugin has claimed, keyed by its pointer id. */
interface Claim<TOwner> {
  readonly pointerId: number;
  readonly registration: GestureRegistration<TOwner>;
}

/** What the arbiter needs from the plugin host. */
export interface GestureArbiterHost<TOwner> {
  /** Every live registration, in the order a starting gesture is offered to them. */
  offerOrder(): Iterable<GestureRegistration<TOwner>>;
  /** A gesture handler threw. */
  onHandlerError(owner: TOwner, error: unknown): void;
}

function invalidCondition(pluginName: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_PLUGIN', `plugin ${JSON.stringify(pluginName)}: onGesture(): ${problem}`);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Checks a plugin's gesture condition and handlers and applies the condition's defaults.
 *
 * @throws {@link ChartGLError} `INVALID_PLUGIN` if either is malformed.
 */
export function resolveGestureCondition(
  pluginName: string,
  condition: GestureCondition,
  handlers: GestureHandlers,
): ResolvedCondition {
  if (typeof condition !== 'object' || condition === null) {
    throw invalidCondition(pluginName, 'the condition must be an object.');
  }
  if (typeof handlers !== 'object' || handlers === null || typeof handlers.start !== 'function') {
    throw invalidCondition(pluginName, 'the handlers must be an object with a start() method.');
  }
  for (const method of ['move', 'end', 'cancel'] as const) {
    if (handlers[method] !== undefined && typeof handlers[method] !== 'function') {
      throw invalidCondition(pluginName, `handlers.${method} must be a function.`);
    }
  }
  const { buttons = [0], modifiers = [], pointerTypes = 'any' } = condition;
  if (buttons !== 'any' && !(Array.isArray(buttons) && buttons.every((button) => Number.isInteger(button)))) {
    throw invalidCondition(pluginName, '"buttons" must be an array of PointerEvent.button values, or "any".');
  }
  if (modifiers !== 'any' && !(isStringArray(modifiers) && modifiers.every((key) => MODIFIER_SET.has(key)))) {
    throw invalidCondition(pluginName, '"modifiers" must be an array of "shift", "alt", "ctrl" and "meta", or "any".');
  }
  if (pointerTypes !== 'any' && !(isStringArray(pointerTypes) && pointerTypes.every((kind) => POINTER_KINDS.has(kind)))) {
    throw invalidCondition(pluginName, '"pointerTypes" must be an array of "mouse", "pen" and "touch", or "any".');
  }
  return {
    buttons: buttons === 'any' ? 'any' : [...buttons],
    modifiers: modifiers === 'any' ? 'any' : new Set(modifiers),
    pointerTypes: pointerTypes === 'any' ? 'any' : [...pointerTypes],
  };
}

/** Whether a pointer-down satisfies a resolved condition. */
function matches(condition: ResolvedCondition, event: PointerEvent): boolean {
  if (condition.buttons !== 'any' && !condition.buttons.includes(event.button)) return false;
  if (condition.pointerTypes !== 'any' && !condition.pointerTypes.includes(event.pointerType)) return false;
  if (condition.modifiers !== 'any') {
    const held: Record<ModifierKey, boolean> = {
      shift: event.shiftKey,
      alt: event.altKey,
      ctrl: event.ctrlKey,
      meta: event.metaKey,
    };
    for (const key of MODIFIER_KEYS) {
      if (held[key] !== condition.modifiers.has(key)) return false;
    }
  }
  return true;
}

/**
 * Keeps plugins' drags apart on the shared event surface (FEAT-005 FR-27–30). A gesture is one
 * pointer's sequence from pointer-down to pointer-up or pointer-cancel. Each pointer-down is
 * offered to the registrations in the host's offer order; the first whose condition matches
 * claims the gesture, and the rest of its events go to that registration only.
 *
 * The claimed pointer is captured to the event surface, so a drag that leaves the plot area keeps
 * its events and its pointer-up is never lost.
 */
export class GestureArbiter<TOwner> {
  readonly #surface: HTMLElement;
  readonly #host: GestureArbiterHost<TOwner>;
  readonly #claims = new Map<number, Claim<TOwner>>();

  /** Listens to `surface` until `signal` aborts. */
  constructor(surface: HTMLElement, host: GestureArbiterHost<TOwner>, signal: AbortSignal) {
    this.#surface = surface;
    this.#host = host;
    const options = { signal };
    surface.addEventListener('pointerdown', (event) => this.#onDown(event), options);
    surface.addEventListener('pointermove', (event) => this.#deliver(event, 'move', false), options);
    surface.addEventListener('pointerup', (event) => this.#deliver(event, 'end', true), options);
    surface.addEventListener('pointercancel', (event) => this.#deliver(event, 'cancel', true), options);
    // Capture lost without a pointer-up, such as when the browser takes the pointer over.
    surface.addEventListener('lostpointercapture', (event) => this.#deliver(event, 'cancel', true), options);
  }

  /** Whether a plugin has claimed the gesture of this pointer. */
  isClaimed(pointerId: number): boolean {
    return this.#claims.has(pointerId);
  }

  /**
   * Releases every claim `owner` holds, or only those of `registration`, without calling any
   * handler: the rest of those gestures reach no plugin. The next pointer-down is offered afresh.
   */
  release(owner: TOwner, registration?: GestureRegistration<TOwner>): void {
    for (const claim of [...this.#claims.values()]) {
      if (claim.registration.owner !== owner) continue;
      if (registration !== undefined && claim.registration !== registration) continue;
      this.#end(claim.pointerId);
    }
  }

  #onDown(event: PointerEvent): void {
    // A second pointer-down for a pointer already in a gesture isn't a new gesture.
    if (this.#claims.has(event.pointerId)) return;
    for (const registration of this.#host.offerOrder()) {
      if (!matches(registration.condition, event)) continue;
      this.#claims.set(event.pointerId, { pointerId: event.pointerId, registration });
      this.#capture(event.pointerId);
      this.#call(registration, () => registration.handlers.start(event));
      return;
    }
  }

  #deliver(event: PointerEvent, handler: 'move' | 'end' | 'cancel', ends: boolean): void {
    const claim = this.#claims.get(event.pointerId);
    if (claim === undefined) return;
    // Ended before the handler runs, so a throwing handler can't leave the claim behind.
    if (ends) this.#end(event.pointerId);
    const { registration } = claim;
    this.#call(registration, () => registration.handlers[handler]?.(event));
  }

  #call(registration: GestureRegistration<TOwner>, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.#host.onHandlerError(registration.owner, error);
    }
  }

  #end(pointerId: number): void {
    this.#claims.delete(pointerId);
    try {
      if (this.#surface.hasPointerCapture(pointerId)) this.#surface.releasePointerCapture(pointerId);
    } catch {
      // The pointer is already gone: nothing is captured.
    }
  }

  #capture(pointerId: number): void {
    try {
      this.#surface.setPointerCapture(pointerId);
    } catch {
      // Not an active pointer, as with synthetic events: the gesture still works without capture.
    }
  }
}
