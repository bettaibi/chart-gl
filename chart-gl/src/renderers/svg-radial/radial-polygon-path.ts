// A closed polygon through one point per spoke, as SVG path data. It's the path d3-shape's
// `lineRadial().curve(curveLinearClosed)` draws, character for character, written out so the radar
// chart doesn't bundle d3-shape: bundlers can't tree-shake d3's single-file builds, and this is
// the only d3-shape feature svg-radial uses.

/** d3-path's default precision for shapes: 3 digits after the decimal point. */
const PRECISION = 1000;

const rounded = (value: number) => Math.round(value * PRECISION) / PRECISION;

/**
 * The path through `radii[i]` on the spoke at `angles[i]`, closed back to its first point.
 *
 * @param angles - Each point's angle, in radians clockwise from 12 o'clock, as d3-shape measures
 *   angles.
 * @param radii - Each point's distance from the centre, in pixels. One point per radius.
 * @returns The path data, or `null` with no point, as d3-shape returns, which removes a `d`
 *   attribute.
 */
export function radialPolygonPath(angles: readonly number[], radii: readonly number[]): string | null {
  if (radii.length === 0) return null;
  let path = '';
  for (let index = 0; index < radii.length; index++) {
    const angle = angles[index];
    const radius = radii[index];
    path += `${index === 0 ? 'M' : 'L'}${rounded(radius * Math.sin(angle))},${rounded(radius * -Math.cos(angle))}`;
  }
  return `${path}Z`;
}
