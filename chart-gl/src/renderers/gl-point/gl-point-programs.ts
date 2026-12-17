// The program the point renderer draws with, and an empty vertex array: every vertex is computed
// from `gl_VertexID` and `gl_InstanceID`.
import type { PluginGpu } from '../../core/plugin-api.js';
import { LinkedWebGLProgram } from '../../gl/program.js';
import { POINT_FRAGMENT_SOURCE, POINT_VERTEX_SOURCE } from './gl-point-shaders.js';

/** The texture units the point program samples. */
export const DATA_UNIT = 0;
export const COLOR_LUT_UNIT = 1;
export const CATEGORY_MASK_UNIT = 2;
export const SELECTION_UNIT = 3;
export const EXTRA_UNIT = 4;

/** The point program's uniforms. */
export interface PointLocations {
  readonly uModelScale: WebGLUniformLocation | null;
  readonly uModelTranslate: WebGLUniformLocation | null;
  readonly uProjectionScale: WebGLUniformLocation | null;
  readonly uFirst: WebGLUniformLocation | null;
  readonly uColorMode: WebGLUniformLocation | null;
  readonly uColorSource: WebGLUniformLocation | null;
  readonly uLutSize: WebGLUniformLocation | null;
  readonly uMaskSize: WebGLUniformLocation | null;
  readonly uColorMap: WebGLUniformLocation | null;
  readonly uSizeMode: WebGLUniformLocation | null;
  readonly uSizeMap: WebGLUniformLocation | null;
  readonly uSize: WebGLUniformLocation | null;
  readonly uPixel: WebGLUniformLocation | null;
  readonly uColor: WebGLUniformLocation | null;
  readonly uOpacity: WebGLUniformLocation | null;
  readonly uSelectionMode: WebGLUniformLocation | null;
  readonly uDimOpacity: WebGLUniformLocation | null;
}

/** Everything the renderer allocates once per chart, rebuilt after a context restore. */
export interface PointProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: PointLocations;
  readonly vertexArray: WebGLVertexArrayObject;
}

/**
 * Compiles and links the program and creates the vertex array, all registered with the plugin's
 * GPU access. Points the samplers at their texture units. Leaves no program in use.
 *
 * @throws ChartGLError `WEBGL_ERROR` as {@link LinkedWebGLProgram} does.
 */
export function createPointProgram(gpu: PluginGpu): PointProgram {
  const { gl } = gpu;
  const program = new LinkedWebGLProgram(gpu, POINT_VERTEX_SOURCE, POINT_FRAGMENT_SOURCE);
  try {
    program.link();
    const locate = (name: keyof PointLocations) => program.getUniformLocation(name);
    const locations: PointLocations = {
      uModelScale: locate('uModelScale'),
      uModelTranslate: locate('uModelTranslate'),
      uProjectionScale: locate('uProjectionScale'),
      uFirst: locate('uFirst'),
      uColorMode: locate('uColorMode'),
      uColorSource: locate('uColorSource'),
      uLutSize: locate('uLutSize'),
      uMaskSize: locate('uMaskSize'),
      uColorMap: locate('uColorMap'),
      uSizeMode: locate('uSizeMode'),
      uSizeMap: locate('uSizeMap'),
      uSize: locate('uSize'),
      uPixel: locate('uPixel'),
      uColor: locate('uColor'),
      uOpacity: locate('uOpacity'),
      uSelectionMode: locate('uSelectionMode'),
      uDimOpacity: locate('uDimOpacity'),
    };
    program.use();
    gl.uniform1i(program.getUniformLocation('uDataPoints'), DATA_UNIT);
    gl.uniform1i(program.getUniformLocation('uColorLut'), COLOR_LUT_UNIT);
    gl.uniform1i(program.getUniformLocation('uCategoryMask'), CATEGORY_MASK_UNIT);
    gl.uniform1i(program.getUniformLocation('uSelectionMask'), SELECTION_UNIT);
    gl.uniform1i(program.getUniformLocation('uExtraPoints'), EXTRA_UNIT);
    gl.useProgram(null);
    const vertexArray = gpu.register('vertex-array', gl.createVertexArray());
    return { program, locations, vertexArray };
  } catch (error) {
    gl.useProgram(null);
    gpu.release(program.program);
    throw error;
  }
}

/** Deletes what {@link createPointProgram} allocated. */
export function releasePointProgram(gpu: PluginGpu, program: PointProgram): void {
  gpu.release(program.program.program);
  gpu.release(program.vertexArray);
}
