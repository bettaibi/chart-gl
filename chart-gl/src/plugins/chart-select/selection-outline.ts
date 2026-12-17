// The box or lasso outline chartSelect draws on the SVG overlay while a selection gesture is under
// way (FEAT-024 FR 3). Geometry only: no consumer string is ever rendered (§12), and every style is
// set as an attribute, never as a style string (Architecture §11).
import type { PlotArea, PluginContext } from '../../core/plugin-api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One outline, created when a gesture starts and removed when it ends. */
export class SelectionOutline {
  readonly #group: SVGGElement;
  readonly #shape: SVGRectElement | SVGPathElement;

  /**
   * Adds the outline to the plugin's SVG group, positioned in plot-area pixels, coloured from the
   * theme's axis colour.
   */
  constructor(ctx: PluginContext, kind: 'box' | 'lasso') {
    const document = ctx.svgGroup.ownerDocument;
    const plotArea: PlotArea = ctx.layout.plotArea;
    this.#group = document.createElementNS(SVG_NS, 'g');
    this.#group.setAttribute('class', 'chart-select-outline');
    this.#group.setAttribute('transform', `translate(${plotArea.left},${plotArea.top})`);
    this.#group.setAttribute('pointer-events', 'none');
    this.#shape = document.createElementNS(SVG_NS, kind === 'box' ? 'rect' : 'path');
    const color = ctx.theme.axisColor;
    this.#shape.setAttribute('fill', color);
    this.#shape.setAttribute('fill-opacity', '0.08');
    this.#shape.setAttribute('fill-rule', 'evenodd');
    this.#shape.setAttribute('stroke', color);
    this.#shape.setAttribute('stroke-width', '1');
    this.#shape.setAttribute('stroke-dasharray', '4 3');
    this.#shape.setAttribute('vector-effect', 'non-scaling-stroke');
    this.#group.appendChild(this.#shape);
    ctx.svgGroup.appendChild(this.#group);
  }

  /** Draws a box between two corners, in plot-area pixels. */
  box(x0: number, y0: number, x1: number, y1: number): void {
    const shape = this.#shape;
    shape.setAttribute('x', String(Math.min(x0, x1)));
    shape.setAttribute('y', String(Math.min(y0, y1)));
    shape.setAttribute('width', String(Math.abs(x1 - x0)));
    shape.setAttribute('height', String(Math.abs(y1 - y0)));
  }

  /** Draws a closed loop through `xy`, `x0, y0, x1, y1, …` in plot-area pixels, `count` vertices. */
  lasso(xy: Float64Array, count: number): void {
    const parts: string[] = [];
    for (let vertex = 0; vertex < count; vertex++) {
      parts.push(`${vertex === 0 ? 'M' : 'L'}${xy[vertex * 2].toFixed(1)},${xy[vertex * 2 + 1].toFixed(1)}`);
    }
    if (count > 0) parts.push('Z');
    this.#shape.setAttribute('d', parts.join(''));
  }

  /** Removes the outline. Idempotent. */
  remove(): void {
    this.#group.remove();
  }
}
