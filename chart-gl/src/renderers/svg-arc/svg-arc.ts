// The svg-arc renderer (FEAT-028; Architecture §8, AD-007): annular sectors drawn as SVG paths
// with d3-shape's `arc`, for low-cardinality polar marks such as pie and donut slices. New code:
// time-chart has no arc renderer. It never touches WebGL, so a chart drawing only with it holds no
// WebGL context. Colours are set through CSSOM, never as markup (Architecture §11).
import { arc as d3Arc } from 'd3-shape';
import { select, type Selection } from 'd3-selection';

/** One sector to draw, as {@link SvgArcRenderer.draw} takes it. */
export interface SvgArc {
  /**
   * Identifies the arc across draws, so a redraw moves its path rather than replacing it, such as
   * a slice's record index. Unique within one draw.
   */
  readonly key: string;
  /** Where the arc starts, in radians clockwise from 12 o'clock, as d3-shape measures angles. */
  readonly startAngle: number;
  /** Where the arc ends, in radians clockwise from 12 o'clock. */
  readonly endAngle: number;
  /**
   * The gap the arc gives up on its two sides together, in radians, as d3-shape's `pie` computes
   * it: d3-shape's `arc` keeps the gap's width constant along the radius.
   *
   * @defaultValue `0`.
   */
  readonly padAngle?: number;
  /** The arc's fill: any CSS colour. Set through CSSOM, so a string that isn't a colour is ignored. */
  readonly color: string;
}

/** Where and how large the arcs of one draw are, in CSS pixels of the chart's SVG overlay. */
export interface SvgArcGeometry {
  /** The centre's horizontal position: for a centred chart, the plot area's left plus half its width. */
  readonly centerX: number;
  /** The centre's vertical position. */
  readonly centerY: number;
  /** The inner radius: 0 for pie slices, more for a ring. At least 0, at most `outerRadius`. */
  readonly innerRadius: number;
  /** The outer radius. At least 0. */
  readonly outerRadius: number;
  /**
   * The radius of the arcs' rounded corners, as d3-shape's `arc.cornerRadius` takes it: capped
   * at half the ring's thickness, and less on arcs too thin for it.
   *
   * @defaultValue `0`: square corners.
   */
  readonly cornerRadius?: number;
}

/** Options for {@link createSvgArcRenderer}. */
export interface SvgArcRendererOptions {
  /**
   * A class name for the renderer's group element, so a chart type can tell its groups apart and
   * host CSS can target them. Set as an attribute, never parsed as markup.
   *
   * @defaultValue `'svg-arcs'`.
   */
  readonly className?: string;
}

/** An SVG arc renderer, from {@link createSvgArcRenderer}. */
export interface SvgArcRenderer {
  /** The group the arcs are drawn in, inside the parent given to {@link createSvgArcRenderer}. */
  readonly group: SVGGElement;
  /**
   * Draws `arcs` around the geometry's centre, replacing what the last call drew. Paths are kept
   * per {@link SvgArc.key}, so a redraw only changes their attributes. Arcs without width, and
   * arcs or a geometry with a value that isn't finite, draw nothing, so no path ever has NaN in it.
   * A geometry with an outer radius of 0 draws nothing. Does nothing after {@link SvgArcRenderer.dispose}.
   */
  draw(arcs: readonly SvgArc[], geometry: SvgArcGeometry): void;
  /** Removes every arc, keeping the group for the next draw. */
  clear(): void;
  /** Removes the group and every arc in it. Idempotent. */
  dispose(): void;
}

/** Whether every one of `values` is a finite number. */
function allFinite(...values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

/** Whether an arc can be drawn: finite angles and padding, and some width. */
function isDrawable(arc: SvgArc): boolean {
  return allFinite(arc.startAngle, arc.endAngle, arc.padAngle ?? 0) && arc.endAngle !== arc.startAngle;
}

/** Whether a geometry can be drawn: finite, with an outer radius above 0. */
function isDrawableGeometry(geometry: SvgArcGeometry): boolean {
  const { centerX, centerY, innerRadius, outerRadius, cornerRadius = 0 } = geometry;
  return allFinite(centerX, centerY, innerRadius, outerRadius, cornerRadius) && outerRadius > 0;
}

/**
 * Creates an SVG arc renderer: annular sectors, such as pie or donut slices, drawn as `<path>`
 * elements with d3-shape's `arc`, in a group it appends to `parent`. A building block for custom
 * chart types, usually polar ones: pass `ctx.svgGroup` as the parent, lay the arcs out (for
 * example with d3-shape's `pie`), and call {@link SvgArcRenderer.draw} from your `frame` listener.
 *
 * Angles are in radians, clockwise from 12 o'clock, as d3-shape measures them. Positions and radii
 * are in CSS pixels of the chart's SVG overlay, which covers the whole chart: add
 * `ctx.layout.plotArea.left` and `top` to plot-area positions. Each arc's fill is set through
 * CSSOM. The renderer creates no WebGL context, adds no listeners, and the paths it draws ignore
 * pointer events, as the SVG overlay does: hit-test by geometry in your chart type's `hitTest`.
 *
 * Call {@link SvgArcRenderer.dispose} from your plugin's `dispose()`. The plugin's SVG group is
 * removed with everything in it when the plugin is disposed anyway.
 *
 * @param parent - The element to draw in, typically the plugin's `ctx.svgGroup`.
 * @param options - See {@link SvgArcRendererOptions}.
 *
 * @example
 * ```ts
 * const renderer = createSvgArcRenderer(ctx.svgGroup);
 * ctx.on('frame', () => {
 *   const { left, top, width, height } = ctx.layout.plotArea;
 *   renderer.draw(
 *     [
 *       { key: 'a', startAngle: 0, endAngle: Math.PI, color: 'steelblue' },
 *       { key: 'b', startAngle: Math.PI, endAngle: 2 * Math.PI, color: 'orange' },
 *     ],
 *     { centerX: left + width / 2, centerY: top + height / 2, innerRadius: 0, outerRadius: Math.min(width, height) / 2 },
 *   );
 * });
 * ```
 */
export function createSvgArcRenderer(parent: SVGGElement, options: SvgArcRendererOptions = {}): SvgArcRenderer {
  const root: Selection<SVGGElement, unknown, null, undefined> = select(parent)
    .append('g')
    .attr('class', options.className ?? 'svg-arcs');
  const group = root.node()!;
  const path = d3Arc<SvgArc>()
    .startAngle((arc) => arc.startAngle)
    .endAngle((arc) => arc.endAngle)
    .padAngle((arc) => arc.padAngle ?? 0);
  let disposed = false;

  const join = (arcs: readonly SvgArc[]) =>
    root
      .selectAll<SVGPathElement, SvgArc>('path')
      .data(arcs, (arc) => arc.key)
      .join('path');

  return {
    group,

    draw(arcs, geometry) {
      if (disposed) return;
      if (!isDrawableGeometry(geometry)) {
        join([]);
        return;
      }
      const { centerX, centerY, outerRadius, cornerRadius = 0 } = geometry;
      const innerRadius = Math.min(Math.max(geometry.innerRadius, 0), outerRadius);
      path
        .innerRadius(innerRadius)
        .outerRadius(outerRadius)
        .cornerRadius(Math.max(cornerRadius, 0));
      root.attr('transform', `translate(${centerX},${centerY})`);
      join(arcs.filter(isDrawable))
        .attr('d', (arc) => path(arc))
        // CSSOM, never a style string (Architecture §11).
        .style('fill', (arc) => arc.color);
    },

    clear() {
      if (!disposed) join([]);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      root.remove();
    },
  };
}
