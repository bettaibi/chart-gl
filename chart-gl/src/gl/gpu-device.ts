// What the gl/ helpers work against: a WebGL2 context plus the chart's resource registry and its
// `debugWebGL` flag. The core implements it per plugin (`PluginGpu` in core/plugin-api), so the
// helpers stay free of core imports (Architecture §7).

/**
 * The GPU objects a plugin can register with its chart, by kind. The kind decides how the chart
 * deletes the object: `buffer` with `deleteBuffer`, `texture` with `deleteTexture`, and so on.
 */
export interface GpuResourceMap {
  readonly buffer: WebGLBuffer;
  readonly texture: WebGLTexture;
  readonly program: WebGLProgram;
  readonly shader: WebGLShader;
  readonly 'vertex-array': WebGLVertexArrayObject;
  readonly framebuffer: WebGLFramebuffer;
  readonly renderbuffer: WebGLRenderbuffer;
  readonly sampler: WebGLSampler;
  readonly query: WebGLQuery;
  readonly 'transform-feedback': WebGLTransformFeedback;
}

/** The kind of a registered GPU object. See {@link GpuResourceMap}. */
export type GpuResourceKind = keyof GpuResourceMap;

/**
 * The device limits renderers check sizes against before they allocate (Architecture §11). Each
 * is the value the GPU reports, never below the minimum WebGL2 guarantees.
 */
export interface GpuLimits {
  /** The largest width or height of a 2D texture, in texels. At least 2048. */
  readonly maxTextureSize: number;
  /** The largest width, height or depth of a 3D texture, in texels. At least 256. */
  readonly max3DTextureSize: number;
  /** The most layers a 2D array texture can have. At least 256. */
  readonly maxArrayTextureLayers: number;
  /** The largest width or height of a renderbuffer, in pixels. At least 2048. */
  readonly maxRenderbufferSize: number;
  /** The most textures a fragment shader can sample at once. At least 16. */
  readonly maxTextureImageUnits: number;
  /** The most vertex attributes a vertex shader can have. At least 16. */
  readonly maxVertexAttribs: number;
}

/**
 * What the gl helpers need to allocate on a chart's GPU: the context, the limits, the
 * `debugWebGL` flag and the chart's resource registry. A plugin's `PluginGpu` is one.
 */
export interface GpuDevice {
  /** The chart's WebGL2 context. */
  readonly gl: WebGL2RenderingContext;
  /** The device limits. See {@link GpuLimits}. */
  readonly limits: GpuLimits;
  /**
   * Whether the chart's `debugWebGL` option is on: shader compile and link status are then
   * checked, with the log, on every program the helpers build.
   */
  readonly debug: boolean;
  /**
   * Names the owner of what's allocated in error messages, such as `plugin "line"`. Never
   * contains data values.
   */
  readonly label: string;
  /**
   * Registers a GPU object, so the chart deletes it when its owner goes away. Returns the object.
   */
  register<K extends GpuResourceKind>(kind: K, resource: GpuResourceMap[K]): GpuResourceMap[K];
  /**
   * Deletes a registered GPU object now and forgets it.
   *
   * @returns Whether it was registered.
   */
  release(resource: GpuResourceMap[GpuResourceKind]): boolean;
}

/** The minimums WebGL2 guarantees, used where the GPU reports nothing, as a lost context does. */
const MINIMUM_LIMITS: GpuLimits = Object.freeze({
  maxTextureSize: 2048,
  max3DTextureSize: 256,
  maxArrayTextureLayers: 256,
  maxRenderbufferSize: 2048,
  maxTextureImageUnits: 16,
  maxVertexAttribs: 16,
});

/**
 * Reads the device limits from `gl`. A limit the context doesn't report, such as on a lost
 * context, takes the WebGL2 minimum.
 */
export function queryGpuLimits(gl: WebGL2RenderingContext): GpuLimits {
  const read = (parameter: number, minimum: number): number => {
    const value: unknown = gl.getParameter(parameter);
    return typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : minimum;
  };
  return Object.freeze({
    maxTextureSize: read(gl.MAX_TEXTURE_SIZE, MINIMUM_LIMITS.maxTextureSize),
    max3DTextureSize: read(gl.MAX_3D_TEXTURE_SIZE, MINIMUM_LIMITS.max3DTextureSize),
    maxArrayTextureLayers: read(gl.MAX_ARRAY_TEXTURE_LAYERS, MINIMUM_LIMITS.maxArrayTextureLayers),
    maxRenderbufferSize: read(gl.MAX_RENDERBUFFER_SIZE, MINIMUM_LIMITS.maxRenderbufferSize),
    maxTextureImageUnits: read(gl.MAX_TEXTURE_IMAGE_UNITS, MINIMUM_LIMITS.maxTextureImageUnits),
    maxVertexAttribs: read(gl.MAX_VERTEX_ATTRIBS, MINIMUM_LIMITS.maxVertexAttribs),
  });
}

/** Deletes a GPU object of `kind` with the matching `gl.delete*` call. */
export function deleteGpuResource(gl: WebGL2RenderingContext, kind: GpuResourceKind, resource: object): void {
  switch (kind) {
    case 'buffer':
      gl.deleteBuffer(resource as WebGLBuffer);
      break;
    case 'texture':
      gl.deleteTexture(resource as WebGLTexture);
      break;
    case 'program':
      gl.deleteProgram(resource as WebGLProgram);
      break;
    case 'shader':
      gl.deleteShader(resource as WebGLShader);
      break;
    case 'vertex-array':
      gl.deleteVertexArray(resource as WebGLVertexArrayObject);
      break;
    case 'framebuffer':
      gl.deleteFramebuffer(resource as WebGLFramebuffer);
      break;
    case 'renderbuffer':
      gl.deleteRenderbuffer(resource as WebGLRenderbuffer);
      break;
    case 'sampler':
      gl.deleteSampler(resource as WebGLSampler);
      break;
    case 'query':
      gl.deleteQuery(resource as WebGLQuery);
      break;
    case 'transform-feedback':
      gl.deleteTransformFeedback(resource as WebGLTransformFeedback);
      break;
  }
}

const ERROR_NAMES: Readonly<Record<number, string>> = {
  0x0500: 'INVALID_ENUM',
  0x0501: 'INVALID_VALUE',
  0x0502: 'INVALID_OPERATION',
  0x0505: 'OUT_OF_MEMORY',
  0x0506: 'INVALID_FRAMEBUFFER_OPERATION',
  0x9242: 'CONTEXT_LOST_WEBGL',
};

/** The name of a `gl.getError()` code, such as `INVALID_OPERATION`, or its hex value if unknown. */
export function glErrorName(code: number): string {
  return ERROR_NAMES[code] ?? `0x${code.toString(16)}`;
}
