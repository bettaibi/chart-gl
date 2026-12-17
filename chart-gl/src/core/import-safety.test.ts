// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';

// Browser globals the core uses once a chart exists. Reading any of them while the core's modules
// load would break importing the package on a server (Architecture §4, React compatibility).
const BROWSER_GLOBALS = [
  'window',
  'document',
  'devicePixelRatio',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'HTMLElement',
  'getComputedStyle',
];

const touched: string[] = [];

afterEach(() => {
  for (const name of BROWSER_GLOBALS) delete (globalThis as Record<string, unknown>)[name];
  touched.length = 0;
});

describe('core module import', () => {
  it('succeeds in a server environment without touching browser globals', async () => {
    for (const name of BROWSER_GLOBALS) {
      expect(name in globalThis).toBe(false);
      // A trap that records any read, including `typeof name` checks.
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get() {
          touched.push(name);
          return undefined;
        },
      });
    }

    // chart-core.ts imports every other core module.
    const core = await import('./chart-core.js');

    expect(core.ChartCore).toBeTypeOf('function');
    expect(touched).toEqual([]);
  });
});
