import type { ScaleLinear } from 'd3-scale';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import { createColumnsStore } from '../data/columns-store.js';
import { ChartCore, type ChartCoreInit } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { PluginContext } from './plugin-api.js';
import { testChartType, testPlugin } from './plugin-host.test-helpers.js';
import type {
  CartesianScales,
  CartesianViewportState,
  Domain,
  PolarViewportState,
  ViewportChangeEvent,
  ViewportState,
} from './viewport-types.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** A chart without padding, so its plot area is the host: 800 × 400 unless given. */
function viewportChart(options: ChartCoreInit = {}, width = 800, height = 400) {
  const host = createHost(width, height);
  const chart = new ChartCore(host.element, { padding: 0, ...options });
  const changes: ViewportChangeEvent[] = [];
  const errors: ChartGLError[] = [];
  chart.on('viewportchange', (state) => changes.push(state));
  chart.on('error', (error) => errors.push(error));
  return { chart, host, changes, errors, frame: () => env.frames.flush() };
}

function cartesian(state: ViewportState): CartesianViewportState {
  if (state.coordinateSystem !== 'cartesian') throw new Error('expected a Cartesian viewport');
  return state;
}

function polar(state: ViewportState): PolarViewportState {
  if (state.coordinateSystem !== 'polar') throw new Error('expected a polar viewport');
  return state;
}

function xDomain(chart: ChartCore): Domain {
  return cartesian(chart.viewport.state).x.domain;
}

function yDomain(chart: ChartCore): Domain {
  return cartesian(chart.viewport.state).y.domain;
}

function cartesianScales(chart: ChartCore): CartesianScales {
  const { scales } = chart.viewport;
  if (scales.coordinateSystem !== 'cartesian') throw new Error('expected Cartesian scales');
  return scales;
}

/** A plugin whose context the test keeps. */
function contextPlugin(name = 'probe', install?: (ctx: PluginContext) => void) {
  const plugin = testPlugin(name, { install: (ctx) => void install?.(ctx) });
  return {
    plugin,
    get ctx(): PluginContext {
      return plugin.contexts[0];
    },
  };
}

/** A polar-only chart type, for polar viewports. */
function polarChartType(name = 'pie', install?: (ctx: PluginContext) => void) {
  return { ...testChartType(name, { install }), supportedCoordinates: ['polar'] as const };
}

describe('Viewport — auto mode and the first frame', () => {
  it('fits x exactly and y rounded outward to nice values', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [10, 50, 90], y: [-3.2, 7.9, 0] } });

    frame();

    expect(xDomain(chart)).toEqual([10, 90]);
    expect(yDomain(chart)).toEqual([-4, 8]);
    expect(cartesian(chart.viewport.state).x.mode).toBe('auto');
    expect(cartesian(chart.viewport.state).y.mode).toBe('auto');
  });

  it('moves the upper x bound to the new largest x when points are appended', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [10, 90], y: [0, 1] } });
    frame();

    chart.series('a').append({ x: [120, 175.5], y: [0, 1] });
    frame();

    expect(xDomain(chart)).toEqual([10, 175.5]);
  });

  it('fits x across every series, hidden ones included (FEAT-006 §20 Q2, behaviour (a))', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
    chart.addSeries({ id: 'b', data: { x: [-5, 30], y: [-2, 3] }, visible: false });

    frame();

    expect(xDomain(chart)).toEqual([-5, 30]);
    expect(yDomain(chart)).toEqual([-2, 3]);
  });

  it('keeps the initial domains, reports nothing and emits nothing with no series or empty ones', () => {
    const { chart, changes, errors, frame } = viewportChart();
    frame();
    chart.addSeries({ id: 'empty', data: { x: [], y: [] } });
    frame();

    expect(xDomain(chart)).toEqual([0, 1]);
    expect(yDomain(chart)).toEqual([0, 1]);
    expect(changes).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('gives a single point a valid domain', () => {
    const { chart, errors, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [42], y: [7] } });

    frame();

    const [xLower, xUpper] = xDomain(chart);
    const [yLower, yUpper] = yDomain(chart);
    expect(xLower).toBeLessThan(42);
    expect(xUpper).toBeGreaterThan(42);
    expect(yLower).toBeLessThan(7);
    expect(yUpper).toBeGreaterThan(7);
    expect(errors).toEqual([]);
  });

  it('refits after a series is removed', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
    chart.addSeries({ id: 'b', data: { x: [0, 100], y: [0, 1] } });
    frame();

    chart.removeSeries('b');
    frame();

    expect(xDomain(chart)).toEqual([0, 10]);
  });
});

describe('Viewport — the mode matrix', () => {
  // Initial data x 0..10, y 0..10, in an ordered store (so trims move x). Each operation's expected
  // domains, per mode.
  const operations = {
    append: { run: (chart: ChartCore) => chart.series('s').append({ x: [15, 20], y: [30, 50] }), x: [0, 20], max: 20, y: [0, 50] },
    prepend: { run: (chart: ChartCore) => chart.series('s').prepend({ x: [-10, -5], y: [-50, -30] }), x: [-10, 10], max: 10, y: [-50, 10] },
    trim: { run: (chart: ChartCore) => chart.series('s').trimHead(1), x: [5, 10], max: 10, y: [0, 10] },
    replace: { run: (chart: ChartCore) => chart.series('s').replace({ x: [100, 200], y: [1, 2] }), x: [100, 200], max: 200, y: [1, 2] },
  } as const;
  const xModes = {
    auto: { options: {}, expect: (op: (typeof operations)[keyof typeof operations]) => op.x },
    fixed: { options: { mode: 'fixed', domain: [2, 8] }, expect: () => [2, 8] },
    follow: { options: { mode: 'follow', domain: [0, 4] }, expect: (op: (typeof operations)[keyof typeof operations]) => [op.max - 4, op.max] },
  } as const;
  const yModes = {
    auto: { options: {}, expect: (op: (typeof operations)[keyof typeof operations]) => op.y },
    fixed: { options: { mode: 'fixed', domain: [-1, 1] }, expect: () => [-1, 1] },
  } as const;

  const cases = (Object.keys(xModes) as (keyof typeof xModes)[]).flatMap((xMode) =>
    (Object.keys(yModes) as (keyof typeof yModes)[]).flatMap((yMode) =>
      (Object.keys(operations) as (keyof typeof operations)[]).map((operation) => ({ xMode, yMode, operation })),
    ),
  );

  it.each(cases)('x $xMode, y $yMode: $operation', ({ xMode, yMode, operation }) => {
    const { chart, frame } = viewportChart({
      viewport: { x: xModes[xMode].options, y: yModes[yMode].options },
    });
    chart.addSeries({ id: 's', data: createColumnsStore({ x: [0, 5, 10], y: [0, 5, 10] }, { ordered: true }) });
    frame();

    operations[operation].run(chart);
    frame();

    expect(xDomain(chart)).toEqual(xModes[xMode].expect(operations[operation]));
    expect(yDomain(chart)).toEqual(yModes[yMode].expect(operations[operation]));
    expect(cartesian(chart.viewport.state).x.mode).toBe(xMode);
    expect(cartesian(chart.viewport.state).y.mode).toBe(yMode);
  });
});

describe('Viewport — follow mode', () => {
  it('keeps its extent and puts the upper bound on the largest x', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { mode: 'follow', domain: [0, 100] } } });
    chart.addSeries({ id: 'a', data: { x: [0, 50], y: [0, 1] } });
    frame();

    chart.series('a').append({ x: [500, 1000], y: [0, 1] });
    frame();

    expect(xDomain(chart)).toEqual([900, 1000]);
  });

  it('throws in development without a domain to take its extent from (FEAT-006 §20 Q1)', () => {
    expect(() => viewportChart({ viewport: { x: { mode: 'follow' } } })).toThrow(
      expect.objectContaining({ code: 'INVALID_DATA', message: expect.stringContaining('"viewport.x"') }),
    );
  });

  it('takes its extent from the data when it first arrives, in production builds', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { chart, frame } = viewportChart({ viewport: { x: { mode: 'follow' } } });
    chart.addSeries({ id: 'a', data: { x: [0, 30], y: [0, 1] } });
    frame();
    expect(xDomain(chart)).toEqual([0, 30]);

    chart.series('a').append({ x: [100], y: [0] });
    frame();

    expect(xDomain(chart)).toEqual([70, 100]);
  });
});

describe('Viewport — requests and mode transitions', () => {
  function chartWithData(options: ChartCoreInit = {}) {
    const setup = viewportChart(options);
    setup.chart.addSeries({ id: 'a', data: { x: [10, 90], y: [0, 10] } });
    setup.frame();
    return setup;
  }

  it('commits a user-interaction request in fixed mode, which later appends do not move', () => {
    const { chart, frame } = chartWithData();

    chart.viewport.request({ x: [20, 40], userInteraction: true });
    frame();
    expect(xDomain(chart)).toEqual([20, 40]);
    expect(cartesian(chart.viewport.state).x.mode).toBe('fixed');

    chart.series('a').append({ x: [200], y: [5] });
    frame();
    expect(xDomain(chart)).toEqual([20, 40]);
  });

  it('switches only the axes a request changes', () => {
    const { chart, frame } = chartWithData();

    chart.viewport.request({ x: [20, 40], userInteraction: true });
    frame();

    expect(cartesian(chart.viewport.state).y.mode).toBe('auto');
  });

  it('leaves follow mode on a user-interaction request, and stays where it put the view', () => {
    const { chart, frame } = chartWithData({ viewport: { x: { mode: 'follow', domain: [0, 50] } } });
    expect(xDomain(chart)).toEqual([40, 90]);

    chart.viewport.request({ x: [15, 35], userInteraction: true });
    frame();
    chart.series('a').append({ x: [300], y: [1] });
    frame();

    expect(cartesian(chart.viewport.state).x.mode).toBe('fixed');
    expect(xDomain(chart)).toEqual([15, 35]);
  });

  it('keeps following with the requested extent after a request that is not user interaction', () => {
    const { chart, frame } = chartWithData({ viewport: { x: { mode: 'follow', domain: [0, 50] } } });

    chart.viewport.request({ x: [60, 80] });
    frame();

    expect(cartesian(chart.viewport.state).x.mode).toBe('follow');
    expect(xDomain(chart)).toEqual([70, 90]);
  });

  it('puts an auto axis in fixed mode for a request that is not user interaction', () => {
    const { chart, frame } = chartWithData();

    chart.viewport.request({ x: [20, 40] });
    frame();

    expect(cartesian(chart.viewport.state).x.mode).toBe('fixed');
    expect(xDomain(chart)).toEqual([20, 40]);
  });

  it('honours modes a request sets explicitly', () => {
    const { chart, frame } = chartWithData();

    chart.viewport.request({ x: [50, 70], modes: { x: 'follow' } });
    frame();
    expect(cartesian(chart.viewport.state).x.mode).toBe('follow');
    expect(xDomain(chart)).toEqual([70, 90]);

    chart.viewport.request({ x: [20, 40], userInteraction: true, modes: { x: 'follow' } });
    frame();
    expect(cartesian(chart.viewport.state).x.mode).toBe('follow');

    chart.viewport.setMode({ x: 'auto', y: 'fixed' });
    frame();
    expect(cartesian(chart.viewport.state).x.mode).toBe('auto');
    expect(cartesian(chart.viewport.state).y.mode).toBe('fixed');
    expect(xDomain(chart)).toEqual([10, 90]);
  });

  it('follows from the current domain when follow is set on its own', () => {
    const { chart, frame } = chartWithData();
    chart.viewport.request({ x: [20, 40], userInteraction: true });
    frame();

    chart.viewport.setMode({ x: 'follow' });
    frame();

    expect(xDomain(chart)).toEqual([70, 90]);
  });

  it('applies the requests of a frame in order, and emits one viewportchange with the final state', () => {
    const { chart, changes, frame } = chartWithData();
    changes.length = 0;

    for (const lower of [11, 12, 13, 14, 15]) chart.viewport.request({ x: [lower, lower + 10], userInteraction: true });
    expect(xDomain(chart)).toEqual([10, 90]);
    frame();

    expect(changes).toHaveLength(1);
    expect(cartesian(changes[0]).x.domain).toEqual([15, 25]);
    expect(changes[0]).toBe(chart.viewport.state);
  });

  it('emits nothing in a frame where no request changed anything', () => {
    const { chart, changes, frame } = chartWithData();
    changes.length = 0;

    chart.viewport.request({ x: [10, 90], userInteraction: true });
    chart.update();
    frame();
    frame();

    expect(changes).toEqual([]);
    expect(cartesian(chart.viewport.state).x.mode).toBe('auto');
  });

  it('treats a move of no more than a millionth of the extent as no change', () => {
    const { chart, changes, frame } = chartWithData({ viewport: { x: { domain: [0, 100], bounds: [-Infinity, Infinity] } } });
    changes.length = 0;

    chart.viewport.request({ x: [0.00005, 100.00005], userInteraction: true });
    frame();
    expect(changes).toEqual([]);
    expect(xDomain(chart)).toEqual([0, 100]);

    chart.viewport.request({ x: [0.001, 100.001], userInteraction: true });
    frame();
    expect(changes).toHaveLength(1);
  });

  it('rejects a request that would reverse a domain, with nothing changed and no event', () => {
    const { chart, changes, errors, frame } = chartWithData();
    changes.length = 0;

    chart.viewport.request({ x: [40, 20], userInteraction: true });
    chart.viewport.request({ x: [30, 50], y: [5, 5], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([10, 90]);
    expect(cartesian(chart.viewport.state).x.mode).toBe('auto');
    expect(changes).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('rejects a request with non-finite numbers, reported as INVALID_DATA in development', () => {
    const { chart, changes, errors, frame } = chartWithData();
    changes.length = 0;

    chart.viewport.request({ x: [Number.NaN, 20] });
    chart.viewport.request({ y: [0, Infinity] });
    chart.viewport.request({ angle: [0, 1] });
    frame();

    expect(xDomain(chart)).toEqual([10, 90]);
    expect(changes).toEqual([]);
    expect(errors.map((error) => error.code)).toEqual(['INVALID_DATA', 'INVALID_DATA', 'INVALID_DATA']);
    expect(errors[2].message).toContain('no angle axis');
  });

  it('rejects invalid requests silently in production builds', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { chart, errors, frame } = chartWithData();

    chart.viewport.request({ x: [Number.NaN, 20] });
    chart.viewport.request({ modes: { y: 'follow' as 'fixed' } });
    frame();

    expect(errors).toEqual([]);
    expect(xDomain(chart)).toEqual([10, 90]);
  });

  it('copies a requested domain, so the caller can reuse its array', () => {
    const { chart, frame } = chartWithData();
    const domain: [number, number] = [20, 40];

    chart.viewport.request({ x: domain, userInteraction: true });
    domain[1] = 80;
    frame();

    expect(xDomain(chart)).toEqual([20, 40]);
  });
});

describe('Viewport — reset', () => {
  it('returns to follow mode and tracks the latest data, when the initial x mode was follow', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { mode: 'follow', domain: [0, 10] } } });
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 1] } });
    frame();
    chart.viewport.request({ x: [20, 30], userInteraction: true });
    frame();
    chart.series('a').append({ x: [200], y: [0] });
    frame();
    expect(xDomain(chart)).toEqual([20, 30]);

    chart.viewport.reset();
    frame();
    expect(cartesian(chart.viewport.state).x.mode).toBe('follow');
    expect(xDomain(chart)).toEqual([190, 200]);

    chart.series('a').append({ x: [250], y: [0] });
    frame();
    expect(xDomain(chart)).toEqual([240, 250]);
  });

  it('returns both axes to auto, fitting the data, with no initial viewport', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 10] } });
    frame();
    chart.viewport.request({ x: [20, 30], y: [2, 3], userInteraction: true });
    frame();

    chart.viewport.reset();
    frame();

    expect(cartesian(chart.viewport.state).x.mode).toBe('auto');
    expect(cartesian(chart.viewport.state).y.mode).toBe('auto');
    expect(xDomain(chart)).toEqual([0, 100]);
    expect(yDomain(chart)).toEqual([0, 10]);
  });

  it('restores an initial fixed domain exactly, whatever data-tracking bounds would allow', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { domain: [0, 10] } } });
    chart.addSeries({ id: 'a', data: { x: [400, 700], y: [0, 1] } });
    frame();
    chart.viewport.request({ x: [500, 600], userInteraction: true });
    frame();

    chart.viewport.reset();
    frame();

    expect(xDomain(chart)).toEqual([0, 10]);
    expect(cartesian(chart.viewport.state).x.mode).toBe('fixed');
  });

  it('is applied in order with the frame’s requests', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 10] } });
    frame();

    chart.viewport.reset();
    chart.viewport.request({ x: [20, 30], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([20, 30]);
  });
});

describe('Viewport — constraints', () => {
  it('shifts a request inside fixed bounds, keeping its extent', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { bounds: [0, 100] } } });
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 1] } });
    frame();

    chart.viewport.request({ x: [90, 130], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([60, 100]);
  });

  it('widens a request below the minimum extent around its centre', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { minExtent: 10 } } });
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 1] } });
    frame();

    chart.viewport.request({ x: [50, 52], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([46, 56]);
  });

  it('narrows a request above the maximum extent around its centre', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { maxExtent: 50, bounds: [0, 1000] } } });
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 1] } });
    frame();

    chart.viewport.request({ x: [0, 200], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([75, 125]);
  });

  it('keeps a pan inside data-tracking bounds, the default, with the requested extent', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 500], y: [0, 1] } });
    frame();
    expect(chart.viewport.constraints.x.bounds).toBe('data');

    chart.viewport.request({ x: [450, 600], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([350, 500]);
  });

  it('lets data-tracking bounds grow as data streams in', () => {
    const { chart, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0, 100], y: [0, 1] } });
    frame();
    chart.viewport.request({ x: [20, 40], userInteraction: true });
    frame();

    chart.viewport.request({ x: [150, 250], userInteraction: true });
    frame();
    expect(xDomain(chart)).toEqual([0, 100]);

    chart.series('a').append({ x: [300], y: [0] });
    chart.viewport.request({ x: [150, 250], userInteraction: true });
    frame();
    expect(xDomain(chart)).toEqual([150, 250]);
  });

  it('applies constraints that change to the current view on the next frame', () => {
    const { chart, changes, frame } = viewportChart({ viewport: { x: { domain: [0, 4], bounds: [-Infinity, Infinity] } } });
    frame();
    changes.length = 0;

    chart.viewport.setConstraints({ x: { minExtent: 10 } });
    expect(xDomain(chart)).toEqual([0, 4]);
    frame();

    expect(xDomain(chart)).toEqual([-3, 7]);
    expect(changes).toHaveLength(1);
  });

  it('rejects invalid constraints with INVALID_DATA, changing nothing', () => {
    const { chart } = viewportChart();

    expect(() => chart.viewport.setConstraints({ x: { minExtent: -1 } })).toThrow(
      expect.objectContaining({ code: 'INVALID_DATA', message: expect.stringContaining('"x.minExtent"') }),
    );
    expect(() => chart.viewport.setConstraints({ y: { bounds: [5, 1] } })).toThrow(ChartGLError);
    expect(() => chart.viewport.setConstraints({ x: { minExtent: 10, maxExtent: 5 } })).toThrow(ChartGLError);
    expect(() => chart.viewport.setConstraints({ aspectLock: 'yes' as unknown as boolean })).toThrow(ChartGLError);
    expect(chart.viewport.constraints).toEqual({
      x: { bounds: 'data', minExtent: 0, maxExtent: Infinity },
      y: { bounds: 'data', minExtent: 0, maxExtent: Infinity },
      aspectLock: false,
    });
  });

  it('gives the host’s constraints precedence over plugins’, and the latest plugin setting among plugins', () => {
    const first = contextPlugin('first');
    const second = contextPlugin('second');
    const { chart } = viewportChart({ plugins: [first.plugin, second.plugin] });

    first.ctx.viewport.setConstraints({ aspectLock: true, x: { minExtent: 1 } });
    second.ctx.viewport.setConstraints({ x: { minExtent: 2 } });
    expect(chart.viewport.constraints.aspectLock).toBe(true);
    expect(chart.viewport.constraints.x.minExtent).toBe(2);

    first.ctx.viewport.setConstraints({ x: { minExtent: 3 } });
    expect(chart.viewport.constraints.x.minExtent).toBe(3);

    chart.viewport.setConstraints({ aspectLock: false, x: { minExtent: 5 } });
    expect(chart.viewport.constraints.aspectLock).toBe(false);
    expect(second.ctx.viewport.constraints.x.minExtent).toBe(5);

    chart.viewport.setConstraints({ aspectLock: undefined });
    expect(chart.viewport.constraints.aspectLock).toBe(true);
  });

  it('releases a plugin’s constraints when it is disposed', () => {
    const pca = contextPlugin('pca', (ctx) => ctx.viewport.setConstraints({ aspectLock: true }));
    const { chart } = viewportChart({ plugins: [pca.plugin] });
    expect(chart.viewport.constraints.aspectLock).toBe(true);

    chart.reconcilePlugins([]);

    expect(chart.viewport.constraints.aspectLock).toBe(false);
  });

  it('takes constraints from the viewport option, replaced when the option changes', () => {
    const { chart } = viewportChart({ viewport: { x: { bounds: [0, 10], maxExtent: 5 }, aspectLock: true } });
    expect(chart.viewport.constraints.x).toEqual({ bounds: [0, 10], minExtent: 0, maxExtent: 5 });
    expect(chart.viewport.constraints.aspectLock).toBe(true);

    chart.setOptions({ viewport: { y: { minExtent: 1 } } });

    expect(chart.viewport.constraints.x).toEqual({ bounds: 'data', minExtent: 0, maxExtent: Infinity });
    expect(chart.viewport.constraints.y.minExtent).toBe(1);
    expect(chart.viewport.constraints.aspectLock).toBe(false);
  });
});

describe('Viewport — aspect lock', () => {
  const unitsPerPixel = (domain: Domain, pixels: number) => (domain[1] - domain[0]) / pixels;

  it('commits equal data units per pixel on x and y for a request', () => {
    const { chart, frame } = viewportChart({
      viewport: { aspectLock: true, x: { bounds: [-Infinity, Infinity] }, y: { bounds: [-Infinity, Infinity] } },
    });
    frame();

    chart.viewport.request({ x: [0, 10], y: [0, 10], userInteraction: true });
    frame();

    expect(xDomain(chart)).toEqual([-5, 15]);
    expect(yDomain(chart)).toEqual([0, 10]);
    expect(unitsPerPixel(xDomain(chart), 800)).toBeCloseTo(unitsPerPixel(yDomain(chart), 400), 12);
  });

  it('keeps the ratio through a resize, landscape to portrait, with one viewportchange', () => {
    const { chart, host, changes, frame } = viewportChart({
      viewport: { aspectLock: true, x: { domain: [0, 20] }, y: { domain: [0, 10] } },
    });
    frame();
    changes.length = 0;

    host.setSize(400, 800);
    chart.resize();
    frame();

    expect(changes).toHaveLength(1);
    expect(unitsPerPixel(xDomain(chart), 400)).toBeCloseTo(unitsPerPixel(yDomain(chart), 800), 12);
    // The zoom level is kept: 0.025 units per pixel, around the same centres.
    expect(xDomain(chart)).toEqual([5, 15]);
    expect(yDomain(chart)).toEqual([-5, 15]);
  });

  it('fits auto axes to the data, then widens one to lock the ratio', () => {
    const { chart, frame } = viewportChart({ viewport: { aspectLock: true } }, 400, 400);
    chart.addSeries({ id: 'scores', data: { x: [-1, 1], y: [-4, 4] } });

    frame();

    expect(yDomain(chart)).toEqual([-4, 4]);
    expect(xDomain(chart)).toEqual([-4, 4]);
  });

  it('holds for a lock set by a plugin, such as the PCA chart', () => {
    const pca = contextPlugin('pca', (ctx) => ctx.viewport.setConstraints({ aspectLock: true }));
    const { chart, frame } = viewportChart({ plugins: [pca.plugin], viewport: { x: { domain: [0, 1] }, y: { domain: [0, 1] } } });

    frame();

    expect(unitsPerPixel(xDomain(chart), 800)).toBeCloseTo(unitsPerPixel(yDomain(chart), 400), 12);
  });
});

describe('Viewport — scales', () => {
  it('exposes d3 scales whose domains are the committed domains and ranges follow the plot area', () => {
    const host = createHost(600, 400);
    const chart = new ChartCore(host.element);
    chart.addSeries({ id: 'a', data: { x: [10, 90], y: [0, 10] } });
    env.frames.flush();
    const { x, y } = cartesianScales(chart);

    // Default padding: top 10, right 10, bottom 20, left 45.
    expect(x.domain().map(Number)).toEqual([10, 90]);
    expect(x.range()).toEqual([45, 590]);
    expect(y.domain()).toEqual([0, 10]);
    expect(y.range()).toEqual([380, 10]);
    expect(x(50)).toBeCloseTo(45 + 545 / 2);
  });

  it('updates the ranges on the frame after a resize', () => {
    const { chart, host, frame } = viewportChart();
    frame();
    const { x } = cartesianScales(chart);

    host.setSize(500, 300);
    chart.resize();
    expect(x.range()).toEqual([0, 800]);
    frame();

    expect(x.range()).toEqual([0, 500]);
    expect(cartesianScales(chart).y.range()).toEqual([300, 0]);
  });

  it('uses a d3 time scale for a time x axis, with domains in epoch milliseconds', () => {
    const start = Date.UTC(2026, 0, 1);
    const { chart, frame } = viewportChart({ viewport: { x: { type: 'time' } } });
    chart.addSeries({ id: 'a', data: { x: [start, start + 3_600_000], y: [0, 1] } });

    frame();

    const { x } = cartesianScales(chart);
    expect(cartesian(chart.viewport.state).x.type).toBe('time');
    expect(xDomain(chart)).toEqual([start, start + 3_600_000]);
    expect(x.domain()[0]).toBeInstanceOf(Date);
    expect(x(start + 1_800_000)).toBeCloseTo(400);
  });

  it('switches the x scale when its type changes, keeping the domain, and announces it', () => {
    const { chart, changes, frame } = viewportChart({ viewport: { x: { domain: [5, 10] } } });
    frame();
    const before = cartesianScales(chart).x;

    chart.setOptions({ viewport: { x: { type: 'time', domain: [5, 10] } } });
    frame();

    expect(cartesianScales(chart).x).not.toBe(before);
    expect(cartesianScales(chart).x.domain()[0]).toBeInstanceOf(Date);
    expect(xDomain(chart)).toEqual([5, 10]);
    expect(changes).toHaveLength(1);
  });

  it('keeps the current view when the viewport option changes, using its domains on reset only', () => {
    const { chart, frame } = viewportChart({ viewport: { x: { domain: [0, 10] } } });
    frame();

    chart.setOptions({ viewport: { x: { domain: [50, 60] } } });
    frame();
    expect(xDomain(chart)).toEqual([0, 10]);

    chart.viewport.reset();
    frame();
    expect(xDomain(chart)).toEqual([50, 60]);
  });

  it('ignores a viewport option that is the same object', () => {
    const viewport = { x: { domain: [0, 10] as const } };
    const { chart, frame } = viewportChart({ viewport });
    chart.viewport.setConstraints({ x: { minExtent: 3 } });

    chart.setOptions({ viewport });
    frame();

    expect(chart.viewport.constraints.x.minExtent).toBe(3);
  });

  it('rejects an invalid viewport option with INVALID_DATA, changing no option', () => {
    const { chart } = viewportChart({ background: 'red' });

    expect(() => chart.setOptions({ background: 'blue', viewport: { y: { type: 'time' as 'linear' } } })).toThrow(
      expect.objectContaining({ code: 'INVALID_DATA', message: expect.stringContaining('"viewport.y"') }),
    );
    expect(chart.background).toBe('red');
    expect(() => new ChartCore(createHost().element, { viewport: { x: { domain: [3, 3] } } })).toThrow(ChartGLError);
  });

  describe('development guard against direct domain changes', () => {
    it('throws when a plugin sets a scale’s domain, naming the plugin', () => {
      const probe = contextPlugin('zoom');
      viewportChart({ plugins: [probe.plugin] });
      const { scales } = probe.ctx.viewport;
      if (scales.coordinateSystem !== 'cartesian') throw new Error('expected Cartesian scales');

      expect(() => scales.x.domain([0, 5])).toThrow(
        expect.objectContaining({ code: 'SCALE_DOMAIN_MUTATED', message: expect.stringContaining('plugin "zoom"') }),
      );
      expect(() => scales.y.nice()).toThrow(expect.objectContaining({ code: 'SCALE_DOMAIN_MUTATED' }));
      expect(scales.x.domain().map(Number)).toEqual([0, 1]);
    });

    it('reports a change made in a frame listener through the error event', () => {
      const probe = contextPlugin('zoom', (ctx) =>
        ctx.on('frame', () => {
          const { scales } = ctx.viewport;
          if (scales.coordinateSystem === 'cartesian') scales.x.domain([0, 5]);
        }),
      );
      const { errors, frame } = viewportChart({ plugins: [probe.plugin] });

      frame();

      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ code: 'SCALE_DOMAIN_MUTATED', message: expect.stringContaining('plugin "zoom"') });
    });

    it('says the source is unknown for a scale read through the chart', () => {
      const { chart } = viewportChart();

      expect(() => cartesianScales(chart).x.domain([0, 5])).toThrow(
        expect.objectContaining({ code: 'SCALE_DOMAIN_MUTATED', message: expect.stringContaining('Source unknown') }),
      );
    });

    it('still behaves as the d3 scale for reading, copying and passing on', () => {
      const probe = contextPlugin();
      const { frame } = viewportChart({ plugins: [probe.plugin], viewport: { x: { domain: [0, 100] } } });
      frame();
      const { scales } = probe.ctx.viewport;
      if (scales.coordinateSystem !== 'cartesian') throw new Error('expected Cartesian scales');

      expect(scales.x(50)).toBe(400);
      expect(scales.x.invert(400)).toBe(50);
      expect(scales.x.ticks(5)).toEqual([0, 20, 40, 60, 80, 100]);
      const copy = (scales.x as ScaleLinear<number, number>).copy().domain([0, 10]);
      expect(copy(5)).toBe(400);
      expect(scales.x.domain().map(Number)).toEqual([0, 100]);
    });

    it('hands out the scales unguarded in production builds', () => {
      vi.stubEnv('NODE_ENV', 'production');
      const { chart } = viewportChart();

      expect(() => cartesianScales(chart).x.domain([0, 5])).not.toThrow();
    });
  });
});

describe('Viewport — index axes', () => {
  it('gives an index axis a linear scale in index space and the chart type’s labels', () => {
    const bars = testChartType('bars', {
      install(ctx) {
        ctx.viewport.setScaleType('x', 'index');
        ctx.viewport.setIndexLabels('x', ['apples', 'pears', 'plums']);
        ctx.viewport.contributeExtent(() => ({ x: [-0.5, 2.5] }));
      },
    });
    const { chart, frame } = viewportChart({ plugins: [bars] });
    frame();
    const probe = contextPlugin();
    chart.reconcilePlugins([bars, probe.plugin]);
    const { scales } = probe.ctx.viewport;
    if (scales.coordinateSystem !== 'cartesian') throw new Error('expected Cartesian scales');

    expect(cartesian(chart.viewport.state).x.type).toBe('index');
    expect(xDomain(chart)).toEqual([-0.5, 2.5]);
    expect(scales.x(1)).toBe(400);
    expect(probe.ctx.viewport.indexLabel('x', 1)).toBe('pears');
    expect(chart.viewport.indexLabel('x', 2)).toBe('plums');
    expect(chart.viewport.indexLabel('x', 3)).toBeUndefined();
    expect(chart.viewport.indexLabel('x', 1.5)).toBeUndefined();
    expect(chart.viewport.indexLabel('y', 1)).toBeUndefined();
  });

  it('does not round an index y axis to nice values', () => {
    const heatmap = testChartType('heatmap', {
      install(ctx) {
        ctx.viewport.setScaleType('y', 'index');
        ctx.viewport.contributeExtent(() => ({ y: [-0.5, 6.5] }));
      },
    });
    const { chart, frame } = viewportChart({ plugins: [heatmap] });

    frame();

    expect(yDomain(chart)).toEqual([-0.5, 6.5]);
  });

  it('looks labels up through a function, and reports one that throws', () => {
    const tokens = testChartType('tokens', {
      install(ctx) {
        ctx.viewport.setScaleType('x', 'index');
        ctx.viewport.setIndexLabels('x', (index) => {
          if (index < 0) throw new Error('no such token');
          return `t${index}`;
        });
      },
    });
    const { chart, errors, frame } = viewportChart({ plugins: [tokens] });
    frame();

    expect(chart.viewport.indexLabel('x', 7)).toBe('t7');
    expect(chart.viewport.indexLabel('x', -1)).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'PLUGIN_FAILED', message: expect.stringContaining('plugin "tokens"') });
  });

  it('gives the host’s scale type precedence, and drops a plugin’s settings when it is removed', () => {
    const bars = testChartType('bars', { install: (ctx) => ctx.viewport.setScaleType('x', 'index') });
    const { chart, frame } = viewportChart({ plugins: [bars], viewport: { x: { type: 'time' } } });
    frame();
    expect(cartesian(chart.viewport.state).x.type).toBe('time');

    chart.setOptions({ viewport: undefined });
    frame();
    expect(cartesian(chart.viewport.state).x.type).toBe('index');

    chart.reconcilePlugins([]);
    frame();
    expect(cartesian(chart.viewport.state).x.type).toBe('linear');
  });

  it('rejects invalid scale types and labels with INVALID_DATA', () => {
    const probe = contextPlugin();
    viewportChart({ plugins: [probe.plugin] });

    expect(() => probe.ctx.viewport.setScaleType('y', 'time' as 'index')).toThrow(expect.objectContaining({ code: 'INVALID_DATA' }));
    expect(() => probe.ctx.viewport.setScaleType('z' as 'x', 'index')).toThrow(ChartGLError);
    expect(() => probe.ctx.viewport.setIndexLabels('x', 'abc' as unknown as string[])).toThrow(ChartGLError);
  });
});

describe('Viewport — axis titles', () => {
  it('gives the host and every plugin the titles a chart type supplied, and requests a frame', () => {
    const pca = testChartType('pca', {
      install(ctx) {
        ctx.viewport.setAxisTitle('x', 'PC1 (42.3%)');
        ctx.viewport.setAxisTitle('y', 'PC2 (18.1%)');
      },
    });
    const probe = contextPlugin();
    const { chart, frame } = viewportChart({ plugins: [pca, probe.plugin] });
    frame();

    expect(chart.viewport.axisTitle('x')).toBe('PC1 (42.3%)');
    expect(probe.ctx.viewport.axisTitle('y')).toBe('PC2 (18.1%)');

    probe.ctx.viewport.setAxisTitle('y', 'Later');
    expect(env.frames.pending).toBeGreaterThan(0);
    expect(chart.viewport.axisTitle('y')).toBe('Later');
  });

  it('has no title until one is set, and drops one set to undefined', () => {
    const probe = contextPlugin();
    const { chart } = viewportChart({ plugins: [probe.plugin] });
    expect(chart.viewport.axisTitle('x')).toBeUndefined();

    probe.ctx.viewport.setAxisTitle('x', 'PC3 (9.4%)');
    probe.ctx.viewport.setAxisTitle('x', undefined);

    expect(chart.viewport.axisTitle('x')).toBeUndefined();
    expect(chart.viewport.axisTitle('angle' as 'x')).toBeUndefined();
  });

  it('falls back to an earlier plugin’s title, and drops a plugin’s titles when it is removed', () => {
    const first = testPlugin('first', { install: (ctx) => ctx.viewport.setAxisTitle('x', 'First') });
    const second = testPlugin('second', { install: (ctx) => ctx.viewport.setAxisTitle('x', 'Second') });
    const { chart, frame } = viewportChart({ plugins: [first, second] });
    frame();
    expect(chart.viewport.axisTitle('x')).toBe('Second');

    chart.reconcilePlugins([first]);
    expect(chart.viewport.axisTitle('x')).toBe('First');

    chart.reconcilePlugins([]);
    expect(chart.viewport.axisTitle('x')).toBeUndefined();
  });

  it('rejects other axes and non-string titles with INVALID_DATA', () => {
    const probe = contextPlugin();
    const { chart } = viewportChart({ plugins: [probe.plugin] });

    expect(() => probe.ctx.viewport.setAxisTitle('radius' as 'x', 'R')).toThrow(expect.objectContaining({ code: 'INVALID_DATA' }));
    expect(() => probe.ctx.viewport.setAxisTitle('x', 42 as unknown as string)).toThrow(ChartGLError);
    expect(chart.viewport.axisTitle('x')).toBeUndefined();
  });
});

describe('Viewport — extent contributions', () => {
  it('replaces the raw extent of the series the contributing chart type draws, on the axes it contributes', () => {
    const stacked = testChartType('stacked', {
      series: ['a'],
      install: (ctx) => ctx.viewport.contributeExtent(() => ({ y: [0, 100] })),
    });
    const { chart, frame } = viewportChart({ plugins: [stacked] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [1000, 2000] } });

    frame();

    expect(yDomain(chart)).toEqual([0, 100]);
    expect(xDomain(chart)).toEqual([0, 10]);
  });

  it('still includes the raw extent of series other chart types draw', () => {
    const stacked = testChartType('stacked', {
      series: ['a'],
      install: (ctx) => ctx.viewport.contributeExtent(() => ({ y: [0, 100] })),
    });
    const line = testChartType('line', { series: ['b'] });
    const { chart, frame } = viewportChart({ plugins: [stacked, line] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [1000, 2000] } });
    chart.addSeries({ id: 'b', data: { x: [-5, 5], y: [-40, 40] } });

    frame();

    expect(yDomain(chart)).toEqual([-40, 100]);
    expect(xDomain(chart)).toEqual([-5, 10]);
  });

  it('adds the contribution of a plugin that is not a chart type', () => {
    const markers = contextPlugin('markers', (ctx) => ctx.viewport.contributeExtent(() => ({ x: [-100, -50] })));
    const { chart, frame } = viewportChart({ plugins: [markers.plugin] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });

    frame();

    expect(xDomain(chart)).toEqual([-100, 10]);
  });

  it('stops counting a contribution when its plugin is removed or its signal aborts', () => {
    const controller = new AbortController();
    const markers = contextPlugin('markers', (ctx) =>
      ctx.viewport.contributeExtent(() => ({ x: [-100, -50] }), { signal: controller.signal }),
    );
    const { chart, frame } = viewportChart({ plugins: [markers.plugin] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
    frame();

    controller.abort();
    frame();

    expect(xDomain(chart)).toEqual([0, 10]);
  });

  it('reports a throwing provider once per run of failures, and an invalid extent in development', () => {
    let fail = true;
    const broken = contextPlugin('broken', (ctx) => {
      ctx.viewport.contributeExtent(() => {
        if (fail) throw new Error('boom');
        return { x: [Number.NaN, 1] };
      });
    });
    const { chart, errors, frame } = viewportChart({ plugins: [broken.plugin] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
    frame();
    chart.update();
    frame();
    expect(errors.map((error) => error.code)).toEqual(['PLUGIN_FAILED']);

    fail = false;
    chart.update();
    frame();

    expect(errors.map((error) => error.code)).toEqual(['PLUGIN_FAILED', 'INVALID_DATA']);
    expect(xDomain(chart)).toEqual([0, 10]);
  });

  it('calls providers during the viewport step, before plugins draw', () => {
    const order: string[] = [];
    const chartType = testChartType('c', {
      install(ctx) {
        ctx.viewport.contributeExtent(() => {
          order.push('extent');
          return { x: [0, 1] };
        });
        ctx.on('frame', () => order.push('frame'));
      },
    });
    const { frame } = viewportChart({ plugins: [chartType] });

    frame();

    expect(order).toEqual(['extent', 'frame']);
  });
});

describe('Viewport — the data extent plugins read', () => {
  it('gives the raw extent plus contributions, frozen, and nothing on an axis without data', () => {
    const markers = contextPlugin('markers', (ctx) => ctx.viewport.contributeExtent(() => ({ x: [-100, -50] })));
    const { chart, frame } = viewportChart({ plugins: [markers.plugin] });

    frame();
    expect(markers.ctx.viewport.dataExtent()).toEqual({ x: [-100, -50] });

    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [-2, 3] } });
    frame();
    const extent = markers.ctx.viewport.dataExtent();

    expect(extent).toEqual({ x: [-100, 10], y: [-2, 3] });
    expect(Object.isFrozen(extent)).toBe(true);
    expect(Object.isFrozen(extent.x)).toBe(true);
  });

  it('follows appended data from the next frame, and asks each provider at most once per frame', () => {
    const provider = vi.fn(() => ({ y: [0, 1] as const }));
    const probe = contextPlugin('probe', (ctx) => ctx.viewport.contributeExtent(provider));
    const { chart, frame } = viewportChart({ plugins: [probe.plugin] });
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
    frame();
    provider.mockClear();

    chart.series('a').append({ x: [20], y: [0.5] });
    expect(probe.ctx.viewport.dataExtent().x).toEqual([0, 10]);
    frame();

    expect(probe.ctx.viewport.dataExtent().x).toEqual([0, 20]);
    expect(probe.ctx.viewport.dataExtent().x).toEqual([0, 20]);
    // Once, by the frame's auto fit: reads before and after it reuse that frame's extent.
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe('Viewport — events', () => {
  it('signals plugins with the committed state before their frame listeners run, then emits viewportchange', () => {
    const order: string[] = [];
    const states: ViewportState[] = [];
    const probe = contextPlugin('probe', (ctx) => {
      ctx.on('viewport', (state) => {
        order.push('signal');
        states.push(state);
      });
      ctx.on('frame', () => {
        order.push('frame');
        states.push(ctx.viewport.state);
      });
    });
    const { chart, frame } = viewportChart({ plugins: [probe.plugin] });
    chart.on('viewportchange', () => order.push('event'));
    chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });

    frame();

    expect(order).toEqual(['signal', 'event', 'frame']);
    expect(states[0]).toBe(states[1]);
    expect(states[0]).toBe(chart.viewport.state);
  });

  it('emits at most one viewportchange per frame while data streams in', () => {
    const { chart, changes, frame } = viewportChart();
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    frame();
    changes.length = 0;

    for (let step = 1; step <= 3; step++) {
      for (let point = 0; point < 10; point++) chart.series('a').append({ x: [step * 10 + point], y: [point] });
      chart.viewport.request({ y: [0, 100] });
      frame();
    }

    expect(changes).toHaveLength(3);
  });

  it('returns a frozen state, replaced only when it changes', () => {
    const { chart, frame } = viewportChart();
    const before = chart.viewport.state;
    frame();

    expect(chart.viewport.state).toBe(before);
    expect(Object.isFrozen(before)).toBe(true);
    expect(Object.isFrozen(cartesian(before).x.domain)).toBe(true);
  });
});

describe('Viewport — polar charts', () => {
  it('maps the angle to a full turn and the radius to the largest circle in the plot area', () => {
    const pie = polarChartType('pie', (ctx) => ctx.viewport.contributeExtent(() => ({ angle: [0, 40], radius: [0, 1] })));
    const { chart, frame } = viewportChart({ plugins: [pie] }, 800, 400);

    frame();

    const state = polar(chart.viewport.state);
    expect(state.angle.domain).toEqual([0, 40]);
    expect(state.radius.domain).toEqual([0, 1]);
    const { scales } = chart.viewport;
    if (scales.coordinateSystem !== 'polar') throw new Error('expected polar scales');
    expect(scales.angle.range()).toEqual([0, 2 * Math.PI]);
    expect(scales.radius.range()).toEqual([0, 200]);
    expect(scales.angle(10)).toBeCloseTo(Math.PI / 2);
  });

  it('keeps its domains without a contribution, and takes explicit requests without constraints', () => {
    const pie = polarChartType();
    const { chart, errors, frame } = viewportChart({ plugins: [pie], viewport: { radius: { domain: [0, 5] } } });
    frame();
    expect(polar(chart.viewport.state).radius).toMatchObject({ domain: [0, 5], mode: 'fixed' });

    chart.viewport.request({ angle: [0, 360] });
    chart.viewport.request({ x: [0, 1] });
    frame();

    expect(polar(chart.viewport.state).angle).toMatchObject({ domain: [0, 360], mode: 'fixed' });
    expect(errors.map((error) => error.code)).toEqual(['INVALID_DATA']);
  });
});

describe('Viewport — lifecycle', () => {
  it('throws CHART_DISPOSED for viewport changes after dispose in development builds, and ignores them in production', () => {
    const { chart } = viewportChart();
    chart.dispose();

    expect(() => chart.viewport.request({ x: [0, 1] })).toThrow(expect.objectContaining({ code: 'CHART_DISPOSED' }));
    expect(() => chart.viewport.reset()).toThrow(expect.objectContaining({ code: 'CHART_DISPOSED' }));

    vi.stubEnv('NODE_ENV', 'production');
    expect(() => chart.viewport.setMode({ x: 'auto' })).not.toThrow();
    expect(() => chart.viewport.setConstraints({ aspectLock: true })).not.toThrow();
  });

  it('ignores a disposed plugin’s requests and settings', () => {
    const probe = contextPlugin();
    const { chart, frame } = viewportChart({ plugins: [probe.plugin] });
    frame();
    const { ctx } = probe;
    chart.reconcilePlugins([]);

    ctx.viewport.request({ x: [0, 0.5] });
    ctx.viewport.setConstraints({ aspectLock: true });
    frame();

    expect(xDomain(chart)).toEqual([0, 1]);
    expect(chart.viewport.constraints.aspectLock).toBe(false);
  });

  it('schedules a frame for each change, coalesced', () => {
    const { chart, frame } = viewportChart();
    frame();
    expect(env.frames.pending).toBe(0);

    chart.viewport.request({ x: [0, 0.5] });
    chart.viewport.setConstraints({ x: { minExtent: 0.1 } });

    expect(env.frames.pending).toBe(1);
    expect(frame()).toBe(1);
  });
});
