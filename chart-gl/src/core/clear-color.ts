/**
 * A colour as WebGL takes it: red, green, blue and alpha, each from 0 to 1. Unless a description
 * says otherwise, the colour channels are not premultiplied by alpha.
 */
export type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

/** Fully transparent: the clear colour when the background can't be read. */
export const TRANSPARENT: Rgba = Object.freeze([0, 0, 0, 0]);

/**
 * Multiplies the colour channels by alpha, as a context with `premultipliedAlpha: true` (the
 * default) expects its clear colour.
 */
export function premultiply([red, green, blue, opacity]: Rgba): Rgba {
  return [red * opacity, green * opacity, blue * opacity, opacity];
}
