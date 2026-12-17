/** Options for subscribing a listener. */
export interface ListenOptions {
  /**
   * Removes the listener when this signal aborts, as `addEventListener` does. A plugin passes the
   * signal of its lifetime, so it can't leak a listener by forgetting to remove it.
   *
   * @defaultValue `undefined`: the listener stays until it's removed explicitly, or until whatever
   *   it's registered with is disposed.
   */
  readonly signal?: AbortSignal;
}

/** Handles an error thrown by a listener. */
export type ListenerErrorHandler = (error: unknown) => void;

/**
 * Rethrows `error` outside the current call stack, as the browser does with an exception thrown
 * by a DOM event listener: it surfaces as an uncaught error, and the code that dispatched the
 * event carries on.
 */
export function rethrowAsync(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}

type AnyListener = (payload: never) => void;

/**
 * A typed event emitter: the refactor of time-chart's `EventDispatcher` (Architecture §7).
 *
 * It follows `EventTarget`'s rules, so it behaves the way DOM listeners do:
 * - listeners run in the order they were added;
 * - adding the same listener twice for one event type keeps one registration;
 * - a listener removed while an event is being dispatched isn't called for it, and one added
 *   during the dispatch is called from the next event on;
 * - a listener that throws doesn't stop the others. Its error goes to the error handler given to
 *   the constructor, which by default rethrows it asynchronously.
 *
 * @typeParam TEvents - Maps each event type to its payload type.
 */
export class EventEmitter<TEvents extends object> {
  readonly #listeners = new Map<keyof TEvents, Set<AnyListener>>();
  readonly #onListenerError: ListenerErrorHandler;

  /**
   * @param onListenerError - Receives what a listener throws. Defaults to {@link rethrowAsync}.
   */
  constructor(onListenerError: ListenerErrorHandler = rethrowAsync) {
    this.#onListenerError = onListenerError;
  }

  /**
   * Adds a listener for one event type. Nothing happens if `options.signal` has already aborted.
   */
  on<K extends keyof TEvents>(type: K, listener: (payload: TEvents[K]) => void, options?: ListenOptions): void {
    const signal = options?.signal;
    if (signal?.aborted) return;

    let listeners = this.#listeners.get(type);
    if (listeners === undefined) {
      listeners = new Set();
      this.#listeners.set(type, listeners);
    }
    listeners.add(listener as AnyListener);
    signal?.addEventListener('abort', () => this.off(type, listener), { once: true });
  }

  /** Removes a listener. Removing one that isn't registered does nothing. */
  off<K extends keyof TEvents>(type: K, listener: (payload: TEvents[K]) => void): void {
    this.#listeners.get(type)?.delete(listener as AnyListener);
  }

  /** Calls every listener of `type` with `payload`, in the order they were added. */
  emit<K extends keyof TEvents>(type: K, payload: TEvents[K]): void {
    const listeners = this.#listeners.get(type);
    if (listeners === undefined || listeners.size === 0) return;

    for (const listener of [...listeners]) {
      // Removed by an earlier listener during this dispatch.
      if (!listeners.has(listener)) continue;
      try {
        (listener as (payload: TEvents[K]) => void)(payload);
      } catch (error) {
        this.#onListenerError(error);
      }
    }
  }

  /** Removes every listener of every event type. */
  clear(): void {
    for (const listeners of this.#listeners.values()) listeners.clear();
    this.#listeners.clear();
  }
}
