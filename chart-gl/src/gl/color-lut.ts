// Colour lookup textures (Architecture §7, gl/: "colormap LUTs"): a row of RGBA8 texels that
// shaders read a palette or a colormap from, so colour changes touch the texture and never the data.
import type { GpuDevice } from './gpu-device.js';
import { createTexture2D } from './resources.js';

/** A colour as LUT texels hold it: red, green, blue and alpha, each from 0 to 1, not premultiplied. */
export type LutColor = readonly [red: number, green: number, blue: number, alpha: number];

/** How many texels a colormap LUT samples its colormap at. */
export const COLORMAP_LUT_SIZE = 256;

function toByte(value: number): number {
  return Number.isFinite(value) ? Math.min(255, Math.max(0, Math.round(value * 255))) : 0;
}

/** The RGBA8 bytes of `colors`, four per colour, in order. */
export function lutBytes(colors: readonly LutColor[]): Uint8Array {
  const bytes = new Uint8Array(colors.length * 4);
  colors.forEach(([red, green, blue, alpha], index) => {
    bytes[index * 4] = toByte(red);
    bytes[index * 4 + 1] = toByte(green);
    bytes[index * 4 + 2] = toByte(blue);
    bytes[index * 4 + 3] = toByte(alpha);
  });
  return bytes;
}

/**
 * Allocates a `width` × 1 RGBA8 texture holding `bytes` (four per texel, `width` = `bytes.length / 4`),
 * registered with the device, with clamp-to-edge wrapping. The texture is left bound to
 * `TEXTURE_2D` on the active texture unit.
 *
 * @param filter - `gl.NEAREST` for a palette read by index with `texelFetch`; `gl.LINEAR` for a
 *   colormap read with `texture()`, which then blends neighbouring texels.
 * @throws ChartGLError `DATA_TOO_LARGE`, with nothing allocated, if `width` exceeds the
 *   device's maximum texture size or the GPU runs out of memory. `INVALID_DATA` if `bytes` is
 *   empty or not a whole number of texels.
 */
export function createColorLutTexture(device: GpuDevice, bytes: Uint8Array, filter: number): WebGLTexture {
  const { gl } = device;
  const width = bytes.length / 4;
  const texture = createTexture2D(device, { width, height: 1, internalFormat: gl.RGBA8, filter });
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  return texture;
}
