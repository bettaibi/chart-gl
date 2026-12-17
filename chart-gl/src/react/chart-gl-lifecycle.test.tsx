import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testPlugin, type LifecycleLog } from '../core/plugin-host.test-helpers.js';
import type { ChartGLError } from '../index.js';
import { ChartGL } from './chart-gl.js';
import type { ChartGLHandle } from './chart-gl-handle.js';
import {
  inProduction,
  render,
  resetReactTestEnvironment,
  setUpReactTestEnvironment,
  type ReactTestEnvironment,
} from './chart-gl.test-helpers.js';

let env: ReactTestEnvironment;
let log: LifecycleLog;

beforeEach(() => {
  env = setUpReactTestEnvironment();
  log = [];
});

afterEach(resetReactTestEnvironment);

/** A plugin that draws on the GPU, so its chart holds a WebGL context. */
function gpu() {
  return testPlugin('gpu', { log, install: (ctx) => void ctx.requestGpu() });
}

/** The WebGL contexts created and not released through `WEBGL_lose_context.loseContext()`. */
function liveContexts(): number {
  return env.webgl.contexts.filter((context) => context.loseContextExtension.loseContext.mock.calls.length === 0).length;
}

describe('under StrictMode', () => {
  it('leaves exactly one live chart and one live WebGL context after the double mount, plugins installed once on it', () => {
    const ref = createRef<ChartGLHandle>();
    const onReady = vi.fn();

    const rendered = render(<ChartGL ref={ref} accessibleName="Loss" plugins={[gpu()]} onReady={onReady} />, { strict: true });

    expect(env.chartsCreated).toBe(2);
    expect(env.liveCharts).toBe(1);
    expect(liveContexts()).toBe(1);
    // The first chart's plugin was installed and disposed; the surviving chart installed it once.
    expect(log).toEqual(['install gpu', 'dispose gpu', 'install gpu']);
    expect(onReady).toHaveBeenCalledTimes(2);
    expect(onReady.mock.lastCall?.[0]).toBe(ref.current);

    rendered.unmount();
    expect(env.liveCharts).toBe(0);
    expect(liveContexts()).toBe(0);
  });

  it('keeps the surviving chart working through prop changes', () => {
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[gpu()]} padding={10} />, { strict: true });
    log.length = 0;

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[gpu(), testPlugin('zoom', { log })]} padding={10} />);

    expect(log).toEqual(['install zoom']);
    expect(env.liveCharts).toBe(1);
  });
});

describe('unmounting', () => {
  it('disposes the chart: its plugins, its surfaces, its observer and its WebGL context; the ref becomes null', () => {
    const ref = createRef<ChartGLHandle>();
    const rendered = render(<ChartGL ref={ref} accessibleName="Loss" plugins={[gpu()]} />);
    const shadow = rendered.host.shadowRoot;
    expect(ref.current).not.toBeNull();

    rendered.unmount();

    expect(log).toEqual(['install gpu', 'dispose gpu']);
    expect(shadow?.childNodes).toHaveLength(0);
    expect(env.liveCharts).toBe(0);
    expect(liveContexts()).toBe(0);
    expect(ref.current).toBeNull();
    expect(env.frames.pending).toBe(0);
  });

  it('makes a retained handle throw CHART_DISPOSED in development builds', () => {
    let handle: ChartGLHandle | undefined;
    const rendered = render(<ChartGL accessibleName="Loss" onReady={(ready) => (handle = ready)} />);

    rendered.unmount();

    expect(() => handle?.update()).toThrowError(expect.objectContaining({ code: 'CHART_DISPOSED' }) as ChartGLError);
    expect(() => handle?.viewport.reset()).toThrowError(expect.objectContaining({ code: 'CHART_DISPOSED' }) as ChartGLError);
  });

  it('makes a retained handle do nothing in production builds', () => {
    inProduction();
    let handle: ChartGLHandle | undefined;
    const rendered = render(<ChartGL accessibleName="Loss" onReady={(ready) => (handle = ready)} />);

    rendered.unmount();

    expect(() => {
      handle?.update();
      handle?.resize();
      handle?.refreshTheme();
    }).not.toThrow();
    expect(env.frames.pending).toBe(0);
  });

  it('creates and disposes a full chart on every mount when toggled quickly, leaking nothing', () => {
    for (let round = 0; round < 10; round += 1) {
      render(<ChartGL accessibleName="Loss" plugins={[gpu()]} />).unmount();
    }

    expect(env.chartsCreated).toBe(10);
    expect(env.liveCharts).toBe(0);
    expect(liveContexts()).toBe(0);
    expect(log.filter((entry) => entry === 'install gpu')).toHaveLength(10);
    expect(log.filter((entry) => entry === 'dispose gpu')).toHaveLength(10);
  });
});

describe('the ref', () => {
  it('moves the handle to a new ref callback, giving the old one null', () => {
    const first = vi.fn();
    const second = vi.fn();
    const rendered = render(<ChartGL ref={first} accessibleName="Loss" />);
    const handle: unknown = first.mock.lastCall?.[0];
    expect(handle).not.toBeNull();

    rendered.rerender(<ChartGL ref={second} accessibleName="Loss" />);

    expect(first.mock.lastCall?.[0]).toBeNull();
    expect(second.mock.lastCall?.[0]).toBe(handle);
  });

  it('gives each mounted instance its own chart and handle', () => {
    const a = createRef<ChartGLHandle>();
    const b = createRef<ChartGLHandle>();

    render(<ChartGL ref={a} accessibleName="A" plugins={[gpu()]} />);
    render(<ChartGL ref={b} accessibleName="B" plugins={[gpu()]} />);

    expect(env.liveCharts).toBe(2);
    expect(liveContexts()).toBe(2);
    expect(a.current).not.toBe(b.current);
  });
});
