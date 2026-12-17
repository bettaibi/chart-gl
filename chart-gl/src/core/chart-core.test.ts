import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import type { ChartLayout } from './chart-options.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';

const CHART_DISPOSED = expect.objectContaining({ name: 'ChartGLError', code: 'CHART_DISPOSED' });
const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

/** The shadow root's children, by class name (`style` for the style element). */
function surfaces(host: HTMLElement): string[] {
  return [...host.shadowRoot!.children].map((node) => node.getAttribute('class') ?? node.localName);
}

function eventSurfaceBox(chart: ChartCore) {
  const { style } = chart.layers.eventSurface;
  return { left: style.left, top: style.top, width: style.width, height: style.height };
}

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

describe('ChartCore host and layers', () => {
  it('attaches an open shadow root holding the SVG overlay, event surface and HTML overlay, bottom to top, and no GPU canvas', () => {
    const { element } = createHost(600, 400);

    const chart = new ChartCore(element);

    expect(element.shadowRoot?.mode).toBe('open');
    expect(surfaces(element)).toEqual(['style', 'background', 'svg-overlay', 'event-surface', 'html-overlay']);
    expect(chart.layers.svgOverlay).toBeInstanceOf(SVGSVGElement);
    expect(element.shadowRoot!.querySelector('canvas')).toBeNull();
  });

  it('places the event surface over the plot area, at left 45, top 10, 545 × 370 for a 600 × 400 host with default padding', () => {
    const chart = new ChartCore(createHost(600, 400).element);

    expect(eventSurfaceBox(chart)).toEqual({ left: '45px', top: '10px', width: '545px', height: '370px' });
    expect(chart.layout).toEqual({
      width: 600,
      height: 400,
      pixelRatio: chart.layout.pixelRatio,
      padding: { top: 10, right: 10, bottom: 20, left: 45 },
      plotArea: { left: 45, top: 10, width: 545, height: 370 },
    });
  });

  it('sizes the SVG and HTML overlays to the whole host, and lets pointer events through the HTML overlay', () => {
    const { element } = createHost();
    new ChartCore(element);

    const css = element.shadowRoot!.querySelector('style')!.textContent!;

    expect(css).toMatch(/\.svg-overlay,\s*\.html-overlay \{\s*position: absolute;[^}]*width: 100%;\s*height: 100%;/);
    expect(css).toMatch(/\.background,\s*\.svg-overlay,\s*\.html-overlay \{\s*pointer-events: none;/);
  });

  it('injects its styles into the shadow root only, leaving the document untouched', () => {
    const { element } = createHost();
    const documentStyles = document.querySelectorAll('style').length;

    new ChartCore(element);

    expect(element.shadowRoot!.querySelector('style')?.textContent).toContain(':host');
    expect(document.querySelectorAll('style')).toHaveLength(documentStyles);
  });

  it('reuses a shadow root the host already has', () => {
    const { element } = createHost();
    const existing = element.attachShadow({ mode: 'open' });

    const chart = new ChartCore(element);

    expect(chart.layers.shadowRoot).toBe(existing);
    expect(element.shadowRoot).toBe(existing);
  });

  it('inserts a GPU canvas beneath the SVG overlay', () => {
    const { element } = createHost();
    const chart = new ChartCore(element);
    const canvas = document.createElement('canvas');

    chart.layers.insertGpuCanvas(canvas);

    expect(surfaces(element)).toEqual(['style', 'background', 'gpu-canvas', 'svg-overlay', 'event-surface', 'html-overlay']);
    expect(chart.layers.gpuCanvas).toBe(canvas);
  });
});

describe('ChartCore options', () => {
  it('relayouts the surfaces when the padding changes, signals the resize and runs one frame', () => {
    const chart = new ChartCore(createHost(600, 400).element);
    env.frames.flush();
    const resizes: ChartLayout[] = [];
    const frames = vi.fn();
    chart.onSignal('resize', (layout) => resizes.push(layout));
    chart.on('frame', frames);

    chart.setOptions({ padding: 30 });

    expect(eventSurfaceBox(chart)).toEqual({ left: '30px', top: '30px', width: '540px', height: '340px' });
    expect(resizes.map((layout) => layout.plotArea)).toEqual([{ left: 30, top: 30, width: 540, height: 340 }]);
    expect(env.frames.flush()).toBe(1);
    expect(frames).toHaveBeenCalledOnce();
  });

  it('fills sides missing from a padding object with the defaults', () => {
    const chart = new ChartCore(createHost(600, 400).element, { padding: { left: 60, bottom: 0 } });

    expect(chart.layout.padding).toEqual({ top: 10, right: 10, bottom: 0, left: 60 });
    expect(eventSurfaceBox(chart)).toEqual({ left: '60px', top: '10px', width: '530px', height: '390px' });
  });

  it('takes the event surface top from the top padding, not the right one (legacy makeContentBox defect)', () => {
    const chart = new ChartCore(createHost(600, 400).element, { padding: { top: 25, right: 5, bottom: 15, left: 40 } });

    expect(eventSurfaceBox(chart)).toEqual({ left: '40px', top: '25px', width: '555px', height: '360px' });
  });

  it('goes back to the default padding when the option is set to undefined', () => {
    const chart = new ChartCore(createHost().element, { padding: 0 });

    chart.setOptions({ padding: undefined });

    expect(chart.layout.padding).toEqual({ top: 10, right: 10, bottom: 20, left: 45 });
  });

  it('does nothing when the options set are equal to the current ones', () => {
    const chart = new ChartCore(createHost().element, { padding: 5, background: 'red' });
    env.frames.flush();
    const resize = vi.fn();
    chart.onSignal('resize', resize);

    chart.setOptions({ padding: { top: 5, right: 5, bottom: 5, left: 5 }, background: 'red' });

    expect(resize).not.toHaveBeenCalled();
    expect(env.frames.pending).toBe(0);
  });

  it('clamps the plot area at zero when the padding is larger than the host', () => {
    const chart = new ChartCore(createHost(50, 20).element);

    expect(chart.layout.plotArea).toEqual({ left: 45, top: 10, width: 0, height: 0 });
  });

  it("leaves the background to the theme by default, and applies the option through CSSOM with one frame", () => {
    const { element } = createHost();
    const chart = new ChartCore(element);
    env.frames.flush();
    const background = element.shadowRoot!.querySelector<HTMLElement>('.background')!;
    expect(background.style.backgroundColor).toBe('');
    expect(getComputedStyle(background).backgroundColor).toBe('transparent');
    expect(chart.background).toBe('rgba(0, 0, 0, 0)');

    chart.setOptions({ background: 'rgb(1, 2, 3)' });

    expect(background.style.backgroundColor).toBe('rgb(1, 2, 3)');
    expect(background.getAttribute('style')).toBe('background-color: rgb(1, 2, 3);');
    expect(chart.background).toBe('rgb(1, 2, 3)');
    expect(env.frames.flush()).toBe(1);

    chart.setOptions({ background: undefined });

    expect(background.style.backgroundColor).toBe('');
    expect(chart.background).toBe('rgba(0, 0, 0, 0)');
  });

  it('uses the pixel-ratio option over the display ratio', () => {
    vi.stubGlobal('devicePixelRatio', 2);

    expect(new ChartCore(createHost().element, { pixelRatio: 1 }).layout.pixelRatio).toBe(1);
    expect(new ChartCore(createHost().element).layout.pixelRatio).toBe(2);
  });

  it('resolves the display ratio once, when the chart is created', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const chart = new ChartCore(createHost().element);

    vi.stubGlobal('devicePixelRatio', 3);
    chart.resize();
    chart.setOptions({ padding: 0 });

    expect(chart.layout.pixelRatio).toBe(2);
  });

  it('relayouts with a new pixel ratio, and goes back to the display ratio when the option is unset', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const chart = new ChartCore(createHost().element, { pixelRatio: 1 });
    const resizes: number[] = [];
    chart.onSignal('resize', (layout) => resizes.push(layout.pixelRatio));

    chart.setOptions({ pixelRatio: 1.5 });
    chart.setOptions({ pixelRatio: undefined });

    expect(resizes).toEqual([1.5, 2]);
  });

  it.each([
    ['a negative padding', { padding: -1 }],
    ['a non-finite padding side', { padding: { top: Number.NaN } }],
    ['a padding of the wrong type', { padding: 'wide' as never }],
    ['a zero pixel ratio', { pixelRatio: 0 }],
    ['an infinite pixel ratio', { pixelRatio: Infinity }],
    ['a background that is not a string', { background: 12 as never }],
  ])('rejects %s with INVALID_DATA and mounts nothing', (_, options) => {
    const { element } = createHost();

    expect(() => new ChartCore(element, options)).toThrow(INVALID_DATA);
    expect(element.shadowRoot).toBeNull();
    expect(env.resizeObservers).toHaveLength(0);
  });

  it('rejects an invalid option at runtime without changing any option', () => {
    const chart = new ChartCore(createHost().element);

    expect(() => chart.setOptions({ background: 'red', padding: -5 })).toThrow(INVALID_DATA);

    expect(chart.background).toBe('rgba(0, 0, 0, 0)');
    expect(chart.layout.padding.top).toBe(10);
  });
});

describe('ChartCore resizing', () => {
  it('follows the host size reported by its ResizeObserver: relayout, resize signal, one frame', () => {
    const host = createHost(600, 400);
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const chart = new ChartCore(host.element);
    env.frames.flush();
    const resizes: ChartLayout[] = [];
    chart.onSignal('resize', (layout) => resizes.push(layout));
    const frames = vi.fn();
    chart.on('frame', frames);

    host.setSize(800, 400);
    env.resizeObservers[0].notify();

    expect(eventSurfaceBox(chart).width).toBe('745px');
    expect(resizes.map(({ width, height }) => [width, height])).toEqual([[800, 400]]);
    expect(env.frames.flush()).toBe(1);
    expect(frames).toHaveBeenCalledOnce();
    expect(addEventListener).not.toHaveBeenCalledWith('resize', expect.anything(), expect.anything());
    expect(addEventListener).not.toHaveBeenCalledWith('resize', expect.anything());
  });

  it('observes the host element', () => {
    const { element } = createHost();

    new ChartCore(element);

    expect([...env.resizeObservers[0].targets]).toEqual([element]);
  });

  it('ignores an observer notification that reports no size change', () => {
    const chart = new ChartCore(createHost().element);
    env.frames.flush();
    const resize = vi.fn();
    chart.onSignal('resize', resize);

    env.resizeObservers[0].notify();

    expect(resize).not.toHaveBeenCalled();
    expect(env.frames.pending).toBe(0);
  });

  it('re-measures the host on resize(), for changes the observer misses', () => {
    const host = createHost(600, 400);
    const chart = new ChartCore(host.element);
    env.frames.flush();

    host.setSize(600, 300);
    chart.resize();

    expect(chart.layout.plotArea.height).toBe(270);
    expect(eventSurfaceBox(chart).height).toBe('270px');
    expect(env.frames.flush()).toBe(1);
  });
});

describe('ChartCore with a zero-size host', () => {
  it('runs no frame and throws nothing while the host has no size', () => {
    const host = createHost(600, 0);
    const chart = new ChartCore(host.element);
    const frames = vi.fn();
    chart.on('frame', frames);

    chart.update();
    chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });

    expect(env.frames.pending).toBe(0);
    expect(env.frames.flush()).toBe(0);
    expect(frames).not.toHaveBeenCalled();
  });

  it('draws once the host gets a size', () => {
    const host = createHost(0, 0);
    const chart = new ChartCore(host.element);
    const frames = vi.fn();
    chart.on('frame', frames);
    chart.update();

    host.setSize(600, 400);
    env.resizeObservers[0].notify();
    env.frames.flush();

    expect(frames).toHaveBeenCalledOnce();
  });

  it('stops drawing when the host loses its size, as when it is detached from the document', () => {
    const host = createHost(600, 400);
    const chart = new ChartCore(host.element);
    env.frames.flush();
    const frames = vi.fn();
    chart.on('frame', frames);

    chart.update();
    host.element.remove();
    host.setSize(0, 0);
    env.resizeObservers[0].notify();
    env.frames.flush();
    chart.update();
    env.frames.flush();

    expect(frames).not.toHaveBeenCalled();
    chart.dispose();
    expect(host.element.shadowRoot!.childNodes).toHaveLength(0);
  });
});

describe('ChartCore dispose', () => {
  it('runs in order: stop the loop, dispose signal, release series, remove nodes, disconnect the observer, drop listeners', () => {
    const { element } = createHost();
    const chart = new ChartCore(element);
    chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    const observer = env.resizeObservers[0];
    const steps: string[] = [];
    const frameListener = vi.fn();
    chart.on('frame', frameListener);

    // Each step records what it observes; assertions run afterwards, outside the chart's listeners.
    chart.onSignal('dispose', () => {
      steps.push(
        `dispose signal: ${env.frames.pending} pending frames, ${chart.listSeries().length} series, ` +
          `${element.shadowRoot!.childNodes.length} nodes, observer connected: ${!observer.disconnected}`,
      );
    });
    vi.spyOn(observer, 'disconnect').mockImplementation(() => {
      steps.push(`disconnect: ${element.shadowRoot!.childNodes.length} nodes`);
    });

    chart.dispose();

    expect(steps).toEqual([
      'dispose signal: 0 pending frames, 1 series, 5 nodes, observer connected: true',
      'disconnect: 0 nodes',
    ]);
    expect(chart.state).toBe('disposed');
    expect(element.shadowRoot!.childNodes).toHaveLength(0);
    chart.emit('frame', { timestamp: 0, duration: 0 });
    expect(frameListener).not.toHaveBeenCalled();
  });

  it('never runs a frame scheduled before dispose', () => {
    const chart = new ChartCore(createHost().element);
    const frames = vi.fn();
    chart.on('frame', frames);
    chart.update();

    chart.dispose();
    env.frames.flush();

    expect(frames).not.toHaveBeenCalled();
    expect(cancelAnimationFrame).toHaveBeenCalledOnce();
  });

  it('never runs a scheduled frame after dispose, even if the animation frame fires anyway', () => {
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const chart = new ChartCore(createHost().element);
    const hook = vi.fn();
    chart.addFrameHook('sync', hook);

    chart.dispose();

    expect(env.frames.flush()).toBe(1);
    expect(hook).not.toHaveBeenCalled();
  });

  it('removes a GPU canvas with the other surfaces', () => {
    const { element } = createHost();
    const chart = new ChartCore(element);
    chart.layers.insertGpuCanvas(document.createElement('canvas'));

    chart.dispose();

    expect(element.shadowRoot!.childNodes).toHaveLength(0);
  });

  it('is idempotent', () => {
    const chart = new ChartCore(createHost().element);
    const dispose = vi.fn();
    chart.onSignal('dispose', dispose);

    chart.dispose();
    expect(() => chart.dispose()).not.toThrow();

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('completes when a dispose listener throws, reporting a ChartGLError through the error event', () => {
    const { element } = createHost();
    const chart = new ChartCore(element);
    const errors = vi.fn();
    chart.on('error', errors);
    chart.onSignal('dispose', () => {
      throw new ChartGLError('INVALID_DATA', 'plugin "p": dispose failed.');
    });

    chart.dispose();

    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: 'plugin "p": dispose failed.' }));
    expect(chart.state).toBe('disposed');
    expect(element.shadowRoot!.childNodes).toHaveLength(0);
  });
});

describe('ChartCore re-created on the same host', () => {
  it('reuses the shadow root and renders normally, with no duplicated surfaces, styles or observers', () => {
    const { element } = createHost();
    const first = new ChartCore(element);
    const shadowRoot = element.shadowRoot;
    first.dispose();

    const second = new ChartCore(element);
    const frames = vi.fn();
    second.on('frame', frames);
    env.frames.flush();

    expect(element.shadowRoot).toBe(shadowRoot);
    expect(surfaces(element)).toEqual(['style', 'background', 'svg-overlay', 'event-surface', 'html-overlay']);
    expect(frames).toHaveBeenCalledOnce();
    expect(env.resizeObservers.map((observer) => observer.targets.size)).toEqual([0, 1]);
  });
});

describe('ChartCore after dispose', () => {
  function disposedChart() {
    const chart = new ChartCore(createHost().element);
    chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    const series = chart.series('a');
    chart.dispose();
    return { chart, series };
  }

  it('throws CHART_DISPOSED from update(), resize(), setOptions() and every series method in development builds', () => {
    const { chart, series } = disposedChart();

    expect(() => chart.update()).toThrow(CHART_DISPOSED);
    expect(() => chart.resize()).toThrow(CHART_DISPOSED);
    expect(() => chart.setOptions({ padding: 0 })).toThrow(CHART_DISPOSED);
    expect(() => chart.addSeries({ id: 'b', data: { x: [], y: [] } })).toThrow(CHART_DISPOSED);
    expect(() => chart.removeSeries('a')).toThrow(CHART_DISPOSED);
    expect(() => chart.series('a')).toThrow(CHART_DISPOSED);
    expect(() => chart.getSeries('a')).toThrow(CHART_DISPOSED);
    expect(() => chart.listSeries()).toThrow(CHART_DISPOSED);
    expect(() => series.append({ x: [2], y: [2] })).toThrow(CHART_DISPOSED);
    expect(() => series.prepend({ x: [0], y: [0] })).toThrow(CHART_DISPOSED);
    expect(() => series.trimHead(1)).toThrow(CHART_DISPOSED);
    expect(() => series.trimTail(1)).toThrow(CHART_DISPOSED);
    expect(() => series.replace({ x: [], y: [] })).toThrow(CHART_DISPOSED);
    expect(() => series.setStyle({ visible: false })).toThrow(CHART_DISPOSED);
  });

  it('names the method in the development error', () => {
    const { chart } = disposedChart();

    expect(() => chart.update()).toThrow('chart: update() was called after the chart was disposed.');
  });

  it('does nothing and throws nothing in production builds', () => {
    const { chart, series } = disposedChart();
    vi.stubEnv('NODE_ENV', 'production');

    expect(() => {
      chart.update();
      chart.resize();
      chart.setOptions({ padding: 0 });
      chart.addSeries({ id: 'b', data: { x: [], y: [] } });
      series.append({ x: [2], y: [2] });
      series.setStyle({ visible: false });
      chart.series('a').trimHead(1);
      chart.series('missing').replace({ x: [], y: [] });
    }).not.toThrow();
    expect(chart.removeSeries('a')).toBe(false);
    expect(chart.getSeries('a')).toBeUndefined();
    expect(chart.listSeries()).toEqual([]);
    expect(env.frames.pending).toBe(0);
  });

  it('accepts on() and off() quietly, in every build', () => {
    const { chart } = disposedChart();
    const listener = vi.fn();

    expect(() => chart.on('frame', listener)).not.toThrow();
    expect(() => chart.off('frame', listener)).not.toThrow();
  });
});
