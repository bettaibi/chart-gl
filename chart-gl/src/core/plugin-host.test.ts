import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { ChartGLPlugin, ChartTypePluginInstance, PluginContext } from './plugin-api.js';
import { testChartType, testPlugin, type LifecycleLog } from './plugin-host.test-helpers.js';

const errorWith = (code: string) => expect.objectContaining({ name: 'ChartGLError', code });

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** The `data-plugin` names of an overlay's children, in DOM order. */
function pluginOrder(overlay: Element): (string | null)[] {
  return [...overlay.children].map((node) => node.getAttribute('data-plugin'));
}

function production(): void {
  vi.stubEnv('NODE_ENV', 'production');
}

/** A chart with an `error` listener collecting what it reports. */
function chartWith(plugins: readonly ChartGLPlugin[]) {
  const errors: ChartGLError[] = [];
  const chart = new ChartCore(createHost().element);
  chart.on('error', (error) => errors.push(error));
  chart.reconcilePlugins(plugins);
  return { chart, errors };
}

describe('plugin factories', () => {
  it('create no DOM node, listener or frame request until a chart installs the definition', () => {
    const addEventListener = vi.spyOn(EventTarget.prototype, 'addEventListener');
    const nodesBefore = document.getElementsByTagName('*').length;

    const definition = testPlugin('a');

    expect(definition.contexts).toEqual([]);
    expect(document.getElementsByTagName('*')).toHaveLength(nodesBefore);
    expect(addEventListener).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });
});

describe('plugin installation', () => {
  it('installs plugins in array order when the chart is created, with their SVG groups and HTML containers in that DOM order', () => {
    const log: LifecycleLog = [];

    const chart = new ChartCore(createHost().element, {
      plugins: [testPlugin('a', { log }), testPlugin('b', { log }), testPlugin('c', { log })],
    });

    expect(log).toEqual(['install a', 'install b', 'install c']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'b', 'c']);
    expect(pluginOrder(chart.layers.htmlOverlay)).toEqual(['a', 'b', 'c']);
  });

  it('gives each plugin its own SVG group and HTML container, covering the chart', () => {
    const a = testPlugin('a');
    const b = testPlugin('b');
    const chart = new ChartCore(createHost().element, { plugins: [a, b] });
    const [ctxA] = a.contexts;
    const [ctxB] = b.contexts;

    expect(ctxA.svgGroup).toBeInstanceOf(SVGGElement);
    expect(ctxA.svgGroup.parentNode).toBe(chart.layers.svgOverlay);
    expect(ctxA.htmlContainer.parentNode).toBe(chart.layers.htmlOverlay);
    expect(ctxA.htmlContainer.className).toBe('plugin-container');
    expect(ctxA.svgGroup).not.toBe(ctxB.svgGroup);
    expect(ctxA.htmlContainer).not.toBe(ctxB.htmlContainer);
    expect(chart.layers.shadowRoot.querySelector('style')?.textContent).toMatch(
      /\.plugin-container \{\s*position: absolute;\s*left: 0;\s*top: 0;\s*width: 100%;\s*height: 100%;/,
    );
  });

  it('runs frame listeners in plugin order, once per frame', () => {
    const calls: string[] = [];
    const plugin = (name: string) =>
      testPlugin(name, { install: (ctx) => ctx.on('frame', () => calls.push(name)) });
    new ChartCore(createHost().element, { plugins: [plugin('a'), plugin('b'), plugin('c')] });

    env.frames.flush();

    expect(calls).toEqual(['a', 'b', 'c']);
  });

  it('hands frame listeners the frame context the other steps see', () => {
    const contexts: unknown[] = [];
    const chart = new ChartCore(createHost().element, {
      plugins: [testPlugin('a', { install: (ctx) => ctx.on('frame', (frame) => contexts.push(frame)) })],
    });
    const seen: unknown[] = [];
    chart.addFrameHook('sync', (frame) => seen.push(frame));

    env.frames.flush(100);

    expect(contexts).toEqual(seen);
    expect(contexts[0]).toMatchObject({ timestamp: 100 });
  });

  it('installs one definition into two charts as independent instances', () => {
    const shared = testPlugin('shared', { install: () => ({ api: { id: Symbol('instance') } }) });
    const first = new ChartCore(createHost().element, { plugins: [shared] });
    const second = new ChartCore(createHost().element, { plugins: [shared] });
    const [ctxFirst, ctxSecond] = shared.contexts;
    const frames = vi.fn();
    ctxSecond.on('frame', frames);

    expect(shared.contexts).toHaveLength(2);
    expect(ctxFirst.svgGroup).not.toBe(ctxSecond.svgGroup);
    expect(first.plugin('shared')).not.toBe(second.plugin('shared'));

    first.dispose();
    second.update();
    env.frames.flush();

    expect(ctxFirst.signal.aborted).toBe(true);
    expect(ctxSecond.signal.aborted).toBe(false);
    expect(second.plugin('shared')).toBeDefined();
    expect(frames).toHaveBeenCalled();
    expect(shared.install).toBeTypeOf('function');
  });

  it('installs no plugin implicitly', () => {
    const chart = new ChartCore(createHost().element);

    expect(chart.layers.svgOverlay.children).toHaveLength(0);
    expect(chart.layers.htmlOverlay.children).toHaveLength(0);
  });
});

describe('plugin(name)', () => {
  it('returns the api of the installed plugin with that name', () => {
    const api = { zoomIn: () => {} };
    const chart = new ChartCore(createHost().element, { plugins: [testPlugin('zoom', { install: () => ({ api }) })] });

    expect(chart.plugin('zoom')).toBe(api);
  });

  it('returns undefined for a name no plugin has, and for a plugin without an api', () => {
    const chart: ChartCore = new ChartCore(createHost().element, { plugins: [testPlugin('plain')] });

    expect(chart.plugin('missing')).toBeUndefined();
    expect(chart.plugin('plain')).toBeUndefined();
  });

  it('returns undefined once the plugin is removed', () => {
    const chart: ChartCore = new ChartCore(createHost().element, {
      plugins: [testPlugin('zoom', { install: () => ({ api: {} }) })],
    });

    chart.reconcilePlugins([]);

    expect(chart.plugin('zoom')).toBeUndefined();
  });

  it('throws CHART_DISPOSED after dispose in development, and returns undefined in production', () => {
    const chart: ChartCore = new ChartCore(createHost().element, { plugins: [testPlugin('zoom', { install: () => ({ api: {} }) })] });
    chart.dispose();

    expect(() => chart.plugin('zoom')).toThrow(errorWith('CHART_DISPOSED'));
    production();
    expect(chart.plugin('zoom')).toBeUndefined();
  });
});

describe('plugin name conflicts', () => {
  it('throw PLUGIN_NAME_CONFLICT at chart creation in development, leaving nothing mounted', () => {
    const host = createHost().element;
    const log: LifecycleLog = [];

    expect(() => new ChartCore(host, { plugins: [testPlugin('zoom', { log }), testPlugin('zoom', { log })] })).toThrow(
      errorWith('PLUGIN_NAME_CONFLICT'),
    );
    expect(log).toEqual([]);
    expect(host.shadowRoot?.children).toHaveLength(0);
  });

  it('skip the later plugin in production, keep the first working and report PLUGIN_NAME_CONFLICT', () => {
    production();
    const log: LifecycleLog = [];
    const first = testPlugin('zoom', { log, install: () => ({ api: 'first' }) });

    const { chart, errors } = chartWith([first, testPlugin('zoom', { log, install: () => ({ api: 'second' }) })]);

    expect(log).toEqual(['install zoom']);
    expect(chart.plugin('zoom')).toBe('first');
    expect(errors).toEqual([errorWith('PLUGIN_NAME_CONFLICT')]);
    expect(errors[0].message).toBe(
      'plugin "zoom": another plugin in the array has this name. Give each plugin a distinct name through its name option.',
    );
  });

  it('throw in development before a reconcile changes anything', () => {
    const log: LifecycleLog = [];
    const chart = new ChartCore(createHost().element, { plugins: [testPlugin('a', { log })] });

    expect(() => chart.reconcilePlugins([testPlugin('b', { log }), testPlugin('b', { log })])).toThrow(
      errorWith('PLUGIN_NAME_CONFLICT'),
    );
    expect(log).toEqual(['install a']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a']);
  });
});

describe('chart-type contract check', () => {
  function withoutContract(method: 'hitTest' | 'legendItems', log: LifecycleLog): ChartGLPlugin {
    const definition = testChartType('broken', { log });
    return {
      ...definition,
      install(ctx, options) {
        const instance: Partial<ChartTypePluginInstance> = { ...definition.install(ctx, options) };
        delete instance[method];
        return instance as ChartTypePluginInstance;
      },
    };
  }

  it.each(['hitTest', 'legendItems'] as const)(
    'throws INVALID_PLUGIN in development for a chart-type plugin without %s, after releasing it',
    (method) => {
      const log: LifecycleLog = [];
      const chart = new ChartCore(createHost().element);

      expect(() => chart.reconcilePlugins([withoutContract(method, log)])).toThrow(errorWith('INVALID_PLUGIN'));
      expect(log).toEqual(['install broken', 'dispose broken']);
      expect(chart.layers.svgOverlay.children).toHaveLength(0);
      expect(chart.layers.htmlOverlay.children).toHaveLength(0);
    },
  );

  it('skips the plugin in production and reports INVALID_PLUGIN, installing the others', () => {
    production();
    const log: LifecycleLog = [];

    const { chart, errors } = chartWith([withoutContract('legendItems', log), testPlugin('ok', { log })]);

    expect(log).toEqual(['install broken', 'dispose broken', 'install ok']);
    expect(errors).toEqual([errorWith('INVALID_PLUGIN')]);
    expect(errors[0].message).toBe('plugin "broken": a chart-type plugin must implement both hitTest(pointer) and legendItems().');
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['ok']);
  });

  it('accepts interaction and decoration plugins without the contracts', () => {
    expect(() => chartWith([testPlugin('a'), testPlugin('b', { kind: 'decoration' })])).not.toThrow();
  });
});

describe('plugin definition checks', () => {
  const valid = testPlugin('valid');

  it.each([
    ['a non-object', null, 'plugin at index 0: a plugin definition must be an object, as plugin factories return.'],
    ['an empty name', { ...valid, name: '' }, 'plugin at index 0: "name" must be a non-empty string.'],
    ['a missing type', { ...valid, type: undefined }, 'plugin "valid": "type" must be a non-empty string.'],
    ['an unknown kind', { ...valid, kind: 'overlay' }, 'plugin "valid": "kind" must be "chart-type", "interaction" or "decoration".'],
    [
      'no supported coordinates',
      { ...valid, supportedCoordinates: [] },
      'plugin "valid": "supportedCoordinates" must list "cartesian", "polar" or both.',
    ],
    [
      'an unknown coordinate system',
      { ...valid, supportedCoordinates: ['spherical'] },
      'plugin "valid": "supportedCoordinates" must list "cartesian", "polar" or both.',
    ],
    ['no install', { ...valid, install: undefined }, 'plugin "valid": "install" must be a function.'],
    ['non-object options', { ...valid, options: 3 }, 'plugin "valid": "options" must be an object when present.'],
    [
      'a chart type without accepts',
      { ...testChartType('valid'), accepts: undefined },
      'plugin "valid": a chart-type plugin must implement accepts(series).',
    ],
    [
      'a chart type with a malformed series restriction',
      { ...testChartType('valid'), series: 'a' },
      'plugin "valid": "series" must be an array of series ids when present.',
    ],
  ])('rejects %s with INVALID_PLUGIN', (_case, definition, message) => {
    const chart = new ChartCore(createHost().element);

    expect(() => chart.reconcilePlugins([definition as ChartGLPlugin])).toThrow(
      new ChartGLError('INVALID_PLUGIN', message),
    );
  });

  it('rejects an install that returns no object', () => {
    const chart = new ChartCore(createHost().element);
    const definition = { ...valid, install: () => undefined } as unknown as ChartGLPlugin;

    expect(() => chart.reconcilePlugins([definition])).toThrow(
      new ChartGLError('INVALID_PLUGIN', 'plugin "valid": install() must return an object, with optional update, dispose and api.'),
    );
  });

  it('rejects a plugin array that is not an array, changing nothing in production', () => {
    const chart = new ChartCore(createHost().element, { plugins: [testPlugin('a')] });

    expect(() => chart.reconcilePlugins(null as unknown as ChartGLPlugin[])).toThrow(errorWith('INVALID_PLUGIN'));
    production();
    const errors: ChartGLError[] = [];
    chart.on('error', (error) => errors.push(error));
    chart.reconcilePlugins(null as unknown as ChartGLPlugin[]);

    expect(errors).toEqual([errorWith('INVALID_PLUGIN')]);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a']);
  });
});

describe('install failure', () => {
  /** A plugin that registers a frame listener, a DOM listener and a node, then throws. */
  function failingPlugin(calls: string[]): ChartGLPlugin {
    return testPlugin('failing', {
      install(ctx) {
        ctx.on('frame', () => calls.push('frame'));
        ctx.onChartEvent('datachange', () => calls.push('datachange'));
        ctx.eventSurface.addEventListener('pointermove', () => calls.push('pointermove'), { signal: ctx.signal });
        ctx.svgGroup.append(document.createElementNS('http://www.w3.org/2000/svg', 'circle'));
        throw new TypeError('broken install');
      },
    });
  }

  it('propagates the error in development, leaving nothing registered', () => {
    const calls: string[] = [];
    const chart = new ChartCore(createHost().element);

    expect(() => chart.reconcilePlugins([failingPlugin(calls)])).toThrow(new TypeError('broken install'));
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    chart.layers.eventSurface.dispatchEvent(new PointerEvent('pointermove'));
    env.frames.flush();

    expect(calls).toEqual([]);
    expect(chart.layers.svgOverlay.children).toHaveLength(0);
  });

  it('disposes a chart whose creation fails in development', () => {
    const host = createHost().element;

    expect(() => new ChartCore(host, { plugins: [failingPlugin([])] })).toThrow(new TypeError('broken install'));
    expect(host.shadowRoot?.children).toHaveLength(0);
    expect(env.frames.flush()).toBe(0);
  });

  it('skips the plugin in production, releases what it registered, reports PLUGIN_FAILED and installs the others', () => {
    production();
    const calls: string[] = [];
    const log: LifecycleLog = [];

    const { chart, errors } = chartWith([testPlugin('before', { log }), failingPlugin(calls), testPlugin('after', { log })]);
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    chart.layers.eventSurface.dispatchEvent(new PointerEvent('pointermove'));
    env.frames.flush();

    expect(calls).toEqual([]);
    expect(log).toEqual(['install before', 'install after']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['before', 'after']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'PLUGIN_FAILED', message: 'plugin "failing": install() threw.' });
    expect(errors[0].cause).toEqual(new TypeError('broken install'));
  });

  it('reports a ChartGLError thrown by install as it is', () => {
    production();
    const thrown = new ChartGLError('INVALID_DATA', 'plugin "bad": "lineWidth" must be positive.');

    const { errors } = chartWith([testPlugin('bad', { install: () => { throw thrown; } })]);

    expect(errors).toEqual([thrown]);
  });
});

describe('plugin disposal', () => {
  it('releases subscriptions made through the context and DOM listeners added with its signal', () => {
    const calls: string[] = [];
    const leaky = testPlugin('leaky', {
      install(ctx) {
        ctx.on('frame', () => calls.push('frame'));
        ctx.on('data', () => calls.push('data'));
        ctx.on('resize', () => calls.push('resize'));
        ctx.onChartEvent('datachange', () => calls.push('datachange'));
        ctx.eventSurface.addEventListener('pointermove', () => calls.push('pointermove'), { signal: ctx.signal });
      },
    });
    const host = createHost();
    const chart = new ChartCore(host.element, { plugins: [leaky] });
    const { eventSurface } = chart.layers;

    chart.reconcilePlugins([]);
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    host.setSize(300, 200);
    chart.resize();
    eventSurface.dispatchEvent(new PointerEvent('pointermove'));
    env.frames.flush();

    expect(calls).toEqual([]);
    expect(leaky.contexts[0].signal.aborted).toBe(true);
  });

  it('runs dispose(), then aborts the signal, then removes the surfaces', () => {
    const steps: string[] = [];
    const plugin = testPlugin('p', {
      install(ctx) {
        ctx.signal.addEventListener('abort', () => steps.push(`abort, svg attached: ${ctx.svgGroup.isConnected}`));
        return {
          dispose: () => steps.push(`dispose, signal aborted: ${ctx.signal.aborted}`),
        };
      },
    });
    const chart = new ChartCore(createHost().element, { plugins: [plugin] });
    const [ctx] = plugin.contexts;

    chart.reconcilePlugins([]);

    expect(steps).toEqual(['dispose, signal aborted: false', 'abort, svg attached: true']);
    expect(ctx.svgGroup.isConnected).toBe(false);
    expect(ctx.htmlContainer.isConnected).toBe(false);
  });

  it('still releases subscriptions and removes the surfaces when dispose() throws, and reports the error', () => {
    const calls: string[] = [];
    const plugin = testPlugin('throwing', {
      install(ctx) {
        ctx.on('frame', () => calls.push('frame'));
        ctx.htmlContainer.append(document.createElement('span'));
        return {
          dispose: () => {
            throw new Error('dispose failed');
          },
        };
      },
    });
    const { chart, errors } = chartWith([plugin]);
    const [ctx] = plugin.contexts;

    chart.reconcilePlugins([]);
    chart.update();
    env.frames.flush();

    expect(calls).toEqual([]);
    expect(ctx.signal.aborted).toBe(true);
    expect(ctx.svgGroup.isConnected).toBe(false);
    expect(ctx.htmlContainer.isConnected).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'PLUGIN_FAILED', message: 'plugin "throwing": dispose() threw.' });
  });

  it('disposes every plugin, in reverse array order, when the chart is disposed, after broadcasting dispose', () => {
    const log: LifecycleLog = [];
    const plugin = (name: string) =>
      testPlugin(name, { log, install: (ctx) => ctx.on('dispose', () => log.push(`chart disposing, seen by ${name}`)) });
    const chart = new ChartCore(createHost().element, { plugins: [plugin('a'), plugin('b')] });

    chart.dispose();

    expect(log).toEqual([
      'install a',
      'install b',
      'chart disposing, seen by a',
      'chart disposing, seen by b',
      'dispose b',
      'dispose a',
    ]);
  });
});

describe('plugin context', () => {
  function installed(setup: (ctx: PluginContext) => void = () => {}) {
    const plugin = testPlugin('p', { install: setup });
    const { chart, errors } = chartWith([plugin]);
    return { chart, errors, ctx: plugin.contexts[0] };
  }

  it('gives the plugin its name, the chart layout, the event surface and the Cartesian coordinate system', () => {
    const { chart, ctx } = installed();

    expect(ctx.name).toBe('p');
    expect(ctx.layout).toBe(chart.layout);
    expect(ctx.eventSurface).toBe(chart.layers.eventSurface);
    expect(ctx.coordinateSystem).toBe('cartesian');
  });

  it('reads the series list, each series style and store, and changes a series through series(id)', () => {
    const { chart, ctx } = installed();
    chart.addSeries({ id: 'loss', name: 'Loss', color: 'red', data: { x: [1, 2], y: [3, 4] } });

    expect(ctx.listSeries().map((series) => series.id)).toEqual(['loss']);
    expect(ctx.getSeries('loss')).toMatchObject({ name: 'Loss', color: 'red', visible: true });
    expect(ctx.getSeries('loss')?.store.kind).toBe('columns');
    expect(ctx.getSeries('missing')).toBeUndefined();

    ctx.series('loss').setStyle({ visible: false });

    expect(chart.getSeries('loss')?.visible).toBe(false);
  });

  it('forwards data and style changes, resizes and viewport changes to subscribers', () => {
    const signals: unknown[] = [];
    const host = createHost(600, 400);
    const plugin = testPlugin('p', {
      install(ctx) {
        ctx.on('data', (signal) => signals.push(signal));
        ctx.on('resize', (layout) => signals.push(layout.width));
        ctx.on('viewport', (change) => signals.push(change));
      },
    });
    const chart = new ChartCore(host.element, { plugins: [plugin] });

    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    chart.series('a').setStyle({ name: 'A' });
    host.setSize(300, 400);
    chart.resize();
    chart.notifyViewportChange(chart.viewport.state);

    expect(signals).toEqual([
      { type: 'data', seriesId: 'a', kind: 'added' },
      { type: 'style', seriesId: 'a', fields: ['name'] },
      300,
      chart.viewport.state,
    ]);
  });

  it('removes a subscription early when the signal passed with it aborts', () => {
    const calls = vi.fn();
    const early = new AbortController();
    const { chart } = installed((ctx) => {
      ctx.on('frame', calls, { signal: early.signal });
      ctx.onChartEvent('frame', calls, { signal: early.signal });
    });

    early.abort();
    env.frames.flush();
    chart.update();
    env.frames.flush();

    expect(calls).not.toHaveBeenCalled();
  });

  it('requests a frame through requestUpdate, and stops doing so once the plugin is disposed', () => {
    const { chart, ctx } = installed();
    env.frames.flush();

    ctx.requestUpdate();
    expect(env.frames.pending).toBe(1);
    env.frames.flush();

    chart.reconcilePlugins([]);
    env.frames.flush();
    ctx.requestUpdate();
    expect(env.frames.pending).toBe(0);
  });

  it('reports errors through the error event, wrapping anything that is not a ChartGLError', () => {
    const { ctx, errors } = installed();
    const own = new ChartGLError('INVALID_DATA', 'plugin "p": bad option.');

    ctx.reportError(own);
    ctx.reportError(new Error('fetch failed'));

    expect(errors[0]).toBe(own);
    expect(errors[1]).toMatchObject({ code: 'PLUGIN_FAILED', message: 'plugin "p": reportError() threw.' });
  });

  it('reports a throwing signal listener through the error event and keeps calling the other plugins', () => {
    const calls: string[] = [];
    const { chart, errors } = chartWith([
      testPlugin('bad', {
        install: (ctx) =>
          ctx.on('data', () => {
            throw new Error('listener failed');
          }),
      }),
      testPlugin('good', { install: (ctx) => ctx.on('data', () => calls.push('good')) }),
    ]);

    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });

    expect(calls).toEqual(['good']);
    expect(errors).toEqual([errorWith('PLUGIN_FAILED')]);
    expect(errors[0].message).toBe('plugin "bad": a listener threw.');
  });

  it('reports a frame listener that keeps throwing once per run of failures, and keeps calling it', () => {
    let failing = true;
    const calls = vi.fn(() => {
      if (failing) throw new Error('frame failed');
    });
    const { chart, errors } = chartWith([testPlugin('flaky', { install: (ctx) => ctx.on('frame', calls) })]);

    for (let frame = 0; frame < 3; frame++) {
      chart.update();
      env.frames.flush();
    }
    expect(calls).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe('plugin "flaky": a "frame" listener threw.');

    failing = false;
    chart.update();
    env.frames.flush();
    failing = true;
    chart.update();
    env.frames.flush();

    expect(errors).toHaveLength(2);
  });

  it('reports a throwing chart event listener, but rethrows a throwing error listener instead of reporting it', () => {
    const rethrown: unknown[] = [];
    vi.stubGlobal('queueMicrotask', (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        rethrown.push(error);
      }
    });
    const { chart, errors } = chartWith([
      testPlugin('p', {
        install(ctx) {
          ctx.onChartEvent('datachange', () => {
            throw new Error('datachange failed');
          });
          ctx.onChartEvent('error', () => {
            throw new Error('error listener failed');
          });
        },
      }),
    ]);

    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });

    expect(errors).toEqual([errorWith('PLUGIN_FAILED')]);
    expect(errors[0].message).toBe('plugin "p": a "datachange" listener threw.');
    expect(rethrown).toEqual([new Error('error listener failed')]);
  });
});
