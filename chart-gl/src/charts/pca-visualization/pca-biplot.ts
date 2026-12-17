// The PCA chart's biplot overlay (FEAT-026 FR 5–7): one SVG arrow per loading vector, from the data
// origin to the loading times a scale, with the variable's label at the tip. Low-cardinality marks,
// so SVG rather than WebGL (AD-007). Drawn in plot-area pixels inside a nested <svg> sized to the
// plot area, which clips arrows that leave it without a clip-path id. Colours and fonts are set
// through CSSOM, labels through textContent (Architecture §11).
import { select, type Selection } from 'd3-selection';

import type { ChartTheme, PlotArea } from '../../core/plugin-api.js';
import type { PcaLoading } from './pca-visualization-options.js';

/** The arrowhead's length in CSS pixels, at most; shorter arrows get a shorter head. */
const HEAD_LENGTH = 8;
/** The gap between an arrow's tip and its label, in CSS pixels. */
const LABEL_GAP = 4;
/** The arrows' stroke width, in CSS pixels. */
const STROKE_WIDTH = 1.5;

/** Maps data coordinates to plot-area pixels: the view the arrows are drawn in. */
export interface BiplotView {
  readonly plotArea: PlotArea;
  /** The x domain shown, `[left, right]`. */
  readonly x: readonly [number, number];
  /** The y domain shown, `[bottom, top]`. */
  readonly y: readonly [number, number];
}

/** One arrow, in plot-area pixels. */
interface Arrow {
  /** The vector's position in the loadings, which keys its elements. */
  readonly position: number;
  readonly label: string;
  /** The line's start (the origin) and end (the head's base). */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** The head's triangle, as SVG path data, or `''` for an arrow too short to have one. */
  readonly head: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly anchor: 'start' | 'middle' | 'end';
  readonly baseline: 'hanging' | 'middle' | 'auto';
}

/** The arrows of every drawable vector: finite loadings only. */
function layoutArrows(loadings: readonly PcaLoading[], scale: number, view: BiplotView): Arrow[] {
  const { width, height } = view.plotArea;
  const [left, right] = view.x;
  const [bottom, top] = view.y;
  const scaleX = width / (right - left);
  const scaleY = height / (top - bottom);
  const originX = -left * scaleX;
  const originY = height + bottom * scaleY;
  const arrows: Arrow[] = [];
  for (let position = 0; position < loadings.length; position++) {
    const { label, x, y } = loadings[position];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const tipX = originX + x * scale * scaleX;
    const tipY = originY - y * scale * scaleY;
    const dx = tipX - originX;
    const dy = tipY - originY;
    const length = Math.hypot(dx, dy);
    // A zero-length vector points nowhere: its label sits at the origin, centred.
    const ux = length > 0 ? dx / length : 0;
    const uy = length > 0 ? dy / length : 0;
    const headLength = Math.min(HEAD_LENGTH, length * 0.4);
    const baseX = tipX - ux * headLength;
    const baseY = tipY - uy * headLength;
    const halfWidth = headLength / 2;
    const head =
      headLength > 0.5
        ? `M${tipX},${tipY}L${baseX - uy * halfWidth},${baseY + ux * halfWidth}L${baseX + uy * halfWidth},${baseY - ux * halfWidth}Z`
        : '';
    arrows.push({
      position,
      label,
      x1: originX,
      y1: originY,
      x2: baseX,
      y2: baseY,
      head,
      labelX: tipX + ux * LABEL_GAP,
      labelY: tipY + uy * LABEL_GAP,
      // The label extends away from the arrow, so it doesn't cover it.
      anchor: ux > 0.3 ? 'start' : ux < -0.3 ? 'end' : 'middle',
      baseline: uy > 0.3 ? 'hanging' : uy < -0.3 ? 'auto' : 'middle',
    });
  }
  return arrows;
}

/** The biplot's SVG nodes, in a chart-type plugin's SVG group. */
export class Biplot {
  readonly #root: Selection<SVGSVGElement, unknown, null, undefined>;

  constructor(svgGroup: SVGGElement) {
    // A nested <svg> clips its content to its viewport, so arrows past the plot area are cut there.
    this.#root = select(svgGroup)
      .append('svg')
      .attr('class', 'pca-biplot')
      .style('overflow', 'hidden')
      .style('pointer-events', 'none');
  }

  /**
   * Draws `loadings`, multiplied by `scale`, in `view`, or nothing without a scale or a view with
   * size. Elements are kept per vector position, so a redraw only moves them.
   */
  draw(loadings: readonly PcaLoading[], scale: number | undefined, view: BiplotView | undefined, theme: ChartTheme): void {
    const valid =
      scale !== undefined &&
      view !== undefined &&
      view.plotArea.width > 0 &&
      view.plotArea.height > 0 &&
      view.x[1] > view.x[0] &&
      view.y[1] > view.y[0];
    const arrows = valid ? layoutArrows(loadings, scale, view) : [];
    if (valid) {
      const { left, top, width, height } = view.plotArea;
      this.#root.attr('x', left).attr('y', top).attr('width', width).attr('height', height);
    }
    const fontFamily = theme.fontFamily.trim() === '' ? null : theme.fontFamily;

    const groups = this.#root
      .selectAll<SVGGElement, Arrow>('g.pca-loading')
      .data(arrows, (arrow) => String(arrow.position))
      .join((enter) => {
        const group = enter.append('g').attr('class', 'pca-loading');
        group.append('line').style('stroke-linecap', 'round');
        group.append('path');
        group.append('text');
        return group;
      });

    groups
      .select<SVGLineElement>('line')
      .attr('x1', (arrow) => arrow.x1)
      .attr('y1', (arrow) => arrow.y1)
      .attr('x2', (arrow) => arrow.x2)
      .attr('y2', (arrow) => arrow.y2)
      .style('stroke', theme.axisColor)
      .style('stroke-width', `${STROKE_WIDTH}px`);
    groups
      .select<SVGPathElement>('path')
      .attr('d', (arrow) => (arrow.head === '' ? null : arrow.head))
      .style('fill', theme.axisColor);
    groups
      .select<SVGTextElement>('text')
      .attr('x', (arrow) => arrow.labelX)
      .attr('y', (arrow) => arrow.labelY)
      .attr('text-anchor', (arrow) => arrow.anchor)
      .attr('dominant-baseline', (arrow) => arrow.baseline)
      .style('fill', theme.textColor)
      .style('font-size', `${theme.fontSize}px`)
      .style('font-family', () => fontFamily)
      // Text only, never HTML (Architecture §11).
      .text((arrow) => arrow.label);
  }

  /** Removes every node it created. */
  remove(): void {
    this.#root.remove();
  }
}
