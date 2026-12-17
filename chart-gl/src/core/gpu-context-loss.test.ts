import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import type { ReadonlyColumnsStore } from '../data/columns-store.js';
import { LinkedWebGLProgram } from '../gl/program.js';
import type { ChartCoreInit } from './chart-core.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import { installFakeWebGL, SHADER_ERROR_LOG, SHADER_SYNTAX_ERROR } from './fake-webgl.test-helpers.js';
import type { ChartGLPlugin, PluginGpu } from './plugin-api.js';
import { gpuPlugin, svgPlugin, testPlugin } from './plugin-host.test-helpers.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/**
 * A 400 × 300 GPU chart at pixel ratio 1 holding a 3-point series `loss`, after its first frame.
 * `events` records the context events and errors, with the chart's state when each was emitted.
 */
function lossChart(plugins: readonly ChartGLPlugin[], options: ChartCoreInit = {}) {
  const webgl = installFakeWebGL();
  const host = createHost(400, 300);
  const chart = new ChartCore(host.element, { pixelRatio: 1, padding: 0, ...options, plugins });
  const events: string[] = [];
  const errors: ChartGLError[] = [];
  chart.on('contextlost', () => events.push(`contextlost (${chart.state})`));
  chart.on('contextrestored', () => events.push(`contextrestored (${chart.state})`));
  chart.on('error', (error) => {
    errors.push(error);
    events.push(`error ${error.code} (${chart.state})`);
  });
  chart.addSeries({ id: 'loss', data: { x: [0, 1, 2], y: [5, 6, 7] } });
  env.frames.flush();
  const fake = webgl.contexts[0];
  return {
    webgl,
    host,
    chart,
    fake,
    events,
    errors,
    lose: () => fake.loseContextExtension.loseContext(),
    restore: () => fake.loseContextExtension.restoreContext(),
  };
}

function points(count: number, from: number) {
  return { x: Float64Array.from({ length: count }, (_, index) => from + index), y: new Float32Array(count) };
}

describe('GPU layer: context loss', () => {
  it('enters context-lost, emits contextlost and then reports CONTEXT_LOST, keeping the context restorable', () => {
    const { chart, fake, events, lose } = lossChart([gpuPlugin('line')]);
    const prevented = vi.fn((event: Event) => event.defaultPrevented);
    fake.canvas.addEventListener('webglcontextlost', prevented);

    lose();

    expect(chart.state).toBe('context-lost');
    expect(events).toEqual(['contextlost (context-lost)', 'error CONTEXT_LOST (context-lost)']);
    expect(prevented).toHaveReturnedWith(true);
  });

  it('keeps data operations, update() and non-GPU plugins working while lost, and makes no WebGL call in a frame', () => {
    const grid = svgPlugin('grid');
    const line = gpuPlugin('line');
    const { chart, fake, lose } = lossChart([line, grid]);
    lose();
    fake.log.length = 0;
    grid.frames.mockClear();

    expect(() => {
      chart.series('loss').append(points(1000, 3));
      chart.series('loss').prepend(points(2, -2));
      chart.series('loss').trimHead(1);
      chart.series('loss').setStyle({ color: 'red', visible: true });
      chart.update();
    }).not.toThrow();
    env.frames.flush();

    expect((chart.getSeries('loss')!.store as ReadonlyColumnsStore).length).toBe(1004);
    expect(grid.frames).toHaveBeenCalledTimes(1);
    expect(fake.log).toEqual([]);
    expect(line.granted[0].contextLost).toBe(true);
  });

  it('keeps an SVG decoration following the viewport while lost', () => {
    const seen: unknown[] = [];
    const axis = testPlugin('axis', { kind: 'decoration', install: (ctx) => ctx.on('viewport', (state) => seen.push(state)) });
    const { chart, lose } = lossChart([gpuPlugin('line'), axis]);
    lose();
    seen.length = 0;

    chart.viewport.request({ x: [0.5, 1.5], userInteraction: true });
    env.frames.flush();

    expect(seen).toEqual([expect.objectContaining({ x: expect.objectContaining({ domain: [0.5, 1.5] }) })]);
  });

  it('runs every restore hook once, then becomes active, emits contextrestored and redraws with the data appended during the loss', () => {
    const rebuilt: string[] = [];
    const drawn: number[] = [];
    const rebuilding = (name: string) =>
      gpuPlugin(name, {
        install: (gpu, ctx) => {
          gpu.onRestore(() => {
            const store = ctx.getSeries('loss')?.store as ReadonlyColumnsStore | undefined;
            rebuilt.push(`${name} rebuilt ${store?.length} points (${gpu.contextLost ? 'lost' : 'usable'})`);
          });
        },
        draw: (gpu) => {
          if (!gpu.contextLost) drawn.push(gpu.plotViewport.width);
        },
      });
    const { chart, events, lose, restore } = lossChart([rebuilding('area'), rebuilding('line')]);
    chart.on('contextrestored', () => events.push(`hooks: ${rebuilt.length}`));
    lose();
    chart.series('loss').append(points(1000, 3));
    env.frames.flush();
    events.length = 0;
    drawn.length = 0;

    restore();

    expect(rebuilt).toEqual(['area rebuilt 1003 points (usable)', 'line rebuilt 1003 points (usable)']);
    expect(events).toEqual(['contextrestored (active)', 'hooks: 2']);
    expect(chart.state).toBe('active');
    expect(env.frames.pending).toBe(1);
    env.frames.flush();
    expect(drawn).toEqual([400, 400]);
  });

  it('stays context-lost, with no retry and no further error, when the context is never restored', () => {
    const { chart, errors, lose } = lossChart([gpuPlugin('line')]);
    lose();

    for (let frame = 0; frame < 5; frame++) {
      chart.update();
      env.frames.flush();
    }

    expect(chart.state).toBe('context-lost');
    expect(errors.map((error) => error.code)).toEqual(['CONTEXT_LOST']);
  });

  it('reports a throwing restore hook, naming the plugin, and still runs the others', () => {
    const ran: string[] = [];
    const failing = gpuPlugin('area', {
      install: (gpu) => {
        gpu.onRestore(() => {
          throw new Error('shader source missing');
        });
        gpu.onRestore(() => ran.push('area second hook'));
      },
    });
    const line = gpuPlugin('line', { install: (gpu) => gpu.onRestore(() => ran.push('line hook')) });
    const { chart, errors, lose, restore } = lossChart([failing, line]);
    lose();

    restore();

    expect(ran).toEqual(['area second hook', 'line hook']);
    expect(errors.map((error) => [error.code, error.message])).toEqual([
      ['CONTEXT_LOST', expect.any(String)],
      ['PLUGIN_FAILED', 'plugin "area": a restore hook threw.'],
    ]);
    expect(chart.state).toBe('active');
  });

  it('forgets the resources of the lost context, and registers and deletes the rebuilt ones', () => {
    let buffer: WebGLBuffer | undefined;
    const line = gpuPlugin('line', {
      install: (gpu) => {
        const allocate = () => (buffer = gpu.register('buffer', gpu.gl.createBuffer()));
        allocate();
        gpu.onRestore(allocate);
      },
    });
    const { chart, fake, lose, restore } = lossChart([line]);
    const before = buffer!;
    lose();
    expect(line.granted[0].release(before)).toBe(false);
    restore();
    const after = buffer!;

    expect(line.granted[0].release(before)).toBe(false);
    chart.dispose();
    expect(fake.deleted).toEqual([after]);
  });

  it('forgets what was registered during the loss too, once the context is restored', () => {
    const line = gpuPlugin('line');
    const { chart, fake, lose, restore } = lossChart([line]);
    const gpu = line.granted[0];
    lose();
    const dead = gpu.register('texture', gpu.gl.createTexture());

    restore();

    expect(gpu.release(dead)).toBe(false);
    chart.dispose();
    expect(fake.deleted).toEqual([]);
  });

  it('resizes the backing store on restore after the pixel ratio changed during the loss', () => {
    const { chart, fake, lose, restore } = lossChart([gpuPlugin('line')]);
    lose();
    chart.setOptions({ pixelRatio: 2 });
    env.frames.flush();
    expect(fake.canvas.width).toBe(400);

    restore();

    expect([fake.canvas.width, fake.canvas.height]).toEqual([800, 600]);
  });

  it('lets a plugin installed during the loss request GPU access, and rebuilds it on restore', () => {
    const rebuilt = vi.fn();
    const { chart, lose, restore } = lossChart([gpuPlugin('line')]);
    lose();
    const late = gpuPlugin('area', { install: (gpu) => gpu.onRestore(rebuilt) });

    chart.reconcilePlugins([gpuPlugin('line'), late]);
    expect(late.granted[0].contextLost).toBe(true);
    restore();

    expect(rebuilt).toHaveBeenCalledTimes(1);
    expect(late.granted[0].contextLost).toBe(false);
  });

  it('handles a loss and a restore that both happen between two frames', () => {
    const { chart, events, fake, lose, restore } = lossChart([gpuPlugin('line')]);
    fake.log.length = 0;

    lose();
    restore();
    env.frames.flush();

    expect(chart.state).toBe('active');
    expect(events).toEqual(['contextlost (context-lost)', 'error CONTEXT_LOST (context-lost)', 'contextrestored (active)']);
    expect(fake.entries('useProgram')).toEqual(['useProgram(line)']);
  });

  it('completes dispose while lost without throwing, deleting nothing and not releasing the context again', () => {
    const line = gpuPlugin('line', { install: (gpu) => void gpu.register('buffer', gpu.gl.createBuffer()) });
    const { chart, fake, lose } = lossChart([line]);
    lose();
    fake.loseContextExtension.loseContext.mockClear();

    expect(() => chart.dispose()).not.toThrow();

    expect(chart.state).toBe('disposed');
    expect(fake.deleted).toEqual([]);
    expect(fake.loseContextExtension.loseContext).not.toHaveBeenCalled();
    expect(fake.canvas.isConnected).toBe(false);
  });
});

describe('GPU layer: debugWebGL', () => {
  it('reports a shader that fails to compile as WEBGL_ERROR carrying its log, skipping the plugin in a development build too', () => {
    const broken = gpuPlugin('line', {
      install: (gpu) => {
        new LinkedWebGLProgram(gpu, `void main() { ${SHADER_SYNTAX_ERROR} }`, 'void main() {}').link();
      },
    });
    const { chart, errors, webgl } = lossChart([], { debugWebGL: true });

    chart.reconcilePlugins([broken]);

    expect(errors.map((error) => error.code)).toEqual(['WEBGL_ERROR']);
    expect(errors[0].message).toBe(`plugin "line": the vertex shader failed to compile: ${SHADER_ERROR_LOG}`);
    expect(chart.plugin('line')).toBeUndefined();
    expect(webgl.contexts[0].deleted.map((object) => object.label)).toEqual(['shader#2', 'program#1']);
  });

  it('builds and links a program without status checks when off', () => {
    let gpu: PluginGpu | undefined;
    const line = gpuPlugin('line', {
      install: (access) => {
        gpu = access;
        new LinkedWebGLProgram(access, `void main() { ${SHADER_SYNTAX_ERROR} }`, 'void main() {}').link();
      },
    });
    const { errors, fake } = lossChart([line]);

    expect(gpu?.debug).toBe(false);
    expect(errors).toEqual([]);
    expect(fake.entries('getShaderParameter')).toEqual([]);
    expect(fake.entries('getProgramParameter')).toEqual([]);
  });

  it('reads gl.getError() after each frame, after the plugins drew, and reports a run of failing frames once', () => {
    const { chart, errors, fake } = lossChart([gpuPlugin('line')], { debugWebGL: true });
    const gl = fake.gl;
    fake.log.length = 0;

    const frame = () => {
      chart.update();
      env.frames.flush();
    };
    fake.queueErrors(gl.INVALID_OPERATION, gl.INVALID_VALUE);
    frame();
    fake.queueErrors(gl.INVALID_OPERATION);
    frame();
    frame();
    fake.queueErrors(gl.INVALID_ENUM);
    frame();

    expect(fake.log.indexOf('useProgram(line)')).toBeLessThan(fake.log.indexOf('getError()'));
    expect(errors.map((error) => error.message)).toEqual([
      'chart: WebGL reported INVALID_OPERATION, INVALID_VALUE during a frame: a GPU plugin made an invalid WebGL call.',
      'chart: WebGL reported INVALID_ENUM during a frame: a GPU plugin made an invalid WebGL call.',
    ]);
    expect(errors.every((error) => error.code === 'WEBGL_ERROR')).toBe(true);
  });

  it('makes no getError call in a frame when off, and starts when turned on', () => {
    const { chart, fake } = lossChart([gpuPlugin('line')]);
    chart.update();
    env.frames.flush();
    expect(fake.entries('getError')).toEqual([]);

    chart.setOptions({ debugWebGL: true });
    env.frames.flush();

    expect(fake.entries('getError')).toEqual(['getError()']);
  });

  it('writes nothing to the console when off, in a production build', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const console = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(globalThis.console, method).mockImplementation(() => {}),
    );
    const { chart, lose, restore } = lossChart([gpuPlugin('line'), gpuPlugin('area')]);

    chart.update();
    env.frames.flush();
    lose();
    restore();
    env.frames.flush();
    chart.dispose();

    for (const spy of console) expect(spy).not.toHaveBeenCalled();
  });

  it('rejects a value that is not a boolean with INVALID_DATA', () => {
    installFakeWebGL();
    const host = createHost();

    expect(() => new ChartCore(host.element, { debugWebGL: 'yes' as unknown as boolean })).toThrow(
      expect.objectContaining({ code: 'INVALID_DATA' }),
    );
    const chart = new ChartCore(host.element);
    expect(() => chart.setOptions({ debugWebGL: 1 as unknown as boolean })).toThrow(
      expect.objectContaining({ code: 'INVALID_DATA' }),
    );
    expect(chart.debugWebGL).toBe(false);
  });
});
