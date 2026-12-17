// The two programs the line renderer draws with, and the state they share: an empty vertex array,
// since every vertex is computed from `gl_VertexID`.
import type { PluginGpu } from '../../core/plugin-api.js';
import { LinkedWebGLProgram } from '../../gl/program.js';
import {
  LINE_FRAGMENT_SOURCE,
  NATIVE_VERTEX_SOURCE,
  THICK_LINE_VERTEX_SOURCE,
} from './gl-line-shaders.js';

/** The uniforms both programs have. */
export interface CommonLocations {
  readonly uModelScale: WebGLUniformLocation | null;
  readonly uModelTranslate: WebGLUniformLocation | null;
  readonly uProjectionScale: WebGLUniformLocation | null;
  readonly uColor: WebGLUniformLocation | null;
}

/** The thick-line program: `line` and `step`. */
export interface ThickLineProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: CommonLocations & {
    readonly uLineType: WebGLUniformLocation | null;
    readonly uStepLocation: WebGLUniformLocation | null;
    readonly uLineWidth: WebGLUniformLocation | null;
  };
}

/** The native program: `native-line` and `native-point`. */
export interface NativeProgram {
  readonly program: LinkedWebGLProgram;
  readonly locations: CommonLocations & { readonly uPointSize: WebGLUniformLocation | null };
}

/** Everything the renderer allocates once per chart, rebuilt after a context restore. */
export interface LinePrograms {
  readonly thick: ThickLineProgram;
  readonly native: NativeProgram;
  readonly vertexArray: WebGLVertexArrayObject;
}

function commonLocations(program: LinkedWebGLProgram): CommonLocations {
  return {
    uModelScale: program.getUniformLocation('uModelScale'),
    uModelTranslate: program.getUniformLocation('uModelTranslate'),
    uProjectionScale: program.getUniformLocation('uProjectionScale'),
    uColor: program.getUniformLocation('uColor'),
  };
}

/** Points the program's data sampler at texture unit 0, where the renderer binds segments. */
function bindSamplerToUnitZero(gpu: PluginGpu, program: LinkedWebGLProgram): void {
  program.use();
  gpu.gl.uniform1i(program.getUniformLocation('uDataPoints'), 0);
}

/**
 * Compiles and links both programs and creates the vertex array, all registered with the plugin's
 * GPU access. Leaves no program in use.
 *
 * @throws ChartGLError `WEBGL_ERROR` as {@link LinkedWebGLProgram} does.
 */
export function createLinePrograms(gpu: PluginGpu): LinePrograms {
  const { gl } = gpu;
  const created: LinkedWebGLProgram[] = [];
  try {
    const thickProgram = new LinkedWebGLProgram(gpu, THICK_LINE_VERTEX_SOURCE, LINE_FRAGMENT_SOURCE);
    created.push(thickProgram);
    thickProgram.link();
    const thick: ThickLineProgram = {
      program: thickProgram,
      locations: {
        ...commonLocations(thickProgram),
        uLineType: thickProgram.getUniformLocation('uLineType'),
        uStepLocation: thickProgram.getUniformLocation('uStepLocation'),
        uLineWidth: thickProgram.getUniformLocation('uLineWidth'),
      },
    };
    bindSamplerToUnitZero(gpu, thickProgram);

    const nativeProgram = new LinkedWebGLProgram(gpu, NATIVE_VERTEX_SOURCE, LINE_FRAGMENT_SOURCE);
    created.push(nativeProgram);
    nativeProgram.link();
    const native: NativeProgram = {
      program: nativeProgram,
      locations: { ...commonLocations(nativeProgram), uPointSize: nativeProgram.getUniformLocation('uPointSize') },
    };
    bindSamplerToUnitZero(gpu, nativeProgram);
    gl.useProgram(null);

    const vertexArray = gpu.register('vertex-array', gl.createVertexArray());
    return { thick, native, vertexArray };
  } catch (error) {
    gl.useProgram(null);
    for (const program of created) gpu.release(program.program);
    throw error;
  }
}

/** Deletes what {@link createLinePrograms} allocated. */
export function releaseLinePrograms(gpu: PluginGpu, programs: LinePrograms): void {
  gpu.release(programs.thick.program.program);
  gpu.release(programs.native.program.program);
  gpu.release(programs.vertexArray);
}
