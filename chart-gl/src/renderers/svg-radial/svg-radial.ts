// The svg-radial renderer (FEAT-029; Architecture §8, AD-007): a radial grid of spokes and
// concentric rings, the spokes' labels, the rings' value labels, and closed polygons through one
// value per spoke, drawn in SVG with d3-selection. It's what the radar chart draws with, and a
// building block for other polar chart types. New code: time-chart has no radial renderer. It
// never touches WebGL or a canvas, and measures its labels with the SVG text it draws. Colours are
// set through CSSOM and text through `textContent`, never as markup (Architecture §11).
import { select, type Selection } from 'd3-selection';

import { radialPolygonPath } from './radial-polygon-path.js';

/** Where a {@link SvgRadialRenderer} may draw, in CSS pixels of the chart's SVG overlay. */
export interface SvgRadialBounds {
  /** The left edge: for a chart type, `ctx.layout.plotArea.left`. */
  readonly left: number;
  /** The top edge: for a chart type, `ctx.layout.plotArea.top`. */
  readonly top: number;
  /** The width. */
  readonly width: number;
  /** The height. */
  readonly height: number;
}

/** One closed polygon through a value on each spoke, as {@link SvgRadialScene.polygons} takes it. */
export interface SvgRadialPolygon {
  /**
   * Identifies the polygon across draws, so a redraw changes its path rather than replacing it,
   * such as a series id. Unique within one draw.
   */
  readonly key: string;
  /**
   * The polygon's distance from the centre on each spoke, in the order of
   * {@link SvgRadialScene.angles}, as a fraction of the radius: 0 at the centre, 1 on the outermost
   * ring. A value that is negative or isn't finite, or a missing one, is drawn at the centre.
   * Values above 1 are drawn beyond the outermost ring.
   */
  readonly values: readonly number[];
  /** The stroke, and the fill at {@link SvgRadialPolygon.fillOpacity}: any CSS colour, set through CSSOM. */
  readonly color: string;
  /**
   * The fill's opacity, from 0 to 1, multiplied with the colour's own alpha.
   *
   * @defaultValue `0.4`.
   */
  readonly fillOpacity?: number;
}

/** A label for one ring, as {@link SvgRadialScene.ringLabels} takes it. */
export interface SvgRadialRingLabel {
  /** The ring's distance from the centre, as a fraction of the radius, as in {@link SvgRadialScene.rings}. */
  readonly value: number;
  /** The text to show. Set as `textContent`, never parsed as markup. */
  readonly text: string;
}

/** Colours and font of a {@link SvgRadialScene}. */
export interface SvgRadialStyle {
  /** The spokes' and rings' stroke: any CSS colour, such as the theme's `gridColor`. */
  readonly gridColor: string;
  /** The labels' fill: any CSS colour, such as the theme's `textColor`. */
  readonly textColor: string;
  /** The labels' font size, in CSS pixels, such as the theme's `fontSize`. */
  readonly fontSize: number;
  /** The labels' CSS `font-family` list, such as the theme's `fontFamily`. Empty for the inherited font. */
  readonly fontFamily: string;
}

/** Everything one {@link SvgRadialRenderer.draw} call draws. */
export interface SvgRadialScene {
  /**
   * The area the radial chart is centred in and fitted to, labels included: for a chart type, the
   * plot area.
   */
  readonly bounds: SvgRadialBounds;
  /**
   * One spoke per angle, in radians clockwise from 12 o'clock, as d3-shape measures angles. A
   * radar's are evenly spaced from 0. Angles that aren't finite draw nothing: no spoke, no label,
   * and polygons skip that spoke.
   */
  readonly angles: readonly number[];
  /**
   * The spokes' labels, in the order of {@link SvgRadialScene.angles}, drawn beyond each spoke's
   * outer end and kept inside {@link SvgRadialScene.bounds} by shrinking the radius, down to a
   * quarter of half the bounds' smaller side; labels too long for that overflow. Set as
   * `textContent`, never parsed as markup. A missing or empty label draws nothing.
   */
  readonly labels: readonly string[];
  /**
   * The rings' distances from the centre, as fractions of the radius: 1 is the outermost ring, at
   * the spokes' outer ends. Values that aren't finite, or not above 0, draw nothing.
   */
  readonly rings: readonly number[];
  /**
   * The rings' shape: `'polygon'` joins the spokes with straight lines, `'circle'` draws circles.
   * Polygon rings need three spokes or more; with fewer, they're drawn as circles.
   *
   * @defaultValue `'polygon'`.
   */
  readonly ringShape?: 'polygon' | 'circle';
  /**
   * Labels for the rings, drawn along the 12 o'clock direction, just inside each ring and to the
   * right of a spoke there. Working outwards from the outermost ring, a label that would overlap
   * the one outside it is left out, so the outermost ring's label always shows.
   *
   * @defaultValue `[]`: no ring labels.
   */
  readonly ringLabels?: readonly SvgRadialRingLabel[];
  /** The polygons, in drawing order: later polygons are drawn over earlier ones. */
  readonly polygons: readonly SvgRadialPolygon[];
  /** Colours and font. */
  readonly style: SvgRadialStyle;
}

/** Where a {@link SvgRadialRenderer.draw} call put the chart, in CSS pixels of the SVG overlay. */
export interface SvgRadialLayout {
  /** The centre's horizontal position: the middle of {@link SvgRadialScene.bounds}. */
  readonly centerX: number;
  /** The centre's vertical position: the middle of the bounds. */
  readonly centerY: number;
  /**
   * The radius: the spokes' length and the outermost ring's, in pixels. The largest that fits in
   * the bounds with the labels outside it, but never less than a quarter of half the bounds'
   * smaller side: labels too long for that overflow the bounds.
   */
  readonly radius: number;
}

/** Options for {@link createSvgRadialRenderer}. */
export interface SvgRadialRendererOptions {
  /**
   * A class name for the renderer's group element, so a chart type can tell its groups apart and
   * host CSS can target them. Set as an attribute, never parsed as markup.
   *
   * @defaultValue `'svg-radial'`.
   */
  readonly className?: string;
}

/** An SVG radial renderer, from {@link createSvgRadialRenderer}. */
export interface SvgRadialRenderer {
  /** The group everything is drawn in, inside the parent given to {@link createSvgRadialRenderer}. */
  readonly group: SVGGElement;
  /**
   * Draws `scene`, replacing what the last call drew: the radius is fitted first, then the rings
   * and spokes, the polygons over them, and the labels on top. Elements are kept across draws, so
   * a redraw only changes their attributes and text. Nothing ever gets a NaN coordinate.
   *
   * @returns Where the chart was drawn, for hit-testing by geometry, or `undefined` when nothing
   *   was: bounds that aren't finite or have no area, after {@link SvgRadialRenderer.dispose}.
   */
  draw(scene: SvgRadialScene): SvgRadialLayout | undefined;
  /** Removes everything drawn, keeping the group for the next draw. */
  clear(): void;
  /** Removes the group and everything in it. Idempotent. */
  dispose(): void;
}

/** One line of label text, as a multiple of the font size. */
const LINE_HEIGHT = 1.2;
/** Average glyph width as a fraction of the font size, where text can't be measured. */
const AVERAGE_GLYPH_WIDTH = 0.6;
/** A sine or cosine below this counts as 0: the label is centred on that axis. */
const ALIGN_EPSILON = 0.05;
/** Measured widths kept before the cache starts over, so a long-lived chart's memory stays bounded. */
const CACHE_LIMIT = 1_000;
/** The spokes' and rings' stroke width, in CSS pixels. */
const GRID_STROKE_WIDTH = 1;
/** The polygons' stroke width, in CSS pixels. */
const POLYGON_STROKE_WIDTH = 2;
/** The default {@link SvgRadialPolygon.fillOpacity}. */
const DEFAULT_FILL_OPACITY = 0.4;
/**
 * The smallest radius fitting may leave, as a fraction of half the bounds' smaller side: labels
 * too long to fit beside a chart that size overflow the bounds rather than shrink it to nothing.
 */
const MIN_RADIUS_FRACTION = 0.25;

/** How a spoke's label sits against its anchor point, from the spoke's angle. */
interface LabelAlignment {
  readonly anchor: 'start' | 'middle' | 'end';
  /** The baseline shift, as d3-axis writes it: above the point, centred on it, or below it. */
  readonly dy: '0em' | '0.32em' | '0.71em';
  /** The label box's horizontal offset from the point, as a fraction of its width. */
  readonly offsetX: number;
  /** The label box's vertical offset from the point, as a fraction of its height. */
  readonly offsetY: number;
}

/** A spoke label's alignment: away from the centre, so the label never covers the chart. */
function alignment(angle: number): LabelAlignment {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const horizontal =
    sin > ALIGN_EPSILON
      ? ({ anchor: 'start', offsetX: 0 } as const)
      : sin < -ALIGN_EPSILON
        ? ({ anchor: 'end', offsetX: -1 } as const)
        : ({ anchor: 'middle', offsetX: -0.5 } as const);
  const vertical =
    cos > ALIGN_EPSILON
      ? ({ dy: '0em', offsetY: -1 } as const)
      : cos < -ALIGN_EPSILON
        ? ({ dy: '0.71em', offsetY: 0 } as const)
        : ({ dy: '0.32em', offsetY: -0.5 } as const);
  return { ...horizontal, ...vertical };
}

/** The gap between a spoke's end and its label, in CSS pixels. */
function labelGap(fontSize: number): number {
  return Math.max(4, fontSize / 2);
}

/** A spoke label's width and the spoke's angle, for fitting the radius. */
interface MeasuredLabel {
  readonly angle: number;
  readonly width: number;
}

/**
 * The largest radius, up to `maxRadius`, at which every label sits fully inside a box of
 * `width` × `height` centred on the chart: each label box, `labelHeight` high, beyond its spoke's
 * end by `gap`. Never below MIN_RADIUS_FRACTION of `maxRadius`: labels too long for that
 * overflow the box.
 */
function fitRadius(
  width: number,
  height: number,
  maxRadius: number,
  labels: readonly MeasuredLabel[],
  labelHeight: number,
  gap: number,
): number {
  const centerX = width / 2;
  const centerY = height / 2;
  let radius = maxRadius;
  for (const { angle, width: labelWidth } of labels) {
    if (!(labelWidth > 0)) continue;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const { offsetX, offsetY } = alignment(angle);
    const left = offsetX * labelWidth;
    const top = offsetY * labelHeight;
    // The label's anchor is at centre + (radius + gap) × (sin, −cos): each edge bounds the radius.
    if (sin < 0) radius = Math.min(radius, (centerX + left) / -sin - gap);
    if (sin > 0) radius = Math.min(radius, (width - centerX - left - labelWidth) / sin - gap);
    if (cos > 0) radius = Math.min(radius, (centerY + top) / cos - gap);
    if (cos < 0) radius = Math.min(radius, (height - centerY - top - labelHeight) / -cos - gap);
  }
  const floor = maxRadius * MIN_RADIUS_FRACTION;
  return Number.isFinite(radius) && radius > floor ? radius : floor;
}

/** A distance from the centre as a fraction of the radius: 0 for anything not finite or below 0. */
function fraction(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Whether every one of `values` is a finite number. */
function allFinite(...values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

/** A spoke to draw: its position among the scene's angles, and its angle. */
interface Spoke {
  readonly index: number;
  readonly angle: number;
}

/**
 * Creates an SVG radial renderer: the spokes and rings of a radial grid, the spokes' labels, the
 * rings' value labels and closed polygons through a value per spoke, such as a radar chart's, in a
 * group it appends to `parent`. A building block for custom polar chart types: pass
 * `ctx.svgGroup` as the parent, and call {@link SvgRadialRenderer.draw} from your `frame` listener
 * with the plot area as the bounds.
 *
 * **Fitting.** The chart is centred in the bounds. Its radius is the largest that keeps every
 * spoke label inside them, up to half the bounds' smaller side, so it stays circular and refits
 * when the bounds change. It never shrinks below a quarter of that: labels too long to fit beside
 * a chart that size overflow the bounds. `draw` returns the centre and radius it used: place hover hits with them.
 * Labels are measured from the SVG text drawn, with `getComputedTextLength`; where the browser
 * can't measure, as in a hidden element, widths are estimated from the character count.
 *
 * **Values.** Positions along a spoke are fractions of the radius, 0 at the centre and 1 on the
 * outermost ring, so map data values with a d3 scale whose range is `[0, 1]`. Angles are in
 * radians, clockwise from 12 o'clock, as d3-shape measures them. With one spoke a polygon is a
 * dot, and with two a line through the centre; no input ever produces a NaN coordinate.
 *
 * **Drawing.** Rings and spokes are stroked in the style's grid colour, polygons filled and
 * stroked in their own colour, and labels filled in the text colour, all through CSSOM. Labels are
 * `textContent`. The renderer creates no WebGL context and no canvas, adds no listeners, and what
 * it draws ignores pointer events, as the SVG overlay does: hit-test by geometry in your chart
 * type's `hitTest`.
 *
 * Call {@link SvgRadialRenderer.dispose} from your plugin's `dispose()`. The plugin's SVG group is
 * removed with everything in it when the plugin is disposed anyway.
 *
 * @param parent - The element to draw in, typically the plugin's `ctx.svgGroup`.
 * @param options - See {@link SvgRadialRendererOptions}.
 *
 * @example
 * ```ts
 * const renderer = createSvgRadialRenderer(ctx.svgGroup);
 * ctx.on('frame', () => {
 *   const angles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
 *   const { theme } = ctx;
 *   renderer.draw({
 *     bounds: ctx.layout.plotArea,
 *     angles,
 *     labels: ['Speed', 'Cost', 'Quality'],
 *     rings: [0.5, 1],
 *     ringLabels: [{ value: 0.5, text: '50' }, { value: 1, text: '100' }],
 *     polygons: [{ key: 'a', values: [0.8, 0.4, 1], color: 'steelblue' }],
 *     style: { gridColor: theme.gridColor, textColor: theme.textColor, fontSize: theme.fontSize, fontFamily: theme.fontFamily },
 *   });
 * });
 * ```
 */
export function createSvgRadialRenderer(parent: SVGGElement, options: SvgRadialRendererOptions = {}): SvgRadialRenderer {
  const root: Selection<SVGGElement, unknown, null, undefined> = select(parent)
    .append('g')
    .attr('class', options.className ?? 'svg-radial');
  const group = root.node()!;
  // Drawing order: the grid under the polygons, the labels on top.
  const grid = root.append('g').attr('class', 'radial-grid');
  const rings = grid.append('g').attr('class', 'radial-rings');
  const spokes = grid.append('g').attr('class', 'radial-spokes');
  const polygons = root.append('g').attr('class', 'radial-polygons');
  const ringLabelGroup = root.append('g').attr('class', 'radial-ring-labels');
  const spokeLabelGroup = root.append('g').attr('class', 'radial-labels');
  const widths = new Map<string, number>();
  let measuredFont = '';
  let disposed = false;

  /** A label's width: measured from its SVG text, cached by font and text, or estimated. */
  const measure = (node: SVGTextElement, text: string, fontSize: number, font: string): number => {
    if (font !== measuredFont) {
      widths.clear();
      measuredFont = font;
    }
    const cached = widths.get(text);
    if (cached !== undefined) return cached;
    let width = 0;
    try {
      if (typeof node.getComputedTextLength === 'function') width = node.getComputedTextLength();
    } catch {
      width = 0;
    }
    // 0 when the text isn't laid out, as in a hidden chart: estimate, and measure again next time.
    if (!(Number.isFinite(width) && width > 0)) return text.length * fontSize * AVERAGE_GLYPH_WIDTH;
    if (widths.size >= CACHE_LIMIT) widths.clear();
    widths.set(text, width);
    return width;
  };

  const clearAll = () => {
    for (const layer of [rings, spokes, polygons, ringLabelGroup, spokeLabelGroup]) layer.selectAll('*').remove();
  };

  return {
    group,

    draw(scene) {
      if (disposed) return undefined;
      const { bounds, style } = scene;
      const { left, top, width, height } = bounds;
      if (!(allFinite(left, top, width, height) && width > 0 && height > 0)) {
        clearAll();
        return undefined;
      }
      const fontSize = Number.isFinite(style.fontSize) && style.fontSize > 0 ? style.fontSize : 12;
      const fontFamily = style.fontFamily.trim() === '' ? null : style.fontFamily;
      const font = `${fontSize}px ${style.fontFamily}`;
      const centerX = left + width / 2;
      const centerY = top + height / 2;
      root.attr('transform', `translate(${centerX},${centerY})`);

      const allSpokes: Spoke[] = scene.angles.map((angle, index) => ({ index, angle }));
      const drawnSpokes = allSpokes.filter((spoke) => Number.isFinite(spoke.angle));

      // Spoke labels first: their measured widths decide the radius.
      const labelled = drawnSpokes.filter((spoke) => (scene.labels[spoke.index] ?? '') !== '');
      spokeLabelGroup.attr('font-size', fontSize).attr('font-family', fontFamily);
      const labelNodes = spokeLabelGroup
        .selectAll<SVGTextElement, Spoke>('text')
        .data(labelled, (spoke) => String(spoke.index))
        .join('text')
        // Text only, never markup (Architecture §11).
        .text((spoke) => scene.labels[spoke.index])
        .attr('text-anchor', (spoke) => alignment(spoke.angle).anchor)
        .attr('dy', (spoke) => alignment(spoke.angle).dy)
        .style('fill', style.textColor);
      const measured: MeasuredLabel[] = [];
      labelNodes.each(function (spoke) {
        measured.push({ angle: spoke.angle, width: measure(this, scene.labels[spoke.index], fontSize, font) });
      });
      const gap = labelGap(fontSize);
      const lineHeight = fontSize * LINE_HEIGHT;
      const radius = fitRadius(width, height, Math.min(width, height) / 2, measured, lineHeight, gap);
      labelNodes
        .attr('x', (spoke) => Math.sin(spoke.angle) * (radius + gap))
        .attr('y', (spoke) => -Math.cos(spoke.angle) * (radius + gap));

      // Spokes, from the centre to the outermost ring.
      spokes
        .selectAll<SVGLineElement, Spoke>('line')
        .data(radius > 0 ? drawnSpokes : [], (spoke) => String(spoke.index))
        .join('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', (spoke) => Math.sin(spoke.angle) * radius)
        .attr('y2', (spoke) => -Math.cos(spoke.angle) * radius)
        .attr('stroke-width', GRID_STROKE_WIDTH)
        .style('stroke', style.gridColor);

      // Rings: polygons through the spokes, or circles when asked or with fewer than three spokes.
      const ringRadii = radius > 0 ? scene.rings.map(fraction).filter((ring) => ring > 0) : [];
      const asPolygons = scene.ringShape !== 'circle' && drawnSpokes.length >= 3;
      const drawnAngles = drawnSpokes.map((spoke) => spoke.angle);
      const radial = (radii: readonly number[]) => radialPolygonPath(drawnAngles, radii);
      rings
        .selectAll<SVGPathElement, number>('path')
        .data(asPolygons ? ringRadii : [])
        .join('path')
        .attr('d', (ring) => radial(drawnSpokes.map(() => ring * radius)))
        .attr('stroke-width', GRID_STROKE_WIDTH)
        .style('fill', 'none')
        .style('stroke', style.gridColor);
      rings
        .selectAll<SVGCircleElement, number>('circle')
        .data(asPolygons ? [] : ringRadii)
        .join('circle')
        .attr('r', (ring) => ring * radius)
        .attr('stroke-width', GRID_STROKE_WIDTH)
        .style('fill', 'none')
        .style('stroke', style.gridColor);

      // Polygons, each through its value on every drawn spoke.
      polygons
        .selectAll<SVGPathElement, SvgRadialPolygon>('path')
        .data(radius > 0 && drawnSpokes.length > 0 ? scene.polygons : [], (polygon) => polygon.key)
        .join('path')
        .attr('d', (polygon) => radial(drawnSpokes.map((spoke) => fraction(polygon.values[spoke.index]) * radius)))
        .attr('stroke-width', POLYGON_STROKE_WIDTH)
        // Round caps draw the single point of a one-spoke polygon as a dot.
        .attr('stroke-linejoin', 'round')
        .attr('stroke-linecap', 'round')
        .style('fill', (polygon) => polygon.color)
        .style('fill-opacity', (polygon) => {
          const opacity = polygon.fillOpacity ?? DEFAULT_FILL_OPACITY;
          return String(Number.isFinite(opacity) ? Math.min(Math.max(opacity, 0), 1) : DEFAULT_FILL_OPACITY);
        })
        .style('stroke', (polygon) => polygon.color);

      // Ring labels along 12 o'clock, outermost first, leaving out any that would overlap.
      const ringLabels: { readonly y: number; readonly text: string }[] = [];
      if (radius > 0) {
        const candidates = (scene.ringLabels ?? [])
          .map((label) => ({ y: -fraction(label.value) * radius, text: label.text }))
          .filter((label) => label.y < 0)
          .sort((a, b) => a.y - b.y);
        let lastY = Number.NEGATIVE_INFINITY;
        for (const label of candidates) {
          if (label.y - lastY < lineHeight) continue;
          ringLabels.push(label);
          lastY = label.y;
        }
      }
      ringLabelGroup
        .attr('font-size', fontSize)
        .attr('font-family', fontFamily)
        .selectAll<SVGTextElement, { readonly y: number; readonly text: string }>('text')
        .data(ringLabels)
        .join('text')
        .text((label) => label.text)
        .attr('x', gap)
        .attr('y', (label) => label.y)
        // Just inside the ring, below its line.
        .attr('dy', '0.71em')
        .attr('text-anchor', 'start')
        .style('fill', style.textColor);

      return { centerX, centerY, radius };
    },

    clear() {
      if (!disposed) clearAll();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      widths.clear();
      root.remove();
    },
  };
}
