import { Component, createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testChartType, testPlugin, type LifecycleLog } from '../core/plugin-host.test-helpers.js';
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

// The console is reached through `globalThis`: the console lint rule, which keeps the library
// itself from writing to the console, flags any direct use.

let env: ReactTestEnvironment;
let log: LifecycleLog;

const x = new Float64Array([0, 1, 2]);
const y = new Float32Array([1, 2, 3]);

afterEach(resetReactTestEnvironment);

interface BoundaryProps {
  readonly children: ReactNode;
  readonly onCatch: (error: unknown) => void;
}

/** An error boundary, which React only offers as a class component. */
class Boundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onCatch(error);
  }

  override render(): ReactNode {
    return this.state.failed ? <p>failed</p> : this.props.children;
  }
}

/** Silences React's own report of errors that reach a boundary. */
function silenceReactErrorLogging(): void {
  vi.spyOn(globalThis.console, 'error').mockImplementation(() => {});
}

function gpu(name = 'gpu') {
  return testPlugin(name, { log, install: (ctx) => void ctx.requestGpu() });
}

function codeOf(error: unknown): string | undefined {
  return (error as Partial<ChartGLError> | undefined)?.code;
}

describe('misconfiguration', () => {
  beforeEach(() => {
    env = setUpReactTestEnvironment();
    log = [];
  });

  it('throws PLUGIN_NAME_CONFLICT to the nearest error boundary in development builds, leaving no chart', () => {
    silenceReactErrorLogging();
    const onCatch = vi.fn();

    render(
      <Boundary onCatch={onCatch}>
        <ChartGL accessibleName="Loss" plugins={[testPlugin('zoom'), testPlugin('zoom')]} />
      </Boundary>,
    );

    expect(onCatch).toHaveBeenCalledOnce();
    expect(codeOf(onCatch.mock.calls[0][0])).toBe('PLUGIN_NAME_CONFLICT');
    expect(env.liveCharts).toBe(0);
  });

  it('reports PLUGIN_NAME_CONFLICT through onError in production builds, and renders the rest', () => {
    inProduction();
    const onError = vi.fn();

    render(<ChartGL accessibleName="Loss" plugins={[testPlugin('zoom', { log }), testPlugin('zoom', { log })]} onError={onError} />);

    expect(codeOf(onError.mock.calls[0][0])).toBe('PLUGIN_NAME_CONFLICT');
    expect(log).toEqual(['install zoom']);
    expect(env.liveCharts).toBe(1);
  });

  it('throws a conflict introduced by a later plugins prop to the boundary in development builds', () => {
    silenceReactErrorLogging();
    const onCatch = vi.fn();
    const element = (plugins: ReturnType<typeof testPlugin>[]) => (
      <Boundary onCatch={onCatch}>
        <ChartGL accessibleName="Loss" plugins={plugins} />
      </Boundary>
    );
    const rendered = render(element([testPlugin('zoom')]));

    rendered.rerender(element([testPlugin('zoom'), testPlugin('zoom')]));

    expect(codeOf(onCatch.mock.calls[0][0])).toBe('PLUGIN_NAME_CONFLICT');
    expect(env.liveCharts).toBe(0);
  });

  it('throws invalid series data to the boundary in development builds, disposing the chart', () => {
    silenceReactErrorLogging();
    const onCatch = vi.fn();

    render(
      <Boundary onCatch={onCatch}>
        <ChartGL accessibleName="Loss" series={[{ id: 'a', data: { x: [0, 1], y: [1] } }]} />
      </Boundary>,
    );

    expect(codeOf(onCatch.mock.calls[0][0])).toBe('INVALID_DATA');
    expect(env.liveCharts).toBe(0);
  });

  it('reports invalid series data through onError in production builds, and adds the other series', () => {
    inProduction();
    const onError = vi.fn();
    const chartType = testChartType('line');

    render(
      <ChartGL
        accessibleName="Loss"
        plugins={[chartType]}
        series={[
          { id: 'bad', data: { x: [0, 1], y: [1] } },
          { id: 'a', data: { x, y } },
        ]}
        onError={onError}
      />,
    );

    expect(codeOf(onError.mock.calls[0][0])).toBe('INVALID_DATA');
    expect(chartType.contexts[0].listSeries().map((series) => series.id)).toEqual(['a']);
  });

  it('adds a series whose addition failed once a later render fixes it, in production builds', () => {
    inProduction();
    const onError = vi.fn();
    const chartType = testChartType('line');
    const element = (data: { x: number[]; y: number[] }) => (
      <ChartGL accessibleName="Loss" plugins={[chartType]} series={[{ id: 'a', data }]} onError={onError} />
    );
    const rendered = render(element({ x: [0, 1], y: [1] }));
    expect(chartType.contexts[0].listSeries()).toHaveLength(0);

    rendered.rerender(element({ x: [0, 1], y: [1, 2] }));

    expect(onError).toHaveBeenCalledOnce();
    expect(chartType.contexts[0].listSeries().map((series) => series.id)).toEqual(['a']);
  });

  it('reports a malformed series entry through onError in production builds', () => {
    inProduction();
    const onError = vi.fn();

    render(<ChartGL accessibleName="Loss" series={[null as never, { id: 'a', data: { x, y } }]} onError={onError} />);

    expect(codeOf(onError.mock.calls[0][0])).toBe('INVALID_DATA');
    expect(env.liveCharts).toBe(1);
  });

  it('reports a repeated series id once in production builds, not on every render', () => {
    inProduction();
    const onError = vi.fn();
    const element = () => (
      <ChartGL
        accessibleName="Loss"
        series={[
          { id: 'a', data: { x, y } },
          { id: 'a', data: { x, y } },
        ]}
        onError={onError}
      />
    );
    const rendered = render(element());

    rendered.rerender(element());
    rendered.rerender(element());

    expect(onError).toHaveBeenCalledOnce();
    expect(codeOf(onError.mock.calls[0][0])).toBe('INVALID_DATA');
  });

  it('throws an invalid option to the boundary in development builds', () => {
    silenceReactErrorLogging();
    const onCatch = vi.fn();
    const element = (padding: number) => (
      <Boundary onCatch={onCatch}>
        <ChartGL accessibleName="Loss" padding={padding} />
      </Boundary>
    );
    const rendered = render(element(10));

    rendered.rerender(element(-1));

    expect(codeOf(onCatch.mock.calls[0][0])).toBe('INVALID_DATA');
  });

  it('reports an invalid option through onError in production builds, at mount and later, without throwing', () => {
    inProduction();
    const onError = vi.fn();
    const ref = createRef<ChartGLHandle>();

    const failed = render(<ChartGL ref={ref} accessibleName="Loss" padding={-1} onError={onError} />);
    expect(codeOf(onError.mock.calls[0][0])).toBe('INVALID_DATA');
    expect(ref.current).toBeNull();
    expect(failed.host.childNodes).toHaveLength(0);

    const rendered = render(<ChartGL accessibleName="Loss" padding={10} onError={onError} />);
    rendered.rerender(<ChartGL accessibleName="Loss" padding={-1} onError={onError} />);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(env.liveCharts).toBe(1);
  });
});

describe('runtime errors', () => {
  beforeEach(() => {
    env = setUpReactTestEnvironment();
    log = [];
  });

  it('writes nothing to the console without onError in production builds', () => {
    inProduction();
    const consoleCalls = (['error', 'warn', 'log', 'info'] as const).map((method) => vi.spyOn(globalThis.console, method));
    const ref = createRef<ChartGLHandle>();
    render(<ChartGL ref={ref} accessibleName="Loss" plugins={[gpu()]} />);
    env.flush();

    env.webgl.contexts[0].loseContextExtension.loseContext();
    env.flush();

    for (const spy of consoleCalls) expect(spy).not.toHaveBeenCalled();
  });

  it('logs the error to the console without onError in development builds', () => {
    const consoleError = vi.spyOn(globalThis.console, 'error').mockImplementation(() => {});
    render(<ChartGL accessibleName="Loss" plugins={[gpu()]} />);

    env.webgl.contexts[0].loseContextExtension.loseContext();

    expect(consoleError).toHaveBeenCalledOnce();
    expect(codeOf(consoleError.mock.calls[0][0])).toBe('CONTEXT_LOST');
  });

  it('calls the latest onError', () => {
    const first = vi.fn();
    const second = vi.fn();
    const rendered = render(<ChartGL accessibleName="Loss" plugins={[gpu()]} onError={first} />);

    rendered.rerender(<ChartGL accessibleName="Loss" plugins={[gpu()]} onError={second} />);
    env.webgl.contexts[0].loseContextExtension.loseContext();

    expect(first).not.toHaveBeenCalled();
    expect(codeOf(second.mock.calls[0][0])).toBe('CONTEXT_LOST');
  });
});

describe('without WebGL2', () => {
  beforeEach(() => {
    env = setUpReactTestEnvironment({ available: false });
    log = [];
  });

  it('reports WEBGL2_UNAVAILABLE and shows the fallback inside the host, in place of the chart', () => {
    const onError = vi.fn();
    const onReady = vi.fn();
    const ref = createRef<ChartGLHandle>();

    const { host } = render(
      <ChartGL
        ref={ref}
        accessibleName="Loss"
        plugins={[gpu('line'), testPlugin('legend', { log, kind: 'decoration' })]}
        fallback={<p className="notice">WebGL2 is unavailable.</p>}
        onError={onError}
        onReady={onReady}
      />,
    );

    expect(onError).toHaveBeenCalledOnce();
    expect(codeOf(onError.mock.calls[0][0])).toBe('WEBGL2_UNAVAILABLE');
    const notice = host.querySelector('p.notice');
    expect(notice?.textContent).toBe('WebGL2 is unavailable.');
    // The chart's surfaces are gone; a slot projects the host's own content in their place.
    const slot = host.shadowRoot?.querySelector('slot');
    expect([...(host.shadowRoot?.children ?? [])]).toEqual([slot]);
    expect(slot?.assignedNodes()).toContain(notice);
    expect(env.liveCharts).toBe(0);
    // `line` failed to install, so only `legend` has anything to dispose.
    expect(log).toEqual(['install line', 'install legend', 'dispose legend']);
    expect(ref.current).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
  });

  it('leaves the host empty without a fallback', () => {
    const { host } = render(<ChartGL accessibleName="Loss" plugins={[gpu()]} onError={() => {}} />);

    expect(host.childNodes).toHaveLength(0);
    expect(host.shadowRoot?.querySelector('[part]')).toBeNull();
  });

  it('falls back when a plugin added later needs WebGL2, and forwards nothing more', () => {
    const onError = vi.fn();
    const ref = createRef<ChartGLHandle>();
    const element = (plugins: ReturnType<typeof testPlugin>[], padding: number) => (
      <ChartGL ref={ref} accessibleName="Loss" plugins={plugins} padding={padding} fallback={<p>No WebGL2</p>} onError={onError} />
    );
    const rendered = render(element([testPlugin('legend', { log, kind: 'decoration' })], 10));
    expect(ref.current).not.toBeNull();

    rendered.rerender(element([testPlugin('legend', { log, kind: 'decoration' }), gpu('line')], 10));

    expect(codeOf(onError.mock.calls[0][0])).toBe('WEBGL2_UNAVAILABLE');
    expect(rendered.host.textContent).toBe('No WebGL2');
    expect(env.liveCharts).toBe(0);
    expect(ref.current).toBeNull();

    log.length = 0;
    rendered.rerender(element([testPlugin('legend', { log, kind: 'decoration' })], 20));
    expect(log).toEqual([]);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('keeps showing the fallback through StrictMode without creating another chart', () => {
    const onError = vi.fn();

    const { host } = render(<ChartGL accessibleName="Loss" plugins={[gpu()]} fallback={<p>No WebGL2</p>} onError={onError} />, {
      strict: true,
    });

    expect(onError).toHaveBeenCalledOnce();
    expect(env.chartsCreated).toBe(1);
    expect(host.textContent).toBe('No WebGL2');
  });
});
