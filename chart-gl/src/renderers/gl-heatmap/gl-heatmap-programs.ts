// The program the heatmap renderer draws with, and an empty vertex array: every vertex is computed
// from `gl_VertexID`.
import type { PluginGpu } from '../../core/plugin-api.js';
import { LinkedWebGLProgram } from '../../gl/program.js';
import { HEATMAP_FRAGMENT_SOURCE, HEATMAP_VERTEX_SOURCE } from './gl-heatmap-shaders.js';

/** The texture units the heatmap program samples. */
export const MATRIX_UNIT = 0;
export const COLORMAP_UNIT = 1;

/** The heatmap program's uniforms. */
export interface HeatmapLocations {
  readonly uBounds: WebGLUniformLocation | null;
  readonly uView: WebGLUniformLocation | null;
  readonly uSize: WebGLUniformLocation | null;
  readonly uRowSign: WebGLUniformLocation | null;
  readonly uValueMap: WebGLUniformLocation | null;
  readonly uLutSize: WebGLUniformLocation | null;
  readonly uOpacity: WebGLUniformLocation | null;
}

/** Everything the renderer allocates once per chart, rebuilt after a context restore. */
export interface HeatmapProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: HeatmapLocations;
  readonly vertexArray: WebGLVertexArrayObject;
}

/**
 * Compiles and links the program and creates the vertex array, all registered with the plugin's
 * GPU access. Points the samplers at their texture units. Leaves no program in use.
 *
 * @throws ChartGLError `WEBGL_ERROR` as {@link LinkedWebGLProgram} does.
 */
export function createHeatmapProgram(gpu: PluginGpu): HeatmapProgram {
  const { gl } = gpu;
  const program = new LinkedWebGLProgram(gpu, HEATMAP_VERTEX_SOURCE, HEATMAP_FRAGMENT_SOURCE);
  try {
    program.link();
    const locate = (name: keyof HeatmapLocations) => program.getUniformLocation(name);
    const locations: HeatmapLocations = {
      uBounds: locate('uBounds'),
      uView: locate('uView'),
      uSize: locate('uSize'),
      uRowSign: locate('uRowSign'),
      uValueMap: locate('uValueMap'),
      uLutSize: locate('uLutSize'),
      uOpacity: locate('uOpacity'),
    };
    program.use();
    gl.uniform1i(program.getUniformLocation('uMatrix'), MATRIX_UNIT);
    gl.uniform1i(program.getUniformLocation('uColormap'), COLORMAP_UNIT);
    gl.useProgram(null);
    const vertexArray = gpu.register('vertex-array', gl.createVertexArray());
    return { program, locations, vertexArray };
  } catch (error) {
    gl.useProgram(null);
    gpu.release(program.program);
    throw error;
  }
}

/** Deletes what {@link createHeatmapProgram} allocated. */
export function releaseHeatmapProgram(gpu: PluginGpu, program: HeatmapProgram): void {
  gpu.release(program.program.program);
  gpu.release(program.vertexArray);
}
