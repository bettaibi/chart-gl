// The program the area renderer draws with, and an empty vertex array: every vertex is computed
// from `gl_VertexID`.
import type { PluginGpu } from '../../core/plugin-api.js';
import { LinkedWebGLProgram } from '../../gl/program.js';
import { AREA_FRAGMENT_SOURCE, AREA_VERTEX_SOURCE } from './gl-area-shaders.js';

/** The area program's uniforms. */
export interface AreaLocations {
  readonly uModelScale: WebGLUniformLocation | null;
  readonly uModelTranslate: WebGLUniformLocation | null;
  readonly uProjectionScale: WebGLUniformLocation | null;
  readonly uColor: WebGLUniformLocation | null;
}

/** Everything the renderer allocates once per chart, rebuilt after a context restore. */
export interface AreaProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: AreaLocations;
  readonly vertexArray: WebGLVertexArrayObject;
}

/**
 * Compiles and links the program and creates the vertex array, all registered with the plugin's
 * GPU access. Points the data sampler at texture unit 0, where the renderer binds segments. Leaves
 * no program in use.
 *
 * @throws ChartGLError `WEBGL_ERROR` as {@link LinkedWebGLProgram} does.
 */
export function createAreaProgram(gpu: PluginGpu): AreaProgram {
  const { gl } = gpu;
  const program = new LinkedWebGLProgram(gpu, AREA_VERTEX_SOURCE, AREA_FRAGMENT_SOURCE);
  try {
    program.link();
    const locations: AreaLocations = {
      uModelScale: program.getUniformLocation('uModelScale'),
      uModelTranslate: program.getUniformLocation('uModelTranslate'),
      uProjectionScale: program.getUniformLocation('uProjectionScale'),
      uColor: program.getUniformLocation('uColor'),
    };
    program.use();
    gl.uniform1i(program.getUniformLocation('uDataPoints'), 0);
    gl.useProgram(null);
    const vertexArray = gpu.register('vertex-array', gl.createVertexArray());
    return { program, locations, vertexArray };
  } catch (error) {
    gl.useProgram(null);
    gpu.release(program.program);
    throw error;
  }
}

/** Deletes what {@link createAreaProgram} allocated. */
export function releaseAreaProgram(gpu: PluginGpu, program: AreaProgram): void {
  gpu.release(program.program.program);
  gpu.release(program.vertexArray);
}
