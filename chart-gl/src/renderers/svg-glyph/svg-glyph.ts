// The svg-glyph renderer (FEAT-030; Architecture §7, §8, §12, AD-007): text glyphs stretched to
// arbitrary boxes, such as the letters of a sequence logo. Extracted from the symbol, `<use>` and
// clipping logic of time-chart's `plugins/nucleotideChart.ts` (`buildDefs`, `renderLetter`):
// - each glyph is one `<symbol>` holding a bold `<text>` filled with `currentColor`, in a square
//   viewBox with `preserveAspectRatio="none"`, so a `<use>` stretches it non-uniformly to any box
//   and it stays a crisp vector at every size;
// - each drawn glyph is a `<use>` of its symbol, whose CSS `color` gives the fill;
// - glyphs are clipped to the bounds by a nested `<svg>`, which clips its content to its viewport
//   without a clip-path id (as the PCA biplot does), where legacy used a `<clipPath>`.
// Symbol ids carry a prefix unique to each renderer, so two renderers on one page, or in one
// chart, never collide (legacy used a random per-chart prefix). It never touches WebGL or a canvas.
// Text goes in through `textContent` and colours through CSSOM, never as markup (Architecture §11).
import { select, type Selection } from 'd3-selection';

/** Where a {@link SvgGlyphRenderer} draws and clips, in CSS pixels of the chart's SVG overlay. */
export interface SvgGlyphBounds {
  /** The left edge: for a chart type, `ctx.layout.plotArea.left`. */
  readonly left: number;
  /** The top edge: for a chart type, `ctx.layout.plotArea.top`. */
  readonly top: number;
  /** The width. */
  readonly width: number;
  /** The height. */
  readonly height: number;
}

/** A glyph shape, as {@link SvgGlyphScene.symbols} takes it: one `<symbol>` per key. */
export interface SvgGlyphSymbol {
  /**
   * Identifies the symbol, which {@link SvgGlyph.symbol} refers to, such as `'A'`. Any string: the
   * element id the renderer gives the symbol is its own, never built from the key.
   */
  readonly key: string;
  /** The text the symbol draws, usually one character. Set as `textContent`, never parsed as markup. */
  readonly text: string;
}

/** One glyph to draw, as {@link SvgGlyphScene.glyphs} takes it. */
export interface SvgGlyph {
  /** The {@link SvgGlyphSymbol.key} of the symbol to draw. A glyph whose symbol isn't in the scene draws nothing. */
  readonly symbol: string;
  /** The box's left edge, in CSS pixels from the bounds' left edge. */
  readonly x: number;
  /** The box's top edge, in CSS pixels from the bounds' top edge. */
  readonly y: number;
  /** The box's width: the glyph is stretched to it. Above 0, or nothing is drawn. */
  readonly width: number;
  /** The box's height: the glyph is stretched to it. Above 0, or nothing is drawn. */
  readonly height: number;
  /** The glyph's fill: any CSS colour, set as the `<use>`'s CSS `color` through CSSOM. */
  readonly color: string;
  /**
   * Whether the glyph is turned upside down, rotated 180° about its box's centre, as a sequence
   * logo draws negative letters hanging below its baseline.
   *
   * @defaultValue `false`.
   */
  readonly flipped?: boolean;
}

/** Everything one {@link SvgGlyphRenderer.draw} call draws. */
export interface SvgGlyphScene {
  /** The area glyphs are drawn in: glyph boxes are relative to its top-left corner, and clipped to it. */
  readonly bounds: SvgGlyphBounds;
  /**
   * The glyph shapes. Symbols are kept across draws and only rewritten when their text or the font
   * changes. Keys are unique within one draw.
   */
  readonly symbols: readonly SvgGlyphSymbol[];
  /**
   * The symbols' CSS `font-family` list, such as `'Arial, Helvetica, sans-serif'`. Set as a
   * presentation attribute, never parsed as markup.
   */
  readonly fontFamily: string;
  /** The glyphs, in drawing order: later glyphs are drawn over earlier ones. */
  readonly glyphs: readonly SvgGlyph[];
}

/** Options for {@link createSvgGlyphRenderer}. */
export interface SvgGlyphRendererOptions {
  /**
   * A class name for the renderer's group element, so a chart type can tell its groups apart and
   * host CSS can target them. Set as an attribute, never parsed as markup.
   *
   * @defaultValue `'svg-glyph'`.
   */
  readonly className?: string;
}

/** An SVG glyph renderer, from {@link createSvgGlyphRenderer}. */
export interface SvgGlyphRenderer {
  /** The group everything is drawn in, inside the parent given to {@link createSvgGlyphRenderer}. */
  readonly group: SVGGElement;
  /**
   * Draws `scene`, replacing what the last call drew. `<use>` elements are kept across draws and
   * reused in order, so a redraw mostly changes attributes. Glyphs with a box that isn't finite
   * or has no area, or whose symbol isn't in the scene, are left out: nothing ever gets a NaN
   * coordinate.
   *
   * @returns The number of glyphs drawn. 0 for bounds that aren't finite or have no area, and after
   *   {@link SvgGlyphRenderer.dispose}.
   */
  draw(scene: SvgGlyphScene): number;
  /** Removes every glyph drawn, keeping the symbols and the group for the next draw. */
  clear(): void;
  /** Removes the group and everything in it: glyphs, symbols and the clipping viewport. Idempotent. */
  dispose(): void;
}

/** The symbols' viewBox side, in user units: legacy `SYMBOL_VIEWBOX`. */
const SYMBOL_VIEWBOX = 100;
/** The text's baseline in the viewBox, legacy: 92% of the way down. */
const TEXT_BASELINE = SYMBOL_VIEWBOX * 0.92;
/** The text's font size in the viewBox, legacy: 125%, so a capital fills the box. */
const TEXT_SIZE = SYMBOL_VIEWBOX * 1.25;

/** Renderers created so far in this module, which makes each one's id prefix unique on the page. */
let renderers = 0;
/** Tells this copy of the module from another on the same page, which counts from 0 too. */
const MODULE_SALT = Math.random().toString(36).slice(2, 8);

/** Whether every one of `values` is a finite number. */
function allFinite(...values: readonly number[]): boolean {
  for (const value of values) if (!Number.isFinite(value)) return false;
  return true;
}

/** A glyph ready for its `<use>`: the box checked, the symbol resolved to its element id. */
interface PlacedGlyph {
  readonly href: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
  readonly transform: string | null;
}

/**
 * Creates an SVG glyph renderer: text glyphs, such as the letters of a sequence logo, each
 * stretched to its own box and coloured on its own, in a group it appends to `parent`. A building
 * block for custom chart types: pass `ctx.svgGroup` as the parent, and call
 * {@link SvgGlyphRenderer.draw} from your `frame` listener with the plot area as the bounds.
 *
 * **Glyphs.** Each {@link SvgGlyphSymbol} becomes one `<symbol>`: its text in bold, filled with
 * `currentColor`, in a square viewBox with `preserveAspectRatio="none"`. Each {@link SvgGlyph} is
 * a `<use>` of a symbol, stretched non-uniformly to its box, so a letter can be tall and thin or
 * short and wide, and stays a crisp vector at every size. Its CSS `color`, set through CSSOM,
 * fills it. A flipped glyph is rotated 180° about its box's centre.
 *
 * **Clipping.** Glyph boxes are in pixels from the bounds' top-left corner, and glyphs are clipped
 * to the bounds, so a glyph straddling the edge is cut there rather than spilling into the axes.
 *
 * **Cost.** One element per glyph: keep the glyph count bounded, for example by not drawing
 * glyphs too small to read, as the nucleotide logo chart does. Symbol element ids carry a prefix
 * unique to this renderer, so two renderers on one page or in one chart never collide.
 *
 * The renderer creates no WebGL context and no canvas, adds no listeners, and what it draws ignores
 * pointer events: hit-test by geometry in your chart type's `hitTest`. Call
 * {@link SvgGlyphRenderer.dispose} from your plugin's `dispose()`. The plugin's SVG group is
 * removed with everything in it when the plugin is disposed anyway.
 *
 * @param parent - The element to draw in, typically the plugin's `ctx.svgGroup`.
 * @param options - See {@link SvgGlyphRendererOptions}.
 *
 * @example
 * ```ts
 * const renderer = createSvgGlyphRenderer(ctx.svgGroup);
 * ctx.on('frame', () => {
 *   renderer.draw({
 *     bounds: ctx.layout.plotArea,
 *     symbols: [{ key: 'A', text: 'A' }, { key: 'T', text: 'T' }],
 *     fontFamily: 'Arial, Helvetica, sans-serif',
 *     glyphs: [
 *       { symbol: 'A', x: 10, y: 20, width: 30, height: 60, color: '#2ECC71' },
 *       { symbol: 'T', x: 10, y: 80, width: 30, height: 25, color: '#E74C3C', flipped: true },
 *     ],
 *   });
 * });
 * ```
 */
export function createSvgGlyphRenderer(parent: SVGGElement, options: SvgGlyphRendererOptions = {}): SvgGlyphRenderer {
  renderers += 1;
  const idPrefix = `chartgl-glyph-${MODULE_SALT}-${renderers}`;
  const root: Selection<SVGGElement, unknown, null, undefined> = select(parent)
    .append('g')
    .attr('class', options.className ?? 'svg-glyph')
    .style('pointer-events', 'none');
  const group = root.node()!;
  // A nested <svg> clips what it holds to its viewport: the glyphs never leave the bounds.
  const viewport = root.append('svg').attr('class', 'glyph-viewport').attr('overflow', 'hidden');
  const defs = viewport.append('defs');
  const glyphLayer = viewport.append('g').attr('class', 'glyphs');
  /** Each symbol key's element id, assigned once: ids never come from keys. */
  const ids = new Map<string, string>();
  let disposed = false;

  const idOf = (key: string): string => {
    let id = ids.get(key);
    if (id === undefined) {
      id = `${idPrefix}-${ids.size}`;
      ids.set(key, id);
    }
    return id;
  };

  const clearGlyphs = () => {
    glyphLayer.selectAll('use').remove();
  };

  return {
    group,

    draw(scene) {
      if (disposed) return 0;
      const { left, top, width, height } = scene.bounds;
      if (!(allFinite(left, top, width, height) && width > 0 && height > 0)) {
        clearGlyphs();
        return 0;
      }
      viewport.attr('x', left).attr('y', top).attr('width', width).attr('height', height);

      // The symbols: one per key, rewritten only where the text or the font changed.
      const symbols = new Map<string, SvgGlyphSymbol>();
      for (const symbol of scene.symbols) if (!symbols.has(symbol.key)) symbols.set(symbol.key, symbol);
      const fontFamily = scene.fontFamily.trim() === '' ? null : scene.fontFamily;
      defs
        .selectAll<SVGSymbolElement, SvgGlyphSymbol>('symbol')
        .data([...symbols.values()], (symbol) => symbol.key)
        .join((enter) => {
          const symbol = enter
            .append('symbol')
            .attr('id', (datum) => idOf(datum.key))
            .attr('viewBox', `0 0 ${SYMBOL_VIEWBOX} ${SYMBOL_VIEWBOX}`)
            .attr('preserveAspectRatio', 'none');
          symbol
            .append('text')
            .attr('x', SYMBOL_VIEWBOX / 2)
            .attr('y', TEXT_BASELINE)
            .attr('text-anchor', 'middle')
            .attr('font-size', TEXT_SIZE)
            .attr('font-weight', 700)
            .attr('text-rendering', 'geometricPrecision')
            .attr('fill', 'currentColor');
          return symbol;
        })
        .select<SVGTextElement>('text')
        .each(function (datum) {
          // Text only, never markup (Architecture §11); written only when it changed.
          if (this.textContent !== datum.text) this.textContent = datum.text;
          if (this.getAttribute('font-family') !== fontFamily) {
            if (fontFamily === null) this.removeAttribute('font-family');
            else this.setAttribute('font-family', fontFamily);
          }
        });

      // The glyphs: a plain loop over what the caller laid out, skipping anything not drawable.
      const placed: PlacedGlyph[] = [];
      for (const glyph of scene.glyphs) {
        const { x, y, width: boxWidth, height: boxHeight } = glyph;
        if (!symbols.has(glyph.symbol)) continue;
        if (!(allFinite(x, y, boxWidth, boxHeight) && boxWidth > 0 && boxHeight > 0)) continue;
        placed.push({
          href: `#${idOf(glyph.symbol)}`,
          x,
          y,
          width: boxWidth,
          height: boxHeight,
          color: glyph.color,
          transform: glyph.flipped === true ? `rotate(180,${x + boxWidth / 2},${y + boxHeight / 2})` : null,
        });
      }
      glyphLayer
        .selectAll<SVGUseElement, PlacedGlyph>('use')
        .data(placed)
        .join('use')
        .attr('href', (glyph) => glyph.href)
        .attr('x', (glyph) => glyph.x)
        .attr('y', (glyph) => glyph.y)
        .attr('width', (glyph) => glyph.width)
        .attr('height', (glyph) => glyph.height)
        .attr('transform', (glyph) => glyph.transform)
        // `color` drives `currentColor` inside the symbol: one shape per glyph, any colour.
        .style('color', (glyph) => glyph.color);
      return placed.length;
    },

    clear() {
      if (!disposed) clearGlyphs();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      ids.clear();
      root.remove();
    },
  };
}
