// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

// The console is reached through `globalThis`: the console lint rule, which keeps the library
// itself from writing to the console, flags any direct use.

// Browser globals the chart uses once it exists. Importing ChartGL, or rendering it on a server,
// must not need them (Architecture §4, React compatibility).
const BROWSER_GLOBALS = [
  'window',
  'document',
  'navigator',
  'devicePixelRatio',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'HTMLElement',
  'ShadowRoot',
  'getComputedStyle',
];

const touched: string[] = [];

afterEach(() => {
  for (const name of BROWSER_GLOBALS) {
    if (Object.getOwnPropertyDescriptor(globalThis, name)?.get !== undefined) {
      delete (globalThis as Record<string, unknown>)[name];
    }
  }
  touched.length = 0;
  vi.restoreAllMocks();
});

/** Records every read of a browser global the server doesn't have, `typeof` checks included. */
function trapBrowserGlobals(): void {
  for (const name of BROWSER_GLOBALS) {
    // Node 21 and later define navigator: leave it alone, since a server has it too.
    if (name in globalThis) continue;
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        touched.push(name);
        return undefined;
      },
    });
  }
}

describe('on a server', () => {
  it('imports ChartGL, and the whole package, without touching browser globals', async () => {
    // React itself checks for browser globals as it loads: only chart-gl's modules are under test.
    await import('react');
    await import('react-dom');
    trapBrowserGlobals();

    const { ChartGL } = await import('./chart-gl.js');
    const entry = await import('../index.js');

    expect(ChartGL).toHaveProperty('displayName', 'ChartGL');
    expect(entry.ChartGL).toBe(ChartGL);
    expect(touched).toEqual([]);
  });

  it('renders only the host element, with its accessible name, and creates no chart', async () => {
    const { createElement } = await import('react');
    const { renderToString } = await import('react-dom/server');
    const { ChartGL } = await import('./chart-gl.js');
    const consoleCalls = (['error', 'warn'] as const).map((method) => vi.spyOn(globalThis.console, method));
    const onReady = vi.fn();

    const html = renderToString(
      createElement(ChartGL, {
        accessibleName: 'Training loss',
        accessibleDescription: 'Loss falls over 10,000 steps.',
        series: [{ id: 'loss', data: { x: [0, 1], y: [2, 1] } }],
        fallback: createElement('p', null, 'No WebGL2'),
        onReady,
      }),
    );

    // The description and the fallback need the chart's shadow root, which only the browser has.
    expect(html).toBe('<div style="width:100%;height:100%" role="figure" aria-label="Training loss"></div>');
    expect(onReady).not.toHaveBeenCalled();
    // React 18 warns about useLayoutEffect during server rendering: ChartGL doesn't use it there.
    for (const spy of consoleCalls) expect(spy).not.toHaveBeenCalled();
  });
});
