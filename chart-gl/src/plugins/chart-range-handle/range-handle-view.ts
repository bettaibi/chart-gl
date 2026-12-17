// The range handle's SVG visuals (FEAT-033 FR 3, FR 10, FR 11), in the plugin's SVG group:
// time-chart's bars, dots, shaded region, fixed bars and value labels. Geometry and styling only;
// every colour goes in as an SVG presentation attribute and every label as text (Architecture §11).
//
// Paint order, back to front: the fixed range's fill, its bars and dots, the draggable region, the
// handle bars and dots, then the labels. The fixed range is behind the draggable visuals (FR 3);
// time-chart drew its bars over them.
import type { ChartTheme, PlotArea } from '../../core/plugin-api.js';
import { DEFAULT_REGION_OPACITY, type RangeHandleRange, type ResolvedChartRangeHandleOptions } from './chart-range-handle-options.js';
import { formatValue } from './range-rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** time-chart's dot radius, in CSS pixels. */
const DOT_RADIUS = 5;
/** time-chart's dot outline width, in CSS pixels. */
const DOT_OUTLINE_WIDTH = 1.5;
/**
 * Where a draggable handle's label text starts below the plot: d3-axis' default tick length (6)
 * plus its tick padding (3), the row the x axis' tick labels start on, as in time-chart.
 */
const SELECTION_LABEL_OFFSET = 9;
/** How far above the plot a fixed-range label's text starts, as in time-chart. */
const FIXED_LABEL_OFFSET = 20;
/** A label box's padding around its text, in CSS pixels, as in time-chart. */
const LABEL_PADDING_X = 4;
const LABEL_PADDING_Y = 2;
/** Estimates used while text can't be measured, as multiples of the font size. */
const ESTIMATED_GLYPH_WIDTH = 0.6;
const ESTIMATED_LINE_HEIGHT = 1.2;
/** The text box's top relative to the `y` it's placed at with `dy="0.71em"`, as a multiple of the font size. */
const ESTIMATED_TEXT_TOP = -0.2;

/** Where the plugin's visuals go, in the SVG overlay's pixels, which cover the whole chart. */
export interface RangeHandleGeometry {
  readonly plot: PlotArea;
  /** The pixel x of a value, pinned to the plot's left or right edge when outside the view (FR 11). */
  readonly toPixel: (value: number) => number;
  readonly range: RangeHandleRange;
  readonly options: ResolvedChartRangeHandleOptions;
}

/** A label's measured text box, relative to the point its text is placed at. */
interface TextBox {
  readonly width: number;
  readonly height: number;
  readonly top: number;
}

/** A value label: a small bordered box with the value as text (FR 10). */
class ValueLabel {
  readonly group: SVGGElement;
  readonly #rect: SVGRectElement;
  readonly #text: SVGTextElement;
  /** What was last measured, and its box: re-measured only when the text or font changes. */
  #measured: { readonly key: string; readonly box: TextBox } | undefined;

  constructor(parent: SVGGElement) {
    const document = parent.ownerDocument;
    this.group = document.createElementNS(SVG_NS, 'g');
    this.#rect = document.createElementNS(SVG_NS, 'rect');
    this.#rect.setAttribute('stroke-width', '1');
    this.#rect.setAttribute('rx', '2');
    this.#rect.setAttribute('ry', '2');
    this.#text = document.createElementNS(SVG_NS, 'text');
    this.#text.setAttribute('text-anchor', 'middle');
    this.#text.setAttribute('dy', '0.71em');
    this.group.append(this.#rect, this.#text);
    parent.appendChild(this.group);
  }

  /** The box's border colour, the box's fill and the text's colour. */
  setColors(border: string, theme: ChartTheme): void {
    this.#rect.setAttribute('stroke', border);
    this.#rect.setAttribute('fill', theme.overlay.background);
    this.#text.setAttribute('fill', theme.overlay.textColor);
  }

  setFont(theme: ChartTheme): void {
    this.#text.setAttribute('font-size', String(theme.fontSize));
    if (theme.fontFamily.trim() === '') this.#text.removeAttribute('font-family');
    else this.#text.setAttribute('font-family', theme.fontFamily);
    this.#measured = undefined;
  }

  /**
   * Shows `value` centred on `x`, its text starting at `top`, moved sideways as little as needed to
   * stay fully within `[left, right]` (FR 10).
   */
  place(value: number, x: number, top: number, left: number, right: number, fontSize: number): void {
    const content = formatValue(value);
    if (this.#text.textContent !== content) this.#text.textContent = content;
    this.group.removeAttribute('display');
    const box = this.#measure(content, x, top, fontSize);
    const halfWidth = box.width / 2 + LABEL_PADDING_X;
    let center = x;
    if (center - halfWidth < left) center = left + halfWidth;
    if (center + halfWidth > right) center = right - halfWidth;
    this.#text.setAttribute('x', String(center));
    this.#text.setAttribute('y', String(top));
    this.#rect.setAttribute('x', String(center - halfWidth));
    this.#rect.setAttribute('y', String(top + box.top - LABEL_PADDING_Y));
    this.#rect.setAttribute('width', String(2 * halfWidth));
    this.#rect.setAttribute('height', String(box.height + 2 * LABEL_PADDING_Y));
  }

  hide(): void {
    this.group.setAttribute('display', 'none');
  }

  /**
   * The text's box. Measured with `getBBox`, which makes the browser lay the text out, so only when
   * the text or font changed; estimated from the font size where it can't be measured, as without
   * layout, and measured again next time.
   */
  #measure(content: string, x: number, top: number, fontSize: number): TextBox {
    const key = content;
    if (this.#measured?.key === key) return this.#measured.box;
    this.#text.setAttribute('x', String(x));
    this.#text.setAttribute('y', String(top));
    try {
      const bounds = this.#text.getBBox();
      if (bounds.width > 0 && bounds.height > 0) {
        const box = { width: bounds.width, height: bounds.height, top: bounds.y - top };
        this.#measured = { key, box };
        return box;
      }
    } catch {
      // Not rendered, which some browsers report by throwing: estimate below.
    }
    return {
      width: content.length * fontSize * ESTIMATED_GLYPH_WIDTH,
      height: fontSize * ESTIMATED_LINE_HEIGHT,
      top: fontSize * ESTIMATED_TEXT_TOP,
    };
  }
}

/** A draggable handle's visuals: a full-height bar, a dot on top, and a value label below. */
interface HandleVisual {
  readonly bar: SVGRectElement;
  readonly dot: SVGCircleElement;
  readonly label: ValueLabel;
}

/** A fixed bar's visuals: a full-height line, a dot on top, and a value label above the plot. */
interface FixedVisual {
  readonly bar: SVGLineElement;
  readonly dot: SVGCircleElement;
  readonly label: ValueLabel;
}

function setDisplay(element: Element, shown: boolean): void {
  if (shown) element.removeAttribute('display');
  else element.setAttribute('display', 'none');
}

/** The plugin's SVG visuals in one chart. */
export class RangeHandleView {
  readonly #root: SVGGElement;
  readonly #fixedRegion: SVGRectElement;
  readonly #fixedStart: FixedVisual;
  readonly #fixedEnd: FixedVisual;
  readonly #region: SVGRectElement;
  readonly #start: HandleVisual;
  readonly #end: HandleVisual;
  #fontSize = 12;

  constructor(parent: SVGGElement) {
    const document = parent.ownerDocument;
    const create = <K extends 'g' | 'rect' | 'line' | 'circle'>(tag: K, into: SVGGElement): SVGElementTagNameMap[K] => {
      const element = document.createElementNS(SVG_NS, tag);
      into.appendChild(element);
      return element;
    };
    this.#root = create('g', parent);
    this.#root.setAttribute('class', 'chart-range-handle');
    // The overlay already ignores pointer events; saying so keeps the visuals inert under host CSS
    // too. Pointer input goes to the grips in the HTML overlay.
    this.#root.setAttribute('pointer-events', 'none');
    this.#root.setAttribute('display', 'none');

    const back = create('g', this.#root);
    this.#fixedRegion = create('rect', back);
    const fixedBars = create('g', this.#root);
    const fixedStartBar = create('line', fixedBars);
    const fixedEndBar = create('line', fixedBars);
    const fixedStartDot = create('circle', fixedBars);
    const fixedEndDot = create('circle', fixedBars);
    this.#region = create('rect', this.#root);
    const handles = create('g', this.#root);
    const startBar = create('rect', handles);
    const endBar = create('rect', handles);
    const startDot = create('circle', handles);
    const endDot = create('circle', handles);
    const labels = create('g', this.#root);
    this.#fixedStart = { bar: fixedStartBar, dot: fixedStartDot, label: new ValueLabel(labels) };
    this.#fixedEnd = { bar: fixedEndBar, dot: fixedEndDot, label: new ValueLabel(labels) };
    this.#start = { bar: startBar, dot: startDot, label: new ValueLabel(labels) };
    this.#end = { bar: endBar, dot: endDot, label: new ValueLabel(labels) };

    for (const dot of [startDot, endDot, fixedStartDot, fixedEndDot]) {
      dot.setAttribute('r', String(DOT_RADIUS));
      dot.setAttribute('stroke-width', String(DOT_OUTLINE_WIDTH));
    }
  }

  /** Applies the options' colours and widths, and the theme's label colours and font. */
  setStyle(options: ResolvedChartRangeHandleOptions, theme: ChartTheme): void {
    const { handleColor, regionColor, handleWidth, fixedRange } = options;
    this.#fontSize = theme.fontSize;

    this.#region.setAttribute('fill', regionColor ?? handleColor);
    if (regionColor === undefined) this.#region.setAttribute('fill-opacity', String(DEFAULT_REGION_OPACITY));
    else this.#region.removeAttribute('fill-opacity');

    for (const handle of [this.#start, this.#end]) {
      handle.bar.setAttribute('fill', handleColor);
      handle.bar.setAttribute('width', String(handleWidth));
      handle.bar.setAttribute('rx', String(handleWidth / 2));
      handle.bar.setAttribute('ry', String(handleWidth / 2));
      handle.dot.setAttribute('fill', handleColor);
      // time-chart's white ring, from the theme so it reads on dark backgrounds too.
      handle.dot.setAttribute('stroke', theme.overlay.background);
      handle.label.setColors(handleColor, theme);
      handle.label.setFont(theme);
    }

    if (fixedRange === undefined) return;
    if (fixedRange.regionColor !== undefined) this.#fixedRegion.setAttribute('fill', fixedRange.regionColor);
    for (const fixed of [this.#fixedStart, this.#fixedEnd]) {
      fixed.bar.setAttribute('stroke', fixedRange.color);
      fixed.bar.setAttribute('stroke-width', String(fixedRange.width));
      if (fixedRange.dashArray === undefined) fixed.bar.removeAttribute('stroke-dasharray');
      else fixed.bar.setAttribute('stroke-dasharray', fixedRange.dashArray);
      fixed.dot.setAttribute('fill', fixedRange.color);
      fixed.dot.setAttribute('stroke', theme.overlay.background);
      fixed.label.setColors(fixedRange.color, theme);
      fixed.label.setFont(theme);
    }
  }

  /** Draws everything where `geometry` says. */
  draw(geometry: RangeHandleGeometry): void {
    const { plot, toPixel, range, options } = geometry;
    const top = plot.top;
    const bottom = plot.top + plot.height;
    const left = plot.left;
    const right = plot.left + plot.width;
    this.#root.removeAttribute('display');

    // The fixed range.
    const { fixedRange } = options;
    if (fixedRange === undefined) {
      setDisplay(this.#fixedRegion, false);
      this.#hideFixed(this.#fixedStart);
      this.#hideFixed(this.#fixedEnd);
    } else {
      const fixedLeft = toPixel(fixedRange.min);
      const fixedRight = toPixel(fixedRange.max);
      if (fixedRange.regionColor === undefined) {
        setDisplay(this.#fixedRegion, false);
      } else {
        // Kept when the fixed bars are hidden, as in time-chart.
        setRect(this.#fixedRegion, fixedLeft, top, fixedRight - fixedLeft, plot.height);
        setDisplay(this.#fixedRegion, true);
      }
      if (fixedRange.visible) {
        const labelTop = top - FIXED_LABEL_OFFSET;
        this.#drawFixed(this.#fixedStart, fixedLeft, top, bottom);
        this.#fixedStart.label.place(fixedRange.min, fixedLeft, labelTop, left, right, this.#fontSize);
        this.#drawFixed(this.#fixedEnd, fixedRight, top, bottom);
        this.#fixedEnd.label.place(fixedRange.max, fixedRight, labelTop, left, right, this.#fontSize);
      } else {
        this.#hideFixed(this.#fixedStart);
        this.#hideFixed(this.#fixedEnd);
      }
    }

    // The draggable handles: one in single-bar mode (FR 6).
    const startX = toPixel(range.min);
    const endX = toPixel(range.max);
    const labelTop = bottom + SELECTION_LABEL_OFFSET;
    setRect(this.#region, startX, top, endX - startX, plot.height);
    setDisplay(this.#region, !options.singleBar);
    this.#drawHandle(this.#start, startX, top, plot.height, options.handleWidth);
    if (options.showSelectionLabels) this.#start.label.place(range.min, startX, labelTop, left, right, this.#fontSize);
    else this.#start.label.hide();
    if (options.singleBar) {
      setDisplay(this.#end.bar, false);
      setDisplay(this.#end.dot, false);
      this.#end.label.hide();
    } else {
      this.#drawHandle(this.#end, endX, top, plot.height, options.handleWidth);
      if (options.showSelectionLabels) this.#end.label.place(range.max, endX, labelTop, left, right, this.#fontSize);
      else this.#end.label.hide();
    }
  }

  /** Hides everything, keeping the elements for the next draw. */
  hide(): void {
    this.#root.setAttribute('display', 'none');
  }

  /** Removes everything from the chart. */
  remove(): void {
    this.#root.remove();
  }

  #drawHandle(handle: HandleVisual, x: number, top: number, height: number, width: number): void {
    handle.bar.setAttribute('x', String(x - width / 2));
    handle.bar.setAttribute('y', String(top));
    handle.bar.setAttribute('height', String(height));
    handle.dot.setAttribute('cx', String(x));
    handle.dot.setAttribute('cy', String(top));
    setDisplay(handle.bar, true);
    setDisplay(handle.dot, true);
  }

  #drawFixed(fixed: FixedVisual, x: number, top: number, bottom: number): void {
    const position = String(x);
    fixed.bar.setAttribute('x1', position);
    fixed.bar.setAttribute('x2', position);
    fixed.bar.setAttribute('y1', String(top));
    fixed.bar.setAttribute('y2', String(bottom));
    fixed.dot.setAttribute('cx', position);
    fixed.dot.setAttribute('cy', String(top));
    setDisplay(fixed.bar, true);
    setDisplay(fixed.dot, true);
  }

  #hideFixed(fixed: FixedVisual): void {
    setDisplay(fixed.bar, false);
    setDisplay(fixed.dot, false);
    fixed.label.hide();
  }
}

function setRect(rect: SVGRectElement, x: number, y: number, width: number, height: number): void {
  rect.setAttribute('x', String(Math.min(x, x + width)));
  rect.setAttribute('y', String(y));
  rect.setAttribute('width', String(Math.max(0, Math.abs(width))));
  rect.setAttribute('height', String(Math.max(0, height)));
}
