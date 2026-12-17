// Test doubles for the browser APIs the chart core uses and happy-dom doesn't drive: animation
// frames on a controllable clock, a ResizeObserver tests trigger by hand, and host elements with
// a size. Shared by the core's tests only; excluded from the package build.
import { vi } from 'vitest';

/** A controllable animation-frame clock replacing `requestAnimationFrame`. */
export interface AnimationFrames {
  /** The number of callbacks waiting for the next animation frame. */
  readonly pending: number;
  /**
   * Runs every waiting callback as one animation frame. Callbacks requested while it runs wait
   * for the next flush, as in a browser.
   *
   * @param timestamp - The frame's timestamp. Defaults to 16 ms after the previous flush.
   * @returns How many callbacks ran.
   */
  flush(timestamp?: number): number;
}

/** Replaces `requestAnimationFrame` and `cancelAnimationFrame` with a manual clock. */
export function installAnimationFrames(): AnimationFrames {
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  let now = 0;

  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    }),
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => {
      callbacks.delete(id);
    }),
  );

  return {
    get pending() {
      return callbacks.size;
    },
    flush(timestamp?: number) {
      now = timestamp ?? now + 16;
      const batch = [...callbacks.values()];
      callbacks.clear();
      for (const callback of batch) callback(now);
      return batch.length;
    },
  };
}

// Every FakeResizeObserver created since the last installResizeObserver().
const resizeObservers: FakeResizeObserver[] = [];

/** A `ResizeObserver` that reports only when a test calls {@link FakeResizeObserver.notify}. */
export class FakeResizeObserver {
  readonly targets = new Set<Element>();
  disconnected = false;
  readonly #callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
    resizeObservers.push(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
    this.disconnected = true;
  }

  /** Delivers a notification, as the browser does after an observed size change. */
  notify(): void {
    if (this.targets.size > 0) this.#callback([], this as unknown as ResizeObserver);
  }
}


/**
 * Replaces `ResizeObserver` with {@link FakeResizeObserver}.
 *
 * @returns The observers created from now on, oldest first.
 */
export function installResizeObserver(): readonly FakeResizeObserver[] {
  resizeObservers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return resizeObservers;
}

/** A host element in the document with a size tests control. */
export interface TestHost {
  readonly element: HTMLDivElement;
  /** Sets what `clientWidth` and `clientHeight` report. */
  setSize(width: number, height: number): void;
}

/** Adds a host element of `width` × `height` CSS pixels to the document. */
export function createHost(width = 600, height = 400): TestHost {
  const element = document.createElement('div');
  let size = { width, height };
  Object.defineProperty(element, 'clientWidth', { configurable: true, get: () => size.width });
  Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => size.height });
  document.body.append(element);
  return {
    element,
    setSize(newWidth, newHeight) {
      size = { width: newWidth, height: newHeight };
    },
  };
}

/** The browser doubles every core test needs. */
export interface ChartTestEnvironment {
  readonly frames: AnimationFrames;
  readonly resizeObservers: readonly FakeResizeObserver[];
}

/** Installs {@link installAnimationFrames} and {@link installResizeObserver}. Undo with {@link resetChartTestEnvironment}. */
export function setUpChartTestEnvironment(): ChartTestEnvironment {
  return { frames: installAnimationFrames(), resizeObservers: installResizeObserver() };
}

/** Restores the stubbed globals and environment variables and empties the document. */
export function resetChartTestEnvironment(): void {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  document.body.replaceChildren();
}

/** An element's parent in the flat tree: its parent element, or its shadow root's host. */
function flatTreeParent(element: Element): Element | null {
  if (element.parentElement !== null) return element.parentElement;
  const root = element.parentNode;
  return root instanceof ShadowRoot ? root.host : null;
}

/**
 * Makes `getComputedStyle` report custom properties inherited from ancestors, across shadow
 * boundaries, as browsers do. happy-dom reports only those set on the element itself. Restored by
 * {@link resetChartTestEnvironment}.
 */
export function inheritCustomProperties(): void {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) => {
    const style = original(element, pseudo);
    return new Proxy(style, {
      get(target, key) {
        if (key === 'getPropertyValue') {
          return (name: string) => {
            if (!name.startsWith('--')) return target.getPropertyValue(name);
            for (let node: Element | null = element; node !== null; node = flatTreeParent(node)) {
              const value = original(node).getPropertyValue(name);
              if (value.trim() !== '') return value;
            }
            return '';
          };
        }
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  });
}
