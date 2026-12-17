// Rendering helpers and browser doubles shared by ChartGL's tests. They run against the React
// version the test project resolves: 19 in the `dom` project, 18 in the `react-18` project.
// Excluded from the package build.
import { act, createElement, Profiler, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

import {
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from '../core/fake-browser.test-helpers.js';
import { installFakeWebGL, type FakeWebGL, type FakeWebGLSetup } from '../core/fake-webgl.test-helpers.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The browser doubles a ChartGL test runs with. */
export interface ReactTestEnvironment extends ChartTestEnvironment {
  readonly webgl: FakeWebGL;
  /** Runs one animation frame, inside `act` since a frame may update the component's state. */
  flush(): void;
  /** The number of charts created so far: each one observes its host with one `ResizeObserver`. */
  readonly chartsCreated: number;
  /** The number of charts created and not yet disposed. */
  readonly liveCharts: number;
}

const roots = new Set<Root>();

/**
 * Installs fake animation frames, a fake `ResizeObserver` and a fake WebGL2, and gives every
 * element a 600 × 400 size. Undo with {@link resetReactTestEnvironment}.
 */
export function setUpReactTestEnvironment(webgl: FakeWebGLSetup = {}): ReactTestEnvironment {
  const chart = setUpChartTestEnvironment();
  const fakeWebGL = installFakeWebGL(webgl);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  return {
    ...chart,
    webgl: fakeWebGL,
    flush: () => {
      act(() => {
        chart.frames.flush();
      });
    },
    get chartsCreated() {
      return chart.resizeObservers.length;
    },
    get liveCharts() {
      return chart.resizeObservers.filter((observer) => !observer.disconnected).length;
    },
  };
}

/** Unmounts what the tests rendered, then restores the browser doubles. */
export function resetReactTestEnvironment(): void {
  for (const root of roots) {
    act(() => {
      root.unmount();
    });
  }
  roots.clear();
  resetChartTestEnvironment();
}

/** A rendered React tree. */
export interface Rendered {
  readonly container: HTMLDivElement;
  /** The element ChartGL rendered: the container's first child. */
  readonly host: HTMLElement;
  /** How many times the tree committed, ChartGL included. */
  readonly commits: number;
  /** Renders `element` in place of the current tree, as a parent re-render does. */
  rerender(element: ReactElement): void;
  unmount(): void;
}

/** Renders `element` into a container in the document, in `StrictMode` when `strict` is set. */
export function render(element: ReactElement, { strict = false }: { strict?: boolean } = {}): Rendered {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.add(root);
  let commits = 0;
  const wrap = (child: ReactElement): ReactElement => {
    const profiled = createElement(Profiler, { id: 'chart', onRender: () => void (commits += 1) }, child);
    return strict ? createElement(StrictMode, null, profiled) : profiled;
  };
  act(() => {
    root.render(wrap(element));
  });
  return {
    container,
    get host() {
      const host = container.firstElementChild;
      if (!(host instanceof HTMLElement)) throw new Error('ChartGL rendered no host element');
      return host;
    },
    get commits() {
      return commits;
    },
    rerender(next) {
      act(() => {
        root.render(wrap(next));
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      roots.delete(root);
    },
  };
}

/**
 * Makes the library take its production branches for the rest of the test, as a consumer's
 * production build does. Undone by {@link resetReactTestEnvironment}.
 */
export function inProduction(): void {
  vi.stubEnv('NODE_ENV', 'production');
}
