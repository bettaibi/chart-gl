import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartCore } from '../core/chart-core.js';
import type { PluginContext, PluginGpu, SelectEvent, SeriesSync } from '../core/plugin-api.js';
import { pointer, testChartType, testPlugin, type LifecycleLog } from '../core/plugin-host.test-helpers.js';
import { SeriesHandle } from '../core/series-registry.js';
import { createColumnsStore } from '../index.js';
import { ChartGL, type ChartGLProps } from './chart-gl.js';
import type { ChartGLHandle } from './chart-gl-handle.js';
import {
  render,
  resetReactTestEnvironment,
  setUpReactTestEnvironment,
  type ReactTestEnvironment,
} from './chart-gl.test-helpers.js';

let env: ReactTestEnvironment;
let log: LifecycleLog;
/** The series ids each frame synced, and how, as `"<id>:<full|+tail>"`, frame by frame. */
let syncs: string[][];

const x = new Float64Array([0, 1, 2]);
const y = new Float32Array([1, 2, 3]);
const y2 = new Float32Array([4, 5, 6]);

beforeEach(() => {
  env = setUpReactTestEnvironment();
  log = [];
  syncs = [];
});

afterEach(resetReactTestEnvironment);

function describeSync(sync: SeriesSync): string {
  const { changes } = sync;
  if (changes.replaced) return `${sync.series.id}:full`;
  return 'addedAtTail' in changes ? `${sync.series.id}:+${changes.addedAtTail}` : `${sync.series.id}:?`;
}

/** A chart type drawing every series, logging its lifecycle and each frame's syncs. Inline-safe: a new definition per call. */
function line(options?: object) {
  return testChartType('line', {
    log,
    options,
    install: (ctx) => ctx.on('frame', (frame) => syncs.push(frame.syncs.map(describeSync))),
  });
}

/** An interaction plugin logging its lifecycle. */
function zoom(options?: object) {
  return testPlugin('zoom', { log, options });
}

/** The context of the line chart type a test installed, for reading the chart's series. */
function lineContext(plugin: ReturnType<typeof line>): PluginContext {
  const ctx = plugin.contexts.at(-1);
  if (ctx === undefined) throw new Error('the line chart type was not installed');
  return ctx;
}

function seriesIds(ctx: PluginContext): string[] {
  return ctx.listSeries().map((series) => series.id);
}

/** Spies on every core method a prop change reaches the chart through. */
function spyOnChartCalls() {
  return {
    reconcilePlugins: vi.spyOn(ChartCore.prototype, 'reconcilePlugins'),
    addSeries: vi.spyOn(ChartCore.prototype, 'addSeries'),
    removeSeries: vi.spyOn(ChartCore.prototype, 'removeSeries'),
    series: vi.spyOn(ChartCore.prototype, 'series'),
    setOptions: vi.spyOn(ChartCore.prototype, 'setOptions'),
    update: vi.spyOn(ChartCore.prototype, 'update'),
    setStyle: vi.spyOn(SeriesHandle.prototype, 'setStyle'),
    replace: vi.spyOn(SeriesHandle.prototype, 'replace'),
  };
}

describe('the host element', () => {
  it('renders exactly one element, which fills its container by default', () => {
    const { container, host } = render(<ChartGL accessibleName="Loss" />);

    expect(container.children).toHaveLength(1);
    expect(host.tagName).toBe('DIV');
    expect(host.style.width).toBe('100%');
    expect(host.style.height).toBe('100%');
  });

  it('merges style over the default size', () => {
    const { host } = render(<ChartGL accessibleName="Loss" style={{ height: 300, color: 'red' }} />);

    expect(host.style.width).toBe('100%');
    expect(host.style.height).toBe('300px');
    expect(host.style.color).toBe('red');
  });

  it('hands the size to the page CSS when given a className', () => {
    const { host } = render(<ChartGL accessibleName="Loss" className="chart h-64" />);

    expect(host.className).toBe('chart h-64');
    expect(host.style.width).toBe('');
    expect(host.style.height).toBe('');
  });

  it("mounts the chart's surfaces into the host's shadow root", () => {
    const { host } = render(<ChartGL accessibleName="Loss" />);

    expect(host.shadowRoot?.querySelector('[part="svg-overlay"]')).not.toBeNull();
    expect(host.shadowRoot?.querySelector('[part="plot-area"]')).not.toBeNull();
  });
});

describe('mounting', () => {
  it('creates one chart, installs the plugins, adds the series and draws them on the first frame', () => {
    const chartType = line();

    render(<ChartGL accessibleName="Loss" plugins={[chartType, zoom()]} series={[{ id: 'a', data: { x, y } }]} />);
    env.flush();

    expect(env.chartsCreated).toBe(1);
    expect(log).toEqual(['install line', 'install zoom']);
    expect(seriesIds(lineContext(chartType))).toEqual(['a']);
    expect(syncs).toEqual([['a:full']]);
  });

  it('calls onReady once, after the initial plugins and series, with the handle the ref holds', () => {
    const ref = createRef<ChartGLHandle>();
    const chartType = line();
    const onReady = vi.fn((handle: ChartGLHandle) => {
      expect(handle).toBe(ref.current);
      expect(seriesIds(lineContext(chartType))).toEqual(['a']);
    });

    render(<ChartGL ref={ref} accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', data: { x, y } }]} onReady={onReady} />);

    expect(onReady).toHaveBeenCalledOnce();
    expect(ref.current).not.toBeNull();
  });
});

describe('a parent re-render with unchanged props', () => {
  function Parent({ tick }: { tick: number }) {
    return (
      <ChartGL
        accessibleName="Loss"
        plugins={[line({ lineWidth: 1 }), zoom()]}
        series={[{ id: 'a', name: 'A', data: { x, y } }]}
        padding={{ top: 10 }}
        viewport={{ x: { domain: [0, 2], bounds: [0, 10] } }}
        onHover={() => tick}
        onViewportChange={() => tick}
      />
    );
  }

  it('does no chart work, 100 times over, with inline plugins, series, options and callbacks', () => {
    const rendered = render(<Parent tick={0} />);
    env.flush();
    log.length = 0;
    const calls = spyOnChartCalls();
    const glCalls = env.webgl.contexts.map((context) => context.log.length);

    for (let tick = 1; tick <= 100; tick += 1) rendered.rerender(<Parent tick={tick} />);

    expect(env.chartsCreated).toBe(1);
    expect(log).toEqual([]);
    for (const spy of [calls.addSeries, calls.removeSeries, calls.series, calls.setOptions, calls.update]) {
      expect(spy).not.toHaveBeenCalled();
    }
    expect(calls.setStyle).not.toHaveBeenCalled();
    expect(calls.replace).not.toHaveBeenCalled();
    expect(env.frames.pending).toBe(0);
    expect(env.webgl.contexts.map((context) => context.log.length)).toEqual(glCalls);
  });

  it('makes no call at all when the props are the same objects', () => {
    const plugins = [line(), zoom()];
    const series = [{ id: 'a', data: { x, y } }];
    const rendered = render(<ChartGL accessibleName="Loss" plugins={plugins} series={series} />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={plugins} series={series} />);
    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[...plugins]} series={[...series]} />);

    for (const spy of Object.values(calls)) expect(spy).not.toHaveBeenCalled();
  });
});

describe('the plugins prop', () => {
  it("calls only the changed plugin's update, once, when its options change", () => {
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[line({ lineWidth: 1 }), zoom()]} />);
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[line({ lineWidth: 2 }), zoom()]} />);

    expect(log).toEqual(['update line {"lineWidth":2}']);
  });

  it('reinstalls only a changed plugin without update, on the same WebGL context', () => {
    const granted: PluginGpu[] = [];
    const gpu = (width: number) =>
      testPlugin('gpu', { log, options: { width }, updatable: false, install: (ctx) => void granted.push(ctx.requestGpu()) });
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[gpu(1), zoom()]} />);
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[gpu(2), zoom()]} />);

    expect(log).toEqual(['dispose gpu', 'install gpu']);
    expect(granted).toHaveLength(2);
    expect(granted[1].gl).toBe(granted[0].gl);
    expect(env.webgl.contexts).toHaveLength(1);
  });

  it('disposes a removed plugin, removing its DOM nodes and listeners', () => {
    const clicks = vi.fn();
    const toolbar = () =>
      testPlugin('toolbar', {
        log,
        install: (ctx) => {
          ctx.htmlContainer.append(document.createElement('button'));
          ctx.eventSurface.addEventListener('pointerdown', clicks, { signal: ctx.signal });
        },
      });
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[line(), toolbar()]} />);
    const shadow = rendered.host.shadowRoot;
    expect(shadow?.querySelector('[data-plugin="toolbar"] button')).not.toBeNull();
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[line()]} />);
    const surface = shadow?.querySelector('[part="plot-area"]');
    if (surface) pointer(surface, 'pointerdown');

    expect(log).toEqual(['dispose toolbar']);
    expect(shadow?.querySelector('[data-plugin="toolbar"]')).toBeNull();
    expect(clicks).not.toHaveBeenCalled();
  });

  it('installs an added plugin without reinstalling the others', () => {
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[line()]} />);
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[line(), zoom()]} />);

    expect(log).toEqual(['install zoom']);
  });

  it('follows a new order without reinstalling', () => {
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[line(), zoom()]} />);
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[zoom(), line()]} />);
    const groups = [...(rendered.host.shadowRoot?.querySelector('[part="svg-overlay"]')?.children ?? [])];

    expect(log).toEqual([]);
    expect(groups.map((group) => group.getAttribute('data-plugin'))).toEqual(['zoom', 'line']);
  });

  it('keeps inline callback options current without calling update', () => {
    const calls: string[] = [];
    let installed: { onRangeChange: () => unknown } | undefined;
    const ranged = (label: string) => {
      const definition = testPlugin('ranged', { log, options: { onRangeChange: () => calls.push(label) } });
      return {
        ...definition,
        install: (ctx: PluginContext, options: { onRangeChange: () => number }) => {
          installed = options;
          return definition.install(ctx, options);
        },
      };
    };
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[ranged('first')]} />);
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[ranged('second')]} />);
    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[ranged('third')]} />);
    installed?.onRangeChange();

    expect(log).toEqual([]);
    expect(calls).toEqual(['third']);
  });
});

describe('the series prop', () => {
  it('applies a style-only change as a style update, without replacing or uploading data', () => {
    const chartType = line();
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', color: 'red', data: { x, y } }]} />);
    env.flush();
    syncs.length = 0;
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', color: 'blue', data: { x, y } }]} />);
    env.flush();

    expect(calls.setStyle).toHaveBeenCalledOnce();
    expect(calls.setStyle).toHaveBeenCalledWith({ color: 'blue' });
    expect(calls.replace).not.toHaveBeenCalled();
    expect(lineContext(chartType).getSeries('a')?.color).toBe('blue');
    expect(syncs).toEqual([[]]);
  });

  it('replaces only the series whose data changed, leaving the others untouched', () => {
    const chartType = line();
    const series = (aY: Float32Array) => [
      { id: 'a', data: { x, y: aY } },
      { id: 'b', data: { x, y } },
    ];
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[chartType]} series={series(y)} />);
    env.flush();
    syncs.length = 0;
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[chartType]} series={series(y2)} />);
    env.flush();

    expect(calls.replace).toHaveBeenCalledOnce();
    expect(calls.series).toHaveBeenCalledWith('a');
    expect(calls.series).not.toHaveBeenCalledWith('b');
    expect(syncs).toEqual([['a:full']]);
  });

  it('adds new series after the existing ones and removes those left out, with their data', () => {
    const chartType = line();
    const rendered = render(
      <ChartGL
        accessibleName="Loss"
        plugins={[chartType]}
        series={[
          { id: 'a', data: { x, y } },
          { id: 'b', data: { x, y } },
        ]}
      />,
    );

    rendered.rerender(
      <ChartGL
        accessibleName="Loss"
        plugins={[chartType]}
        series={[
          { id: 'c', data: { x, y } },
          { id: 'a', data: { x, y } },
        ]}
      />,
    );

    expect(seriesIds(lineContext(chartType))).toEqual(['a', 'c']);
  });

  it('treats a renamed id as one removal and one addition', () => {
    const chartType = line();
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', data: { x, y } }]} />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'b', data: { x, y } }]} />);

    expect(calls.removeSeries).toHaveBeenCalledWith('a');
    expect(calls.addSeries).toHaveBeenCalledOnce();
    expect(seriesIds(lineContext(chartType))).toEqual(['b']);
  });

  it('compares a store, and each column of a list of columns, by identity', () => {
    const store = createColumnsStore({ x, y });
    const rendered = render(
      <ChartGL
        accessibleName="Loss"
        series={[
          { id: 'a', data: store },
          { id: 'b', data: { x, y: [y, y2] } },
        ]}
      />,
    );
    const calls = spyOnChartCalls();

    rendered.rerender(
      <ChartGL
        accessibleName="Loss"
        series={[
          { id: 'a', data: store },
          { id: 'b', data: { x, y: [y, y2] } },
        ]}
      />,
    );
    expect(calls.replace).not.toHaveBeenCalled();

    rendered.rerender(
      <ChartGL
        accessibleName="Loss"
        series={[
          { id: 'a', data: createColumnsStore({ x, y }) },
          { id: 'b', data: { x, y: [y2, y] } },
        ]}
      />,
    );
    expect(calls.replace).toHaveBeenCalledTimes(2);
  });

  it('sets a style property left out back to its default', () => {
    const chartType = line();
    const rendered = render(
      <ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', name: 'Loss', color: 'red', visible: false, data: { x, y } }]} />,
    );
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', data: { x, y } }]} />);
    const series = lineContext(chartType).getSeries('a');

    expect(calls.setStyle).toHaveBeenCalledWith({ name: 'a', color: null, visible: true });
    expect(series?.name).toBe('a');
    expect(series?.color).not.toBe('red');
    expect(series?.visible).toBe(true);
  });

  it('keeps points appended through the handle when the parent re-renders with the same series', () => {
    const ref = createRef<ChartGLHandle>();
    const chartType = line();
    const element = () => <ChartGL ref={ref} accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', data: { x, y } }]} />;
    const rendered = render(element());

    ref.current?.series('a').append({ x: [3, 4], y: [4, 5] });
    rendered.rerender(element());

    const store = lineContext(chartType).getSeries('a')?.store;
    expect(store?.kind === 'columns' ? store.length : undefined).toBe(5);
  });

  it('keeps a series hidden through the legend when the parent re-renders with an unchanged series prop', () => {
    let legend: PluginContext | undefined;
    const legendPlugin = () => testPlugin('legend', { kind: 'decoration', install: (ctx) => void (legend = ctx) });
    const element = (name: string) => (
      <ChartGL accessibleName="Loss" plugins={[line(), legendPlugin()]} series={[{ id: 'a', name, data: { x, y } }]} />
    );
    const rendered = render(element('Loss'));

    legend?.series('a').setStyle({ visible: false });
    rendered.rerender(element('Loss'));
    expect(legend?.getSeries('a')?.visible).toBe(false);

    // A change to another property of the series still leaves visibility alone.
    rendered.rerender(element('Training loss'));
    expect(legend?.getSeries('a')?.visible).toBe(false);
    expect(legend?.getSeries('a')?.name).toBe('Training loss');
  });

  it('starts with no series when the prop is left out', () => {
    const chartType = line();
    const ref = createRef<ChartGLHandle>();

    render(<ChartGL ref={ref} accessibleName="Loss" plugins={[chartType]} />);

    expect(seriesIds(lineContext(chartType))).toEqual([]);
    expect(() => ref.current?.update()).not.toThrow();
  });
});

describe('the option props', () => {
  it('calls no setter for an inline padding object with equal values', () => {
    const rendered = render(<ChartGL accessibleName="Loss" padding={{ top: 10 }} />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" padding={{ top: 10 }} />);

    expect(calls.setOptions).not.toHaveBeenCalled();
  });

  it('calls the setter once, then update once, when the padding changes', () => {
    const rendered = render(<ChartGL accessibleName="Loss" padding={{ top: 10 }} />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" padding={{ top: 30 }} />);

    expect(calls.setOptions).toHaveBeenCalledOnce();
    expect(calls.setOptions).toHaveBeenCalledWith({ padding: { top: 30 } });
    expect(calls.update).toHaveBeenCalledOnce();
    expect(calls.update.mock.invocationCallOrder[0]).toBeGreaterThan(calls.setOptions.mock.invocationCallOrder[0]);
  });

  it('compares the viewport option by content', () => {
    const viewport = (upper: number): ChartGLProps['viewport'] => ({ x: { domain: [0, upper], bounds: 'data' }, y: { minExtent: 1 } });
    const rendered = render(<ChartGL accessibleName="Loss" viewport={viewport(10)} />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" viewport={viewport(10)} />);
    expect(calls.setOptions).not.toHaveBeenCalled();

    rendered.rerender(<ChartGL accessibleName="Loss" viewport={viewport(20)} />);
    expect(calls.setOptions).toHaveBeenCalledWith({ viewport: viewport(20) });
  });

  it('applies every changed option in one call, and sets a removed one back to its default', () => {
    const rendered = render(<ChartGL accessibleName="Loss" background="black" pixelRatio={2} debugWebGL />);
    const calls = spyOnChartCalls();

    rendered.rerender(<ChartGL accessibleName="Loss" pixelRatio={1} />);

    expect(calls.setOptions).toHaveBeenCalledOnce();
    expect(calls.setOptions).toHaveBeenCalledWith({ background: undefined, pixelRatio: 1, debugWebGL: undefined });
  });

  it('creates the chart with the option props', () => {
    const setOptions = vi.spyOn(ChartCore.prototype, 'setOptions');
    const layouts: number[] = [];

    render(
      <ChartGL
        accessibleName="Loss"
        padding={5}
        pixelRatio={3}
        plugins={[testPlugin('probe', { install: (ctx) => void layouts.push(ctx.layout.padding.top, ctx.layout.pixelRatio) })]}
      />,
    );

    expect(layouts).toEqual([5, 3]);
    expect(setOptions).not.toHaveBeenCalled();
  });
});

describe('callbacks', () => {
  it('never touches the chart when a callback changes identity, and calls the latest one', () => {
    const ref = createRef<ChartGLHandle>();
    const received: number[] = [];
    const element = (version: number) => (
      <ChartGL ref={ref} accessibleName="Loss" onViewportChange={() => received.push(version)} series={[{ id: 'a', data: { x, y } }]} />
    );
    const rendered = render(element(1));
    env.flush();
    received.length = 0;
    const calls = spyOnChartCalls();

    rendered.rerender(element(2));
    rendered.rerender(element(3));
    ref.current?.viewport.request({ x: [0, 1] });
    env.flush();

    for (const spy of Object.values(calls)) expect(spy).not.toHaveBeenCalled();
    expect(received).toEqual([3]);
  });

  it('calls onViewportChange at most once per frame during continuous zooming, without rendering ChartGL', () => {
    const ref = createRef<ChartGLHandle>();
    const onViewportChange = vi.fn();
    const rendered = render(
      <ChartGL ref={ref} accessibleName="Loss" onViewportChange={onViewportChange} series={[{ id: 'a', data: { x, y } }]} />,
    );
    env.flush();
    onViewportChange.mockClear();
    const commits = rendered.commits;

    // One second of zooming: three wheel steps per frame, for 60 frames.
    for (let frame = 0; frame < 60; frame += 1) {
      for (let step = 1; step <= 3; step += 1) {
        const extent = 2 - (frame * 3 + step) * 0.005;
        ref.current?.viewport.request({ x: [0, extent], userInteraction: true });
      }
      env.flush();
    }

    expect(onViewportChange).toHaveBeenCalledTimes(60);
    expect(rendered.commits).toBe(commits);
  });

  it('calls onHover with what is under the pointer, at most once per frame', () => {
    const onHover = vi.fn();
    const rendered = render(<ChartGL accessibleName="Loss" onHover={onHover} />);
    env.flush();
    const surface = rendered.host.shadowRoot?.querySelector('[part="plot-area"]');
    if (!surface) throw new Error('no plot area');

    pointer(surface, 'pointermove', { x: 10, y: 10 });
    pointer(surface, 'pointermove', { x: 12, y: 10 });
    env.flush();

    expect(onHover).toHaveBeenCalledOnce();
    expect(onHover.mock.calls[0][0]).toMatchObject({ pointer: { x: 12, y: 10 }, hits: [] });
  });

  it('wires onSelect to the select event', () => {
    const on = vi.spyOn(ChartCore.prototype, 'on');
    const onSelect = vi.fn();
    const later = vi.fn();
    const rendered = render(<ChartGL accessibleName="Loss" onSelect={onSelect} />);
    const listener = on.mock.calls.find(([type]) => type === 'select')?.[1] as ((event: SelectEvent) => void) | undefined;
    const event: SelectEvent = {
      selection: new Map([['a', Uint32Array.of(1, 4)]]),
      region: { shape: 'box', xMin: 0, xMax: 1, yMin: 0, yMax: 1 },
    };

    rendered.rerender(<ChartGL accessibleName="Loss" onSelect={later} />);
    listener?.(event);

    expect(onSelect).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledWith(event);
  });
});

describe('the handle', () => {
  it('renders points appended through it on the next frame, without rendering ChartGL', () => {
    const ref = createRef<ChartGLHandle>();
    const rendered = render(<ChartGL ref={ref} accessibleName="Loss" plugins={[line()]} series={[{ id: 'a', data: { x, y } }]} />);
    env.flush();
    syncs.length = 0;
    const commits = rendered.commits;

    ref.current?.series('a').append({ x: [3, 4], y: [4, 5] });
    ref.current?.update();
    env.flush();

    expect(syncs).toEqual([['a:+2']]);
    expect(rendered.commits).toBe(commits);
  });

  it('streams 1,000 appends without a single render', () => {
    const ref = createRef<ChartGLHandle>();
    const rendered = render(<ChartGL ref={ref} accessibleName="Loss" series={[{ id: 'a', data: { x: [0], y: [0] } }]} />);
    const commits = rendered.commits;

    for (let index = 1; index <= 1000; index += 1) {
      ref.current?.series('a').append({ x: [index], y: [index] });
      ref.current?.update();
      if (index % 100 === 0) env.flush();
    }

    expect(rendered.commits).toBe(commits);
  });

  it('forwards every member to the chart', () => {
    const ref = createRef<ChartGLHandle>();
    const api = { zoomIn: vi.fn() };
    const resizes = vi.fn();
    const themes = vi.fn();
    const probe = testPlugin('probe', {
      install: (ctx) => {
        ctx.on('resize', resizes);
        ctx.on('theme', themes);
        return { api };
      },
    });
    render(<ChartGL ref={ref} accessibleName="Loss" plugins={[probe]} series={[{ id: 'a', data: { x, y } }]} />);
    env.flush();
    const handle = ref.current;
    if (handle === null) throw new Error('no handle');
    const frames = vi.fn();

    handle.on('frame', frames);
    handle.update();
    env.flush();
    handle.off('frame', frames);
    handle.update();
    env.flush();
    expect(frames).toHaveBeenCalledOnce();

    expect(handle.plugin('probe')).toBe(api);
    expect(handle.plugin('missing')).toBeUndefined();
    expect(handle.viewport.state.coordinateSystem).toBe('cartesian');
    expect(handle.series('a').id).toBe('a');

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    handle.resize();
    expect(resizes).toHaveBeenCalledOnce();

    handle.refreshTheme();
    expect(env.frames.pending).toBe(1);
  });
});
