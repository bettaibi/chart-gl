// Texture and buffer creation with the size checks Architecture §11 asks for: sizes are checked
// against the device limits before anything is allocated, and an allocation the GPU rejects for
// lack of memory fails with DATA_TOO_LARGE instead of leaving a silently empty resource.
import { ChartGLError } from '../data/chart-gl-error.js';
import { glErrorName, type GpuDevice } from './gpu-device.js';

/** How to allocate a 2D texture with {@link createTexture2D}. */
export interface Texture2DOptions {
  /** Width in texels: an integer from 1 to `limits.maxTextureSize`. */
  readonly width: number;
  /** Height in texels: an integer from 1 to `limits.maxTextureSize`. */
  readonly height: number;
  /** A sized internal format, such as `gl.RG32F` or `gl.RGBA8`. */
  readonly internalFormat: number;
  /**
   * Minification and magnification filter.
   *
   * @defaultValue `gl.NEAREST`, which float textures read with `texelFetch` need.
   */
  readonly filter?: number;
  /**
   * Wrap mode on both axes.
   *
   * @defaultValue `gl.CLAMP_TO_EDGE`.
   */
  readonly wrap?: number;
}

function tooLarge(device: GpuDevice, problem: string): ChartGLError {
  return new ChartGLError('DATA_TOO_LARGE', `${device.label}: ${problem}`);
}

/**
 * Checks that a `width` × `height` texture fits the device, before allocating it.
 *
 * @throws {@link ChartGLError} `DATA_TOO_LARGE` if either side exceeds `limits.maxTextureSize`.
 *   `INVALID_DATA` if either side isn't an integer of 1 or more.
 */
export function checkTextureSize(device: GpuDevice, width: number, height: number): void {
  for (const [side, value] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (!Number.isInteger(value) || value < 1) {
      throw new ChartGLError('INVALID_DATA', `${device.label}: a texture ${side} must be an integer of 1 or more.`);
    }
  }
  const { maxTextureSize } = device.limits;
  if (width > maxTextureSize || height > maxTextureSize) {
    throw tooLarge(
      device,
      `a ${width} × ${height} texture exceeds the GPU's maximum texture size of ${maxTextureSize} × ${maxTextureSize}.`,
    );
  }
}

/**
 * Checks what the GPU made of the allocation just made. Reads `gl.getError()`, which waits for the
 * GPU, so it runs once per allocation and never per frame.
 *
 * @throws {@link ChartGLError} `DATA_TOO_LARGE` if the GPU ran out of memory. `WEBGL_ERROR` for
 *   another error, in debug mode only: outside debug mode WebGL errors aren't checked.
 */
function checkAllocation(device: GpuDevice, what: string): void {
  const { gl } = device;
  if (gl.isContextLost()) return;
  const error = gl.getError();
  if (error === gl.NO_ERROR || error === gl.CONTEXT_LOST_WEBGL) return;
  if (error === gl.OUT_OF_MEMORY) throw tooLarge(device, `the GPU ran out of memory allocating ${what}.`);
  if (device.debug) {
    throw new ChartGLError('WEBGL_ERROR', `${device.label}: WebGL reported ${glErrorName(error)} allocating ${what}.`);
  }
}

/**
 * Allocates an immutable 2D texture with `texStorage2D`, one mip level, and registers it with the
 * chart. The texture is left bound to `TEXTURE_2D` on the active texture unit; upload into it with
 * `texSubImage2D`.
 *
 * @throws {@link ChartGLError} `DATA_TOO_LARGE`, with nothing allocated, if it exceeds the maximum
 *   texture size or the GPU runs out of memory. `INVALID_DATA` for a size that isn't a positive
 *   integer.
 */
export function createTexture2D(device: GpuDevice, options: Texture2DOptions): WebGLTexture {
  const { width, height, internalFormat } = options;
  checkTextureSize(device, width, height);
  const { gl } = device;
  const filter = options.filter ?? gl.NEAREST;
  const wrap = options.wrap ?? gl.CLAMP_TO_EDGE;

  const texture = device.register('texture', gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  try {
    checkAllocation(device, `a ${width} × ${height} texture`);
  } catch (error) {
    device.release(texture);
    throw error;
  }
  return texture;
}

/**
 * Creates a buffer, allocates it with `bufferData` and registers it with the chart. The buffer is
 * left bound to `target`.
 *
 * @param target - Such as `gl.ARRAY_BUFFER` or `gl.UNIFORM_BUFFER`.
 * @param sizeOrData - A size in bytes, allocated uninitialised, or the data to upload.
 * @param usage - Such as `gl.STATIC_DRAW` or `gl.DYNAMIC_DRAW`.
 * @throws {@link ChartGLError} `DATA_TOO_LARGE`, with nothing allocated, if the GPU runs out of
 *   memory.
 */
export function createBuffer(
  device: GpuDevice,
  target: number,
  sizeOrData: number | AllowSharedBufferSource,
  usage: number,
): WebGLBuffer {
  const { gl } = device;
  const buffer = device.register('buffer', gl.createBuffer());
  gl.bindBuffer(target, buffer);
  if (typeof sizeOrData === 'number') gl.bufferData(target, sizeOrData, usage);
  else gl.bufferData(target, sizeOrData, usage);
  try {
    const bytes = typeof sizeOrData === 'number' ? sizeOrData : sizeOrData.byteLength;
    checkAllocation(device, `a ${bytes}-byte buffer`);
  } catch (error) {
    device.release(buffer);
    throw error;
  }
  return buffer;
}
