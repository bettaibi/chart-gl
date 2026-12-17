import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { createTexture2D } from '../gl/resources.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import { installFakeWebGL, type FakeGl, type FakeWebGLSetup } from './fake-webgl.test-helpers.js';
import type { ChartGLPlugin, PluginGpu } from './plugin-api.js';
import { gpuPlugin, markDraw, svgPlugin, testPlugin, type LifecycleLog } from './plugin-host.test-helpers.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** The shadow root's children, by class name (`style` for the style element). */
function surfaces(host: HTMLElement): string[] {
  return [...host.shadowRoot!.children].map((node) => node.getAttribute('class') ?? node.localName);
}

function errorsOf(chart: ChartCore): ChartGLError[] {
  const errors: ChartGLError[] = [];
  chart.on('error', (error) => errors.push(error));
  return errors;
}

/** A 400 × 300 host at pixel ratio 2 with the given plugins, after its first frame. */
function gpuChart(plugins: readonly ChartGLPlugin[], webglSetup: FakeWebGLSetup = {}, padding = 0) {
  const webgl = installFakeWebGL(webglSetup);
  const host = createHost(400, 300);
  const chart = new ChartCore(host.element, { pixelRatio: 2, padding, plugins });
  env.frames.flush();
  return { webgl, host, chart, fake: webgl.contexts[0] as FakeGl | undefined };
}

describe('GPU layer: lazy creation', () => {
  it('creates no canvas and no WebGL context for a chart whose plugins never ask for GPU access', () => {
    const { webgl, host, chart } = gpuChart([svgPlugin('grid'), svgPlugin('ticks')]);

    expect(host.element.shadowRoot!.querySelector('canvas')).toBeNull();
    expect(webgl.getContext).not.toHaveBeenCalled();
    expect(chart.gpu).toBeUndefined();
  });

  it('adds one canvas beneath the SVG overlay, the event surface and the HTML overlay when a plugin asks', () => {
    const { host, chart, fake } = gpuChart([gpuPlugin('line')]);

    expect(surfaces(host.element)).toEqual(['style', 'background', 'gpu-canvas', 'svg-overlay', 'event-surface', 'html-overlay']);
    expect(chart.gpu?.canvas).toBe(fake!.canvas);
    expect(host.element.shadowRoot!.querySelectorAll('canvas')).toHaveLength(1);
  });

  it('gives two GPU plugins the same WebGL2 context, with exactly one canvas, and a plugin the same access each time', () => {
    let first: PluginGpu | undefined;
    let second: PluginGpu | undefined;
    const area = gpuPlugin('area', {
      install: (gpu, ctx) => {
        first = gpu;
        second = ctx.requestGpu();
      },
    });
    const line = gpuPlugin('line');

    const { webgl, host } = gpuChart([area, line]);

    expect(line.granted[0].gl).toBe(area.granted[0].gl);
    expect(second).toBe(first);
    expect(webgl.getContext).toHaveBeenCalledTimes(1);
    expect(webgl.contexts).toHaveLength(1);
    expect(host.element.shadowRoot!.querySelectorAll('canvas')).toHaveLength(1);
  });

  it('creates the context when a GPU plugin is first added at runtime, and not before', () => {
    const grid = svgPlugin('grid');
    const { webgl, host, chart } = gpuChart([grid]);
    expect(webgl.getContext).not.toHaveBeenCalled();

    chart.reconcilePlugins([grid, gpuPlugin('line')]);

    expect(webgl.getContext).toHaveBeenCalledTimes(1);
    expect(host.element.shadowRoot!.querySelectorAll('canvas')).toHaveLength(1);
  });

  it('prepares the canvas at once for a plugin that first asks for GPU access while drawing', () => {
    let gpu: PluginGpu | undefined;
    const late = testPlugin('late', {
      install: (ctx) =>
        ctx.on('frame', () => {
          gpu ??= ctx.requestGpu();
          markDraw(gpu, 'late');
        }),
    });

    const { webgl } = gpuChart([late], {}, 10);
    const fake = webgl.contexts[0];

    expect(fake.canvas.width).toBe(800);
    const log = fake.log.filter((entry) => /^(clear|viewport|scissor|useProgram)\(/.test(entry));
    expect(log).toEqual(['clear(16384)', 'viewport(20, 20, 760, 560)', 'scissor(20, 20, 760, 560)', 'useProgram(late)']);
  });
});

describe('GPU layer: drawing surface', () => {
  it('sizes the backing store to the host size × the pixel ratio: 800 × 600 for 400 × 300 at ratio 2', () => {
    const { fake } = gpuChart([gpuPlugin('line')]);

    expect([fake!.canvas.width, fake!.canvas.height]).toEqual([800, 600]);
  });

  it('resizes the backing store on the frame after a host resize: 1000 × 600 for 500 × 300', () => {
    const { host, fake } = gpuChart([gpuPlugin('line')]);

    host.setSize(500, 300);
    env.resizeObservers[0].notify();
    expect(fake!.canvas.width).toBe(800);
    env.frames.flush();

    expect([fake!.canvas.width, fake!.canvas.height]).toEqual([1000, 600]);
  });

  it('resizes the backing store on the next frame when the pixel-ratio option changes', () => {
    const { chart, fake } = gpuChart([gpuPlugin('line')]);

    chart.setOptions({ pixelRatio: 1.5 });
    env.frames.flush();

    expect([fake!.canvas.width, fake!.canvas.height]).toEqual([600, 450]);
  });

  it('confines GPU drawing to the plot area: viewport and scissor box in device pixels, scissor test on, before plugins draw', () => {
    const line = gpuPlugin('line');
    const webgl = installFakeWebGL();
    const chart = new ChartCore(createHost(400, 300).element, {
      pixelRatio: 2,
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
      plugins: [line],
    });
    const fake = webgl.contexts[0];
    fake.log.length = 0;

    env.frames.flush();

    // Plot area: left 40, top 10, 340 × 260 CSS px. At ratio 2 in a 600-px-high canvas, from the
    // bottom left: x 80, y 600 − 540 = 60, 680 × 520.
    expect(line.granted[0].plotViewport).toEqual({ x: 80, y: 60, width: 680, height: 520 });
    const gl = fake.gl;
    expect(fake.log.filter((entry) => !entry.startsWith('clearColor'))).toEqual([
      `disable(${gl.SCISSOR_TEST})`,
      `clear(${gl.COLOR_BUFFER_BIT})`,
      'viewport(80, 60, 680, 520)',
      `enable(${gl.SCISSOR_TEST})`,
      'scissor(80, 60, 680, 520)',
      'useProgram(line)',
    ]);
    chart.dispose();
  });

  it('clears once per frame to the premultiplied background, before plugins draw in plugin order', () => {
    const webgl = installFakeWebGL();
    const chart = new ChartCore(createHost(400, 300).element, {
      background: '#ff000080',
      plugins: [gpuPlugin('area'), svgPlugin('grid'), gpuPlugin('line')],
    });
    const fake = webgl.contexts[0];
    fake.log.length = 0;

    env.frames.flush();
    chart.update();
    env.frames.flush();

    const draws = fake.log.filter((entry) => /^(clearColor|clear|useProgram)\(/.test(entry));
    const frame = ['clearColor(0.502, 0, 0, 0.502)', 'clear(16384)', 'useProgram(area)', 'useProgram(line)'];
    expect(draws).toEqual([...frame, ...frame]);
  });

  it('clears to transparent by default, and to a new background from the next frame', () => {
    const { chart, fake } = gpuChart([gpuPlugin('line')]);
    expect(fake!.entries('clearColor').at(-1)).toBe('clearColor(0, 0, 0, 0)');

    chart.setOptions({ background: 'rgb(0, 0, 255)' });
    env.frames.flush();

    expect(fake!.entries('clearColor').at(-1)).toBe('clearColor(0, 0, 1, 1)');
  });
});

describe('GPU layer: GPU access for plugins', () => {
  it('exposes the device limits the GPU reports', () => {
    const line = gpuPlugin('line');
    const { webgl } = gpuChart([line], { parameters: { [0x0d33]: 4096 } });

    expect(line.granted[0].limits).toMatchObject({ maxTextureSize: 4096, maxVertexAttribs: 16 });
    expect(webgl.contexts[0].entries('getParameter').length).toBeGreaterThan(0);
  });

  it("deletes a removed plugin's registered resources at once, and leaves other plugins' alone", () => {
    const owned: Record<string, object[]> = {};
    const allocating = (name: string) =>
      gpuPlugin(name, {
        install: (gpu) => {
          owned[name] = [gpu.register('buffer', gpu.gl.createBuffer()), gpu.register('texture', gpu.gl.createTexture())];
        },
      });
    const area = allocating('area');
    const { chart, fake } = gpuChart([area, allocating('line')]);

    chart.reconcilePlugins([area]);

    expect(fake!.deleted).toEqual(owned.line);
  });

  it('releases one registered resource on request, once, and reports whether it was registered', () => {
    const line = gpuPlugin('line');
    const { fake } = gpuChart([line]);
    const gpu = line.granted[0];
    const buffer = gpu.register('buffer', gpu.gl.createBuffer());

    expect(gpu.release(buffer)).toBe(true);
    expect(gpu.release(buffer)).toBe(false);
    expect(fake!.deleted).toEqual([buffer]);
  });

  it('reports DATA_TOO_LARGE for a texture beyond the maximum texture size, allocates nothing, and keeps rendering other plugins', () => {
    const grid = svgPlugin('grid');
    const heatmap = gpuPlugin('heatmap', {
      install: (gpu, ctx) => {
        try {
          createTexture2D(gpu, { width: 4096, height: 16, internalFormat: gpu.gl.RGBA8 });
        } catch (error) {
          ctx.reportError(error);
        }
      },
    });
    const webgl = installFakeWebGL({ parameters: { [0x0d33]: 2048 } });
    const chart = new ChartCore(createHost().element);
    const errors = errorsOf(chart);

    chart.reconcilePlugins([heatmap, grid]);
    env.frames.flush();

    expect(errors.map((error) => error.code)).toEqual(['DATA_TOO_LARGE']);
    expect(errors[0].message).toBe(
      'plugin "heatmap": a 4096 × 16 texture exceeds the GPU\'s maximum texture size of 2048 × 2048.',
    );
    expect(webgl.contexts[0].entries('createTexture')).toEqual([]);
    expect(webgl.contexts[0].entries('texStorage2D')).toEqual([]);
    expect(grid.frames).toHaveBeenCalledTimes(1);
  });

  it('turns a GPU out-of-memory error on allocation into DATA_TOO_LARGE, deleting the texture', () => {
    const errors: unknown[] = [];
    const line = gpuPlugin('line', {
      install: (gpu) => {
        (gpu.gl as unknown as { getError: () => number }).getError = () => gpu.gl.OUT_OF_MEMORY;
        try {
          createTexture2D(gpu, { width: 256, height: 2048, internalFormat: gpu.gl.RG32F });
        } catch (error) {
          errors.push(error);
        }
      },
    });

    const { fake } = gpuChart([line]);

    expect(errors).toEqual([expect.objectContaining({ code: 'DATA_TOO_LARGE' })]);
    expect(fake!.entries('deleteTexture')).toHaveLength(1);
  });
});

describe.each(['development', 'production'])('GPU layer: WebGL2 unavailable, %s build', (build) => {
  beforeEach(() => {
    if (build === 'production') vi.stubEnv('NODE_ENV', 'production');
  });

  it('reports WEBGL2_UNAVAILABLE once, skips the requesting plugin, installs the others, and stays active', () => {
    const log: LifecycleLog = [];
    const webgl = installFakeWebGL({ available: false });
    const { element } = createHost();
    const chart = new ChartCore(element);
    const errors = errorsOf(chart);

    chart.reconcilePlugins([testPlugin('zoom', { log }), gpuPlugin('line', { log }), testPlugin('grid', { log })]);
    env.frames.flush();

    expect(errors.map((error) => error.code)).toEqual(['WEBGL2_UNAVAILABLE']);
    expect(log).toEqual(['install zoom', 'install line', 'install grid']);
    expect(chart.plugin('line')).toBeUndefined();
    expect(element.shadowRoot!.querySelector('[data-plugin="line"]')).toBeNull();
    expect(element.shadowRoot!.querySelector('canvas')).toBeNull();
    expect(chart.state).toBe('active');
    expect(webgl.getContext).toHaveBeenCalledTimes(1);
  });

  it('never tries again: a later GPU plugin fails with the same error, which is not reported twice', () => {
    const webgl = installFakeWebGL({ available: false });
    const chart = new ChartCore(createHost().element);
    const errors = errorsOf(chart);
    const thrown: unknown[] = [];
    const probing = (name: string) =>
      testPlugin(name, {
        install: (ctx) => {
          try {
            ctx.requestGpu();
          } catch (error) {
            thrown.push(error);
            throw error;
          }
        },
      });

    chart.reconcilePlugins([probing('line')]);
    chart.reconcilePlugins([probing('area')]);

    expect(webgl.getContext).toHaveBeenCalledTimes(1);
    expect(thrown).toHaveLength(2);
    expect(thrown[1]).toBe(thrown[0]);
    expect(errors).toEqual([thrown[0]]);
    expect(chart.plugin('area')).toBeUndefined();
  });

  it('reports it even when the requesting plugin catches the error and installs without the GPU', () => {
    installFakeWebGL({ available: false });
    const chart = new ChartCore(createHost().element);
    const errors = errorsOf(chart);
    const tolerant = testPlugin('line', {
      install: (ctx) => {
        try {
          ctx.requestGpu();
        } catch {
          // draws nothing
        }
      },
    });

    chart.reconcilePlugins([tolerant]);

    expect(errors.map((error) => error.code)).toEqual(['WEBGL2_UNAVAILABLE']);
    expect(chart.layers.svgOverlay.querySelector('[data-plugin="line"]')).not.toBeNull();
  });

  it('treats a getContext that throws as WebGL2 being unavailable', () => {
    installFakeWebGL({ throws: true });
    const chart = new ChartCore(createHost().element);
    const errors = errorsOf(chart);

    chart.reconcilePlugins([gpuPlugin('line')]);

    expect(errors.map((error) => error.code)).toEqual(['WEBGL2_UNAVAILABLE']);
    expect(chart.state).toBe('active');
  });
});

describe('GPU layer: dispose', () => {
  it('disposes plugins first, then deletes what is still registered, removes the canvas, shrinks it to 0 × 0 and releases the context', () => {
    const dispose = vi.fn();
    let buffer: WebGLBuffer | undefined;
    const line = gpuPlugin('line', {
      install: (gpu) => {
        buffer = gpu.register('buffer', gpu.gl.createBuffer());
        return { dispose };
      },
    });
    const { host, chart, fake } = gpuChart([line]);
    const { canvas, loseContextExtension } = fake!;
    const removeCanvas = vi.spyOn(canvas, 'remove');
    const lost = vi.fn();
    chart.on('contextlost', lost);

    chart.dispose();

    const order = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0];
    expect(order(dispose)).toBeLessThan(order(fake!.fn('deleteBuffer')));
    expect(order(fake!.fn('deleteBuffer'))).toBeLessThan(order(removeCanvas));
    expect(order(removeCanvas)).toBeLessThan(order(loseContextExtension.loseContext));
    expect(fake!.deleted).toEqual([buffer]);
    expect(host.element.shadowRoot!.querySelector('canvas')).toBeNull();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    expect(lost).not.toHaveBeenCalled();
    expect(chart.state).toBe('disposed');
  });

  it('removes its context-loss listeners from the canvas', () => {
    const signals = new Map<string, AbortSignal | undefined>();
    const listen = HTMLCanvasElement.prototype.addEventListener;
    vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener').mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      signals.set(type, typeof options === 'object' ? options.signal : undefined);
      listen.call(this, type, listener, options);
    });
    const { chart } = gpuChart([gpuPlugin('line')]);
    expect([...signals.keys()]).toEqual(['webglcontextlost', 'webglcontextrestored']);
    expect([...signals.values()].map((signal) => signal?.aborted)).toEqual([false, false]);

    chart.dispose();

    expect([...signals.values()].map((signal) => signal?.aborted)).toEqual([true, true]);
  });

  it('lets a plugin release its own resources in its dispose(), and deletes the rest after it', () => {
    let buffer: WebGLBuffer | undefined;
    let texture: WebGLTexture | undefined;
    const line = gpuPlugin('line', {
      install: (gpu) => {
        buffer = gpu.register('buffer', gpu.gl.createBuffer());
        texture = gpu.register('texture', gpu.gl.createTexture());
        return { dispose: () => void gpu.release(buffer!) };
      },
    });
    const { chart, fake } = gpuChart([line]);

    chart.dispose();

    expect(fake!.deleted).toEqual([buffer, texture]);
  });

  it('makes no WebGL call when disposing a chart that never created a context', () => {
    const { webgl, chart } = gpuChart([svgPlugin('grid')]);

    chart.dispose();

    expect(webgl.getContext).not.toHaveBeenCalled();
    expect(webgl.contexts).toEqual([]);
  });

  it('refuses GPU access first asked for while the chart is being disposed', () => {
    const thrown: unknown[] = [];
    const late = testPlugin('late', {
      install: (ctx) => ({
        dispose: () => {
          try {
            ctx.requestGpu();
          } catch (error) {
            thrown.push(error);
          }
        },
      }),
    });
    const { webgl, chart } = gpuChart([late]);

    chart.dispose();

    expect(thrown).toEqual([expect.objectContaining({ code: 'CHART_DISPOSED' })]);
    expect(webgl.getContext).not.toHaveBeenCalled();
  });
});
