import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { ChartGLPlugin, FeaturePlugin } from './plugin-api.js';
import { testChartType, testPlugin, type LifecycleLog } from './plugin-host.test-helpers.js';

let env: ChartTestEnvironment;
let log: LifecycleLog;

beforeEach(() => {
  env = setUpChartTestEnvironment();
  log = [];
});

afterEach(resetChartTestEnvironment);

/** A logged test plugin. Each call makes a new definition object, as an inline array does. */
function plugin(name: string, options?: object, setup: { type?: string; updatable?: boolean } = {}) {
  return testPlugin(name, { log, options, ...setup });
}

function pluginOrder(overlay: Element): (string | null)[] {
  return [...overlay.children].map((node) => node.getAttribute('data-plugin'));
}

/** A chart installed with `plugins`, its first frame drawn and the log cleared. */
function settled(plugins: readonly ChartGLPlugin[]) {
  const chart = new ChartCore(createHost().element, { plugins });
  env.frames.flush();
  log.length = 0;
  const frames = vi.fn();
  chart.on('frame', frames);
  return { chart, frames };
}

/** Records every DOM mutation in the chart's shadow root. */
function watchDom(chart: ChartCore): () => MutationRecord[] {
  const observer = new MutationObserver(() => {});
  observer.observe(chart.layers.shadowRoot, { childList: true, subtree: true, attributes: true, characterData: true });
  return () => observer.takeRecords();
}

describe('reconciling a plugin array', () => {
  it('does no work at all when every plugin is unchanged: no install, dispose, update, DOM change or frame', () => {
    const { chart, frames } = settled([plugin('a', { width: 1 }), plugin('b')]);
    const mutations = watchDom(chart);
    const requestsBefore = vi.mocked(requestAnimationFrame).mock.calls.length;

    chart.reconcilePlugins([plugin('a', { width: 1 }), plugin('b')]);

    expect(log).toEqual([]);
    expect(mutations()).toEqual([]);
    expect(vi.mocked(requestAnimationFrame).mock.calls.length).toBe(requestsBefore);
    expect(env.frames.flush()).toBe(0);
    expect(frames).not.toHaveBeenCalled();
  });

  it('does nothing when the same definition objects are passed again', () => {
    const a = plugin('a');
    const { chart } = settled([a]);

    chart.reconcilePlugins([a]);

    expect(log).toEqual([]);
    expect(env.frames.pending).toBe(0);
  });

  it('treats options left out and empty options as equal', () => {
    const { chart } = settled([plugin('a')]);

    chart.reconcilePlugins([plugin('a', {})]);

    expect(log).toEqual([]);
  });

  it('installs only the added plugin, after the others, and draws one frame', () => {
    const { chart, frames } = settled([plugin('a'), plugin('b')]);

    chart.reconcilePlugins([plugin('a'), plugin('b'), plugin('c')]);
    env.frames.flush();

    expect(log).toEqual(['install c']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'b', 'c']);
    expect(frames).toHaveBeenCalledOnce();
  });

  it('draws a plugin added between existing ones between them', () => {
    const { chart } = settled([plugin('a'), plugin('c')]);

    chart.reconcilePlugins([plugin('a'), plugin('b'), plugin('c')]);

    expect(log).toEqual(['install b']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'b', 'c']);
    expect(pluginOrder(chart.layers.htmlOverlay)).toEqual(['a', 'b', 'c']);
  });

  it('disposes only the removed plugin and removes its surfaces', () => {
    const { chart, frames } = settled([plugin('a'), plugin('b'), plugin('c')]);

    chart.reconcilePlugins([plugin('a'), plugin('c')]);
    env.frames.flush();

    expect(log).toEqual(['dispose b']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'c']);
    expect(pluginOrder(chart.layers.htmlOverlay)).toEqual(['a', 'c']);
    expect(frames).toHaveBeenCalledOnce();
  });

  it('calls update(newOptions) once, without reinstalling, when a plugin that implements it has changed options', () => {
    const { chart, frames } = settled([plugin('a', { width: 1 }), plugin('b')]);
    const mutations = watchDom(chart);

    chart.reconcilePlugins([plugin('a', { width: 2 }), plugin('b')]);
    env.frames.flush();

    expect(log).toEqual(['update a {"width":2}']);
    expect(mutations()).toEqual([]);
    expect(frames).toHaveBeenCalledOnce();
  });

  it('compares against the options last applied, so the same new options do nothing the second time', () => {
    const { chart } = settled([plugin('a', { width: 1 })]);

    chart.reconcilePlugins([plugin('a', { width: 2 })]);
    chart.reconcilePlugins([plugin('a', { width: 2 })]);

    expect(log).toEqual(['update a {"width":2}']);
  });

  it('treats re-created functions, arrays and plain objects with equal entries as unchanged', () => {
    const { chart, frames } = settled([plugin('a', { onChange: () => {}, ids: ['x'], x: { min: 0 } })]);
    const mutations = watchDom(chart);

    chart.reconcilePlugins([plugin('a', { onChange: () => {}, ids: ['x'], x: { min: 0 } })]);
    env.frames.flush();

    expect(log).toEqual([]);
    expect(mutations()).toEqual([]);
    expect(frames).not.toHaveBeenCalled();
  });

  it('compares one level deep only: a re-created value nested inside an option is a change', () => {
    const { chart } = settled([plugin('a', { x: { range: [0, 1] } })]);

    chart.reconcilePlugins([plugin('a', { x: { range: [0, 1] } })]);

    expect(log).toEqual(['update a {"x":{"range":[0,1]}}']);
  });

  it('counts changed array elements, object entries and keys as changes', () => {
    const { chart } = settled([plugin('a', { ids: ['x'], x: { min: 0 } })]);

    chart.reconcilePlugins([plugin('a', { ids: ['x', 'y'], x: { min: 0 } })]);
    chart.reconcilePlugins([plugin('a', { ids: ['x', 'y'], x: { min: 1 } })]);
    chart.reconcilePlugins([plugin('a', { ids: ['x', 'y'], x: { min: 1, max: 2 } })]);

    expect(log).toEqual([
      'update a {"ids":["x","y"],"x":{"min":0}}',
      'update a {"ids":["x","y"],"x":{"min":1}}',
      'update a {"ids":["x","y"],"x":{"min":1,"max":2}}',
    ]);
  });

  it('counts an option turning from a function into another value, or back, as a change', () => {
    const { chart } = settled([plugin('a', { format: () => 'a' })]);

    chart.reconcilePlugins([plugin('a', { format: 'b' })]);
    chart.reconcilePlugins([plugin('a', { format: () => 'c' })]);

    expect(log).toEqual(['update a {"format":"b"}', 'update a {}']);
  });

  it('reinstalls only the changed plugin, at the same position, when it has no update', () => {
    const { chart } = settled([plugin('a'), plugin('b', { width: 1 }, { updatable: false }), plugin('c')]);

    chart.reconcilePlugins([plugin('a'), plugin('b', { width: 2 }, { updatable: false }), plugin('c')]);

    expect(log).toEqual(['dispose b', 'install b']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'b', 'c']);
    expect(pluginOrder(chart.layers.htmlOverlay)).toEqual(['a', 'b', 'c']);
  });

  it('follows a new order without reinstalling: draw order, frame order and DOM order', () => {
    const calls: string[] = [];
    const drawing = (name: string) =>
      testPlugin(name, { log, install: (ctx) => ctx.on('frame', () => calls.push(name)) });
    const { chart } = settled([drawing('a'), drawing('b')]);
    calls.length = 0;

    chart.reconcilePlugins([drawing('b'), drawing('a')]);
    env.frames.flush();

    expect(log).toEqual([]);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['b', 'a']);
    expect(pluginOrder(chart.layers.htmlOverlay)).toEqual(['b', 'a']);
    expect(calls).toEqual(['b', 'a']);
  });

  it('keeps everything a reordered plugin drew in its surfaces', () => {
    const a = testPlugin('a', { install: (ctx) => void ctx.svgGroup.append(document.createElementNS('http://www.w3.org/2000/svg', 'path')) });
    const { chart } = settled([a, plugin('b')]);

    chart.reconcilePlugins([plugin('b'), a]);

    expect(a.contexts[0].svgGroup.children).toHaveLength(1);
    expect(a.contexts[0].svgGroup.isConnected).toBe(true);
  });

  it('disposes the old plugin and installs the new one at the same position when the type differs', () => {
    const { chart } = settled([plugin('a'), plugin('p', undefined, { type: 'first' }), plugin('c')]);

    chart.reconcilePlugins([plugin('a'), plugin('p', undefined, { type: 'second' }), plugin('c')]);

    expect(log).toEqual(['dispose p', 'install p']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'p', 'c']);
  });

  it('handles additions, removals, updates and moves in one reconcile', () => {
    const { chart } = settled([plugin('a'), plugin('b', { v: 1 }), plugin('c')]);

    chart.reconcilePlugins([plugin('c'), plugin('d'), plugin('b', { v: 2 })]);

    expect(log).toEqual(['dispose a', 'install d', 'update b {"v":2}']);
    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['c', 'd', 'b']);
  });

  it('runs a frame that is already pending once, with the reconciled plugins', () => {
    const calls: string[] = [];
    const drawing = (name: string) => testPlugin(name, { install: (ctx) => ctx.on('frame', () => calls.push(name)) });
    const { chart, frames } = settled([drawing('a')]);
    calls.length = 0;
    chart.update();

    chart.reconcilePlugins([drawing('a'), drawing('b')]);
    env.frames.flush();

    expect(frames).toHaveBeenCalledOnce();
    expect(calls).toEqual(['a', 'b']);
  });

  it('removes every plugin when reconciled to an empty array', () => {
    const { chart } = settled([plugin('a'), plugin('b')]);

    chart.reconcilePlugins([]);

    expect(log).toEqual(['dispose b', 'dispose a']);
    expect(chart.layers.svgOverlay.children).toHaveLength(0);
  });

  it('compares a chart type series restriction by content and applies a changed one through update', () => {
    const { chart } = settled([testChartType('line', { log, series: ['a'] })]);

    chart.reconcilePlugins([testChartType('line', { log, series: ['a'] })]);
    expect(log).toEqual([]);

    chart.reconcilePlugins([testChartType('line', { log, series: ['b'] })]);
    expect(log).toEqual(['update line {}']);
  });

  it('notifies legenditems subscribers when the set of plugins changes, and not otherwise', () => {
    const notified = vi.fn();
    const legend = testPlugin('legend', { install: (ctx) => ctx.on('legenditems', notified) });
    const { chart } = settled([testChartType('line'), legend]);
    notified.mockClear();

    chart.reconcilePlugins([testChartType('line'), legend]);
    expect(notified).not.toHaveBeenCalled();

    chart.reconcilePlugins([legend]);
    expect(notified).toHaveBeenCalledOnce();
  });

  it('throws CHART_DISPOSED after dispose in development', () => {
    const { chart } = settled([]);
    chart.dispose();

    expect(() => chart.reconcilePlugins([plugin('a')])).toThrow(expect.objectContaining({ code: 'CHART_DISPOSED' }));
  });
});

describe('reconciling when a plugin fails', () => {
  function failing(name: string) {
    return testPlugin(name, {
      log,
      install: () => {
        throw new Error(`${name} failed`);
      },
    });
  }

  it('keeps the plugins applied before a development install throws, in a consistent order', () => {
    const { chart } = settled([plugin('a'), plugin('b')]);

    expect(() => chart.reconcilePlugins([plugin('a'), plugin('c'), failing('x'), plugin('b')])).toThrow('x failed');

    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'c', 'b']);
    chart.reconcilePlugins([plugin('a'), plugin('c'), plugin('b')]);
    expect(log).toEqual(['install c', 'install x']);
  });

  it('skips a failing install in production and applies the rest', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const errors: ChartGLError[] = [];
    const { chart } = settled([plugin('a')]);
    chart.on('error', (error) => errors.push(error));

    chart.reconcilePlugins([plugin('a'), failing('x'), plugin('b')]);

    expect(pluginOrder(chart.layers.svgOverlay)).toEqual(['a', 'b']);
    expect(errors.map((error) => error.message)).toEqual(['plugin "x": install() threw.']);
  });

  it('propagates a throwing update in development, and retries it on the next reconcile', () => {
    const update = vi.fn(() => {
      throw new Error('bad option');
    });
    const updating = (width: number) => testPlugin('a', { options: { width }, install: () => ({ update }) });
    const { chart } = settled([updating(1)]);

    expect(() => chart.reconcilePlugins([updating(2)])).toThrow('bad option');
    expect(() => chart.reconcilePlugins([updating(2)])).toThrow('bad option');
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('reports a throwing update in production and keeps the plugin with the new options', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const errors: ChartGLError[] = [];
    const update = vi.fn(() => {
      throw new Error('bad option');
    });
    const updating = (width: number) => testPlugin('a', { options: { width }, install: () => ({ update, api: 'a' }) });
    const { chart } = settled([updating(1)]);
    chart.on('error', (error) => errors.push(error));

    chart.reconcilePlugins([updating(2)]);
    chart.reconcilePlugins([updating(2)]);

    expect(update).toHaveBeenCalledOnce();
    expect(chart.plugin('a')).toBe('a');
    expect(errors.map((error) => error.message)).toEqual(['plugin "a": update() threw.']);
  });
});

describe('function options', () => {
  /**
   * A plugin named `a` that records the options its install receives, then those each update
   * receives, in `handed`.
   */
  function recordingPlugin(options: object, handed: Record<string, unknown>[], updatable = true): FeaturePlugin<'a'> {
    return {
      name: 'a',
      type: 'recording',
      kind: 'interaction',
      supportedCoordinates: ['cartesian'],
      options,
      install(ctx, installed) {
        void ctx;
        handed.push(installed as Record<string, unknown>);
        return updatable ? { update: (next: object) => void handed.push(next as Record<string, unknown>) } : {};
      },
    };
  }

  it('hands install the options with each top-level function wrapped and other values as given', () => {
    const handed: Record<string, unknown>[] = [];
    const onChange = vi.fn();
    const ids = ['x'];

    new ChartCore(createHost().element, { plugins: [recordingPlugin({ onChange, ids, width: 2 }, handed)] });
    const [installed] = handed;
    (installed.onChange as (value: number) => void)(7);

    expect(installed.onChange).not.toBe(onChange);
    expect(installed.ids).toBe(ids);
    expect(installed.width).toBe(2);
    expect(onChange).toHaveBeenCalledWith(7);
  });

  it("hands install the definition's own options object when no option is a function", () => {
    const handed: Record<string, unknown>[] = [];
    const options = { width: 2 };

    new ChartCore(createHost().element, { plugins: [recordingPlugin(options, handed)] });

    expect(handed[0]).toBe(options);
  });

  it('lets the wrapper call the newest function, without calling update, when only a function was re-created', () => {
    const handed: Record<string, unknown>[] = [];
    const first = vi.fn();
    const second = vi.fn(function (this: unknown, value: number) {
      return { self: this, doubled: value * 2 };
    });
    const { chart } = settled([recordingPlugin({ onChange: first, width: 1 }, handed)]);

    chart.reconcilePlugins([recordingPlugin({ onChange: second, width: 1 }, handed)]);
    const receiver = { name: 'receiver' };
    const result: unknown = (handed[0].onChange as (this: unknown, value: number) => unknown).call(receiver, 21);

    expect(handed).toHaveLength(1);
    expect(first).not.toHaveBeenCalled();
    expect(result).toEqual({ self: receiver, doubled: 42 });
  });

  it('hands update the same wrapper, pointed at the newest function', () => {
    const handed: Record<string, unknown>[] = [];
    const first = vi.fn();
    const second = vi.fn();
    const { chart } = settled([recordingPlugin({ onChange: first, width: 1 }, handed)]);

    chart.reconcilePlugins([recordingPlugin({ onChange: second, width: 2 }, handed)]);
    (handed[1].onChange as () => void)();

    expect(handed).toHaveLength(2);
    expect(handed[1].width).toBe(2);
    expect(handed[1].onChange).toBe(handed[0].onChange);
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it('gives a reinstalled plugin new wrappers that call its own functions', () => {
    const handed: Record<string, unknown>[] = [];
    const first = vi.fn();
    const second = vi.fn();
    const { chart } = settled([recordingPlugin({ onChange: first, width: 1 }, handed, false)]);

    chart.reconcilePlugins([recordingPlugin({ onChange: second, width: 2 }, handed, false)]);
    (handed[0].onChange as () => void)();
    (handed[1].onChange as () => void)();

    expect(handed).toHaveLength(2);
    expect(handed[1].onChange).not.toBe(handed[0].onChange);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });
});
