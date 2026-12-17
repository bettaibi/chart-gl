// The program the rectangle renderer draws with, and an empty vertex array: every vertex is
// computed from `gl_VertexID` and `gl_InstanceID`.
import type { PluginGpu } from '../../core/plugin-api.js';
import { LinkedWebGLProgram } from '../../gl/program.js';
import { RECT_FRAGMENT_SOURCE, RECT_VERTEX_SOURCE } from './gl-rect-shaders.js';

/** The rectangle program's uniforms. */
export interface RectLocations {
  readonly uModelScale: WebGLUniformLocation | null;
  readonly uModelTranslate: WebGLUniformLocation | null;
  readonly uProjectionScale: WebGLUniformLocation | null;
  readonly uFirst: WebGLUniformLocation | null;
  readonly uXEdges: WebGLUniformLocation | null;
  readonly uMinWidth: WebGLUniformLocation | null;
  readonly uColor: WebGLUniformLocation | null;
}

/** Everything the renderer allocates once per chart, rebuilt after a context restore. */
export interface RectProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: RectLocations;
  readonly vertexArray: WebGLVertexArrayObject;
}

/**
 * Compiles and links the program and creates the vertex array, all registered with the plugin's
 * GPU access. Points the data sampler at texture unit 0, where the renderer binds segments. Leaves
 * no program in use.
 *
 * @throws ChartGLError `WEBGL_ERROR` as {@link LinkedWebGLProgram} does.
 */
export function createRectProgram(gpu: PluginGpu): RectProgram {
  const { gl } = gpu;
  const program = new LinkedWebGLProgram(gpu, RECT_VERTEX_SOURCE, RECT_FRAGMENT_SOURCE);
  try {
    program.link();
    const locations: RectLocations = {
      uModelScale: program.getUniformLocation('uModelScale'),
      uModelTranslate: program.getUniformLocation('uModelTranslate'),
      uProjectionScale: program.getUniformLocation('uProjectionScale'),
      uFirst: program.getUniformLocation('uFirst'),
      uXEdges: program.getUniformLocation('uXEdges'),
      uMinWidth: program.getUniformLocation('uMinWidth'),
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

/** Deletes what {@link createRectProgram} allocated. */
export function releaseRectProgram(gpu: PluginGpu, program: RectProgram): void {
  gpu.release(program.program.program);
  gpu.release(program.vertexArray);
}
