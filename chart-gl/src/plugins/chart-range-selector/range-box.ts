// The range selector's rectangle (FEAT-032 FR 2, 4): time-chart's translucent, dash-outlined brush,
// in the plugin's SVG group. Geometry only, with every style set as an attribute (Architecture §11).
import type { PluginContext } from '../../core/plugin-api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** time-chart's outline dash pattern (`stroke-dasharray: 5,5`). */
const DASH_ARRAY = '5,5';

/** The selection rectangle in one chart. Hidden until drawn. */
export class RangeBox {
  readonly #group: SVGGElement;
  readonly #rect: SVGRectElement;

  constructor(ctx: PluginContext) {
    const document = ctx.svgGroup.ownerDocument;
    this.#group = document.createElementNS(SVG_NS, 'g');
    this.#group.setAttribute('class', 'chart-range-selector');
    // The overlay already ignores pointer events; saying so keeps the box inert under host CSS too.
    this.#group.setAttribute('pointer-events', 'none');
    this.#group.setAttribute('display', 'none');
    this.#rect = document.createElementNS(SVG_NS, 'rect');
    this.#rect.setAttribute('stroke-width', '1');
    this.#rect.setAttribute('stroke-dasharray', DASH_ARRAY);
    this.#rect.setAttribute('vector-effect', 'non-scaling-stroke');
    this.#group.appendChild(this.#rect);
    ctx.svgGroup.appendChild(this.#group);
  }

  /** Sets the fill and outline colour and the fill's opacity. */
  setStyle(color: string, opacity: number): void {
    this.#rect.setAttribute('fill', color);
    this.#rect.setAttribute('fill-opacity', String(opacity));
    this.#rect.setAttribute('stroke', color);
  }

  /**
   * Shows the box between two corners, given in the SVG overlay's pixels, which cover the whole
   * chart: the same pixels the viewport's scales map to.
   */
  draw(x0: number, y0: number, x1: number, y1: number): void {
    const rect = this.#rect;
    rect.setAttribute('x', String(Math.min(x0, x1)));
    rect.setAttribute('y', String(Math.min(y0, y1)));
    rect.setAttribute('width', String(Math.abs(x1 - x0)));
    rect.setAttribute('height', String(Math.abs(y1 - y0)));
    this.#group.removeAttribute('display');
  }

  /** Hides the box. */
  hide(): void {
    this.#group.setAttribute('display', 'none');
  }

  /** Removes the box from the chart. */
  remove(): void {
    this.#group.remove();
  }
}
