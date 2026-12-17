// Shader and program helpers: time-chart's `plugins/webGLUtils.ts`, kept (Architecture §7). Changes
// from it:
// - they take a GpuDevice instead of `(gl, debug)`, so programs are registered with the chart and
//   failures name their owner;
// - failures throw ChartGLError('WEBGL_ERROR') carrying the shader or program log, instead of a
//   plain Error;
// - shaders are deleted once the program is linked, instead of living as long as the context;
// - nothing throws because the context is lost: WebGL calls on a lost context do nothing, and the
//   owner's restore hook builds the program again (FEAT-007).
import { ChartGLError } from '../data/chart-gl-error.js';
import type { GpuDevice } from './gpu-device.js';

function shaderName(gl: WebGL2RenderingContext, type: number): string {
  if (type === gl.VERTEX_SHADER) return 'vertex shader';
  if (type === gl.FRAGMENT_SHADER) return 'fragment shader';
  return `shader of type 0x${type.toString(16)}`;
}

function webglError(device: GpuDevice, problem: string): ChartGLError {
  return new ChartGLError('WEBGL_ERROR', `${device.label}: ${problem}`);
}

/**
 * Creates and compiles one shader. With `device.debug` on, its compile status is checked, and a
 * failure deletes the shader and throws.
 *
 * @param type - `gl.VERTEX_SHADER` or `gl.FRAGMENT_SHADER`.
 * @param source - GLSL ES 3.00 source: a fixed string, never built from data (Architecture §11).
 * @returns The shader, or `null` if the context is lost.
 * @throws {@link ChartGLError} `WEBGL_ERROR` if the shader can't be created, or, in debug mode,
 *   doesn't compile. The message carries the shader log.
 */
export function createShader(device: GpuDevice, type: number, source: string): WebGLShader | null {
  const { gl } = device;
  const shader = gl.createShader(type);
  if (shader === null) {
    if (gl.isContextLost()) return null;
    throw webglError(device, `could not create a ${shaderName(gl, type)}.`);
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (device.debug && gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader)?.trim() || 'no log.';
    gl.deleteShader(shader);
    throw webglError(device, `the ${shaderName(gl, type)} failed to compile: ${log}`);
  }
  return shader;
}

/**
 * A shader program built from a vertex and a fragment shader. Construct it, then call
 * {@link LinkedWebGLProgram.link} once, after binding attribute locations if needed. The program
 * is registered with the chart, so it's deleted when its owner goes away.
 *
 * @example
 * ```ts
 * const program = new LinkedWebGLProgram(gpu, VERTEX_SOURCE, FRAGMENT_SOURCE);
 * program.link();
 * const uColor = program.getUniformLocation('uColor');
 * program.use();
 * gpu.gl.uniform4fv(uColor, color);
 * ```
 */
export class LinkedWebGLProgram {
  /** The WebGL program. */
  readonly program: WebGLProgram;
  readonly #device: GpuDevice;
  #shaders: WebGLShader[] = [];

  /**
   * Creates the program and compiles and attaches both shaders.
   *
   * @throws {@link ChartGLError} `WEBGL_ERROR` if a shader can't be created, or, in debug mode,
   *   doesn't compile. Nothing stays allocated then.
   */
  constructor(device: GpuDevice, vertexSource: string, fragmentSource: string) {
    const { gl } = device;
    this.#device = device;
    this.program = device.register('program', gl.createProgram());
    try {
      for (const [type, source] of [
        [gl.VERTEX_SHADER, vertexSource],
        [gl.FRAGMENT_SHADER, fragmentSource],
      ] as const) {
        const shader = createShader(device, type, source);
        if (shader === null) continue;
        this.#shaders.push(shader);
        gl.attachShader(this.program, shader);
      }
    } catch (error) {
      this.#deleteShaders();
      device.release(this.program);
      throw error;
    }
  }

  /**
   * Links the program, then deletes its shaders, which it no longer needs. With `debug` on, the
   * link status is checked, and a failure deletes the program and throws.
   *
   * @throws {@link ChartGLError} `WEBGL_ERROR`, in debug mode, if the program doesn't link. The
   *   message carries the program log.
   */
  link(): void {
    const device = this.#device;
    const { gl } = device;
    gl.linkProgram(this.program);
    if (device.debug && gl.getProgramParameter(this.program, gl.LINK_STATUS) !== true && !gl.isContextLost()) {
      const log = gl.getProgramInfoLog(this.program)?.trim() || 'no log.';
      this.#deleteShaders();
      device.release(this.program);
      throw webglError(device, `the program failed to link: ${log}`);
    }
    this.#deleteShaders();
  }

  /**
   * The location of an active uniform.
   *
   * @returns The location, or `null` if the context is lost. Passing `null` to `gl.uniform*` does
   *   nothing.
   * @throws {@link ChartGLError} `WEBGL_ERROR` if the linked program has no active uniform of this
   *   name, which is a bug in the shader or the caller.
   */
  getUniformLocation(name: string): WebGLUniformLocation | null {
    const { gl } = this.#device;
    const location = gl.getUniformLocation(this.program, name);
    if (location === null && !gl.isContextLost()) {
      throw webglError(this.#device, `the program has no active uniform ${JSON.stringify(name)}.`);
    }
    return location;
  }

  /** Makes this the current program. */
  use(): void {
    this.#device.gl.useProgram(this.program);
  }

  #deleteShaders(): void {
    const { gl } = this.#device;
    for (const shader of this.#shaders) {
      gl.detachShader(this.program, shader);
      gl.deleteShader(shader);
    }
    this.#shaders = [];
  }
}
