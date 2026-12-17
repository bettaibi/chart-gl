import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import { createColumnsStore } from '../data/columns-store.js';
import type { FrameContext, FrameEvent } from './chart-events.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** A chart whose first frame has run, with a `frame` listener. */
function drawnChart() {
  const chart = new ChartCore(createHost().element);
  env.frames.flush();
  const frames: FrameEvent[] = [];
  chart.on('frame', (event) => frames.push(event));
  return { chart, frames };
}

describe('ChartCore render loop', () => {
  it('schedules a first frame when it is created', () => {
    const chart = new ChartCore(createHost().element);
    const frames = vi.fn();
    chart.on('frame', frames);

    expect(env.frames.flush()).toBe(1);
    expect(frames).toHaveBeenCalledOnce();
  });

  it('runs exactly one frame, with one frame event, for 50 update() calls in one task', () => {
    const { chart, frames } = drawnChart();

    for (let call = 0; call < 50; call++) chart.update();

    expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(env.frames.flush()).toBe(1);
    expect(frames).toHaveLength(1);
    expect(env.frames.flush()).toBe(0);
  });

  it('runs one frame per animation frame when updates come across frames', () => {
    const { chart, frames } = drawnChart();

    chart.update();
    env.frames.flush();
    chart.update();
    chart.update();
    env.frames.flush();

    expect(frames).toHaveLength(2);
  });

  it('coalesces series changes and explicit update() calls into one frame', () => {
    const { chart, frames } = drawnChart();
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });

    for (let index = 1; index <= 20; index++) {
      chart.series('a').append({ x: [index], y: [index] });
      chart.update();
    }
    env.frames.flush();

    expect(frames).toHaveLength(1);
  });

  it('schedules the next frame for an update requested during a frame', () => {
    const { chart, frames } = drawnChart();
    let requests = 1;
    chart.addFrameHook('plugins', () => {
      if (requests-- > 0) chart.update();
    });

    chart.update();
    env.frames.flush();
    expect(env.frames.pending).toBe(1);
    env.frames.flush();

    expect(frames).toHaveLength(2);
    expect(env.frames.pending).toBe(0);
  });

  it('runs no frame when nothing asked for one', () => {
    drawnChart();

    expect(env.frames.flush()).toBe(0);
  });
});

describe('ChartCore frame steps', () => {
  it('syncs, recomputes the viewport, runs plugin frame hooks, acknowledges the stores, then emits frame', () => {
    const chart = new ChartCore(createHost().element);
    const store = createColumnsStore({ x: [1, 2], y: [3, 4] });
    chart.addSeries({ id: 'a', data: store });
    const steps: string[] = [];
    const pending = () => (store.pendingChanges.replaced ? 'pending' : 'acknowledged');
    chart.addFrameHook('plugins', () => steps.push(`plugins (${pending()})`));
    chart.addFrameHook('viewport', () => steps.push(`viewport (${pending()})`));
    chart.addFrameHook('sync', () => steps.push(`sync (${pending()})`));
    chart.on('frame', () => steps.push(`frame event (${pending()})`));

    env.frames.flush();

    expect(steps).toEqual(['sync (pending)', 'viewport (pending)', 'plugins (pending)', 'frame event (acknowledged)']);
  });

  it('runs the hooks of one step in the order they were added', () => {
    const chart = new ChartCore(createHost().element);
    const order: string[] = [];
    chart.addFrameHook('plugins', () => order.push('first'));
    chart.addFrameHook('plugins', () => order.push('second'));

    env.frames.flush();

    expect(order).toEqual(['first', 'second']);
  });

  it('gives every step the same frame context', () => {
    const chart = new ChartCore(createHost().element);
    chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    const contexts: FrameContext[] = [];
    chart.addFrameHook('sync', (frame) => contexts.push(frame));
    chart.addFrameHook('viewport', (frame) => contexts.push(frame));
    chart.addFrameHook('plugins', (frame) => contexts.push(frame));

    env.frames.flush(1000);

    expect(contexts).toHaveLength(3);
    expect(new Set(contexts).size).toBe(1);
    expect(contexts[0].timestamp).toBe(1000);
    expect(contexts[0].syncs.map((sync) => sync.series.id)).toEqual(['a']);
  });

  it('emits frame with the animation-frame timestamp and the time spent producing the frame', () => {
    const { chart, frames } = drawnChart();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValueOnce(100).mockReturnValueOnce(112.5);

    chart.update();
    env.frames.flush(5000);

    expect(frames).toEqual([{ timestamp: 5000, duration: 12.5 }]);
  });

  it('stops calling a hook once the signal it was added with aborts', () => {
    const chart = new ChartCore(createHost().element);
    const controller = new AbortController();
    const hook = vi.fn();
    chart.addFrameHook('plugins', hook, { signal: controller.signal });
    env.frames.flush();

    controller.abort();
    chart.update();
    env.frames.flush();

    expect(hook).toHaveBeenCalledOnce();
  });

  it('reports a ChartGLError thrown by a hook through the error event and finishes the frame', () => {
    const chart = new ChartCore(createHost().element);
    const store = createColumnsStore({ x: [1], y: [1] });
    chart.addSeries({ id: 'a', data: store });
    const failure = new ChartGLError('INVALID_DATA', 'plugin "broken": frame failed.');
    const errors = vi.fn();
    const later = vi.fn();
    const frames = vi.fn();
    chart.on('error', errors);
    chart.on('frame', frames);
    chart.addFrameHook('sync', () => {
      throw failure;
    });
    chart.addFrameHook('sync', later);

    env.frames.flush();

    expect(errors).toHaveBeenCalledWith(failure);
    expect(later).toHaveBeenCalledOnce();
    expect(frames).toHaveBeenCalledOnce();
    expect(store.pendingChanges.replaced).toBe(false);
  });

  it('rethrows any other error from a hook asynchronously, as a bug, and finishes the frame', () => {
    const queued: (() => void)[] = [];
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => queued.push(callback));
    const chart = new ChartCore(createHost().element);
    const errors = vi.fn();
    const frames = vi.fn();
    chart.on('error', errors);
    chart.on('frame', frames);
    chart.addFrameHook('viewport', () => {
      throw new TypeError('bug');
    });

    env.frames.flush();

    expect(frames).toHaveBeenCalledOnce();
    expect(errors).not.toHaveBeenCalled();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toThrow('bug');
  });

  it('abandons the frame when a hook disposes the chart', () => {
    const chart = new ChartCore(createHost().element);
    const later = vi.fn();
    const frames = vi.fn();
    chart.on('frame', frames);
    chart.addFrameHook('sync', () => chart.dispose());
    chart.addFrameHook('viewport', later);

    expect(() => env.frames.flush()).not.toThrow();

    expect(later).not.toHaveBeenCalled();
    expect(frames).not.toHaveBeenCalled();
    expect(chart.state).toBe('disposed');
  });
});

describe('ChartCore error reporting', () => {
  it('delivers a reported ChartGLError to error listeners', () => {
    const chart = new ChartCore(createHost().element);
    const errors = vi.fn();
    chart.on('error', errors);
    const failure = new ChartGLError('INVALID_DATA', 'series "loss": too large for the GPU.');

    chart.reportError(failure);

    expect(errors).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it('stays silent when nothing listens for errors', () => {
    const queued = vi.spyOn(globalThis, 'queueMicrotask');
    const chart = new ChartCore(createHost().element);

    chart.reportError(new ChartGLError('INVALID_DATA', 'series "loss": failed.'));

    expect(queued).not.toHaveBeenCalled();
  });
});
