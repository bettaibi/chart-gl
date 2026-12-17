// The grid (FEAT-011): dashed horizontal and vertical lines across the plot area, and an optional
// emphasized zero line. Extracted from time-chart's `plugins/grid-plugin.ts`, with the changes the
// architecture asks for: it redraws only when the view, the size, the theme or its options change
// (Architecture §12), and its colours default to the theme's (FEAT-008). Lines sit at the scales'
// tick values rather than at even fractions of the domain, so they line up with `chartTicks`
// (FEAT-011 §20, working assumption).
import type { ScaleLinear, ScaleTime } from 'd3-scale';
import { select, type Selection } from 'd3-selection';

import type {
  CartesianViewportState,
  ChartLayout,
  ChartTheme,
  FeaturePlugin,
  PluginContext,
  PluginInstance,
  ScaleType,
  ViewportState,
  XScale,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  resolveChartGridOptions,
  sameGridOptions,
  type ChartGridOptions,
  type ResolvedChartGridOptions,
  type ResolvedLineStyle,
} from './chart-grid-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

type GroupSelection = Selection<SVGGElement, unknown, null, undefined>;

/** The values of a scale's ticks for `count`, as numbers. Index axes keep whole categories only. */
function tickValues(scale: XScale, type: ScaleType, count: number | undefined): number[] {
  if (type === 'time') return (scale as ScaleTime<number, number>).ticks(count ?? 10).map(Number);
  const values = (scale as ScaleLinear<number, number>).ticks(count);
  return type === 'index' ? values.filter((value) => Number.isInteger(value)) : values;
}

/**
 * The offset d3-axis adds to tick positions, so grid lines land on the same pixels as the ticks:
 * half a pixel on standard displays, which keeps 1-pixel lines crisp, none on high-density ones.
 */
function pixelOffset(document: Document): number {
  const ratio = document.defaultView?.devicePixelRatio ?? 1;
  return ratio > 1 ? 0 : 0.5;
}

function installChartGrid(ctx: PluginContext, initialOptions: ChartGridOptions): PluginInstance<undefined, ChartGridOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report a colour option the browser doesn't accept. It then follows the theme. */
  const checkColors = (resolved: ResolvedChartGridOptions): ResolvedChartGridOptions => {
    const check = (style: ResolvedLineStyle | undefined, key: string): ResolvedLineStyle | undefined => {
      if (style?.color === undefined || ctx.parseColor(style.color) !== undefined) return style;
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError('INVALID_DATA', `${subject}: "${key}" isn't a CSS colour the browser accepts; the theme's colour is used.`),
        );
      }
      return { ...style, color: undefined };
    };
    const grid = check(resolved.grid, 'color') ?? resolved.grid;
    return { ...resolved, grid, zeroLine: check(resolved.zeroLine, 'zeroLine.color') };
  };

  let options = checkColors(resolveChartGridOptions(initialOptions, subject));

  const root = select(ctx.svgGroup).append('g').attr('class', 'chart-grid');
  const horizontal = root.append('g').attr('class', 'horizontal-grid');
  const vertical = root.append('g').attr('class', 'vertical-grid');
  const zero = root.append('g').attr('class', 'zero-line');

  // What the grid was last drawn for. A frame redraws only when one of these changed (FR 15).
  let drawnState: ViewportState | undefined;
  let drawnLayout: ChartLayout | undefined;
  let drawnTheme: ChartTheme | undefined;
  let dirty = true;

  /** Sets a group's stroke, inherited by its lines, through attributes (Architecture §11). */
  const applyStyle = (group: GroupSelection, style: ResolvedLineStyle, fallbackColor: string): void => {
    group
      .attr('stroke', style.color ?? fallbackColor)
      .attr('stroke-width', style.lineWidth)
      .attr('stroke-opacity', style.opacity)
      .attr('stroke-dasharray', style.dashArray === '' ? null : style.dashArray);
  };

  /** Draws one line per position: horizontal at y positions, or vertical at x positions. */
  const drawLines = (group: GroupSelection, orientation: 'horizontal' | 'vertical', positions: readonly number[]): void => {
    const { left, top, width, height } = ctx.layout.plotArea;
    const lines = group
      .selectAll<SVGLineElement, number>('line')
      .data(positions)
      .join('line');
    if (orientation === 'horizontal') {
      lines.attr('x1', left).attr('x2', left + width).attr('y1', (y) => y).attr('y2', (y) => y);
    } else {
      lines.attr('y1', top).attr('y2', top + height).attr('x1', (x) => x).attr('x2', (x) => x);
    }
  };

  const clear = (): void => {
    for (const group of [horizontal, vertical, zero]) {
      if (group.node()?.firstChild != null) group.selectAll('*').remove();
    }
  };

  const draw = (state: CartesianViewportState): void => {
    const scales = ctx.viewport.scales;
    const { plotArea } = ctx.layout;
    if (scales.coordinateSystem !== 'cartesian' || !(plotArea.width > 0 && plotArea.height > 0)) {
      clear();
      return;
    }
    const theme = ctx.theme;
    const offset = pixelOffset(ctx.svgGroup.ownerDocument);
    // Lines stay inside the plot area: ticks are within the domain, which spans it exactly.
    const inside = (low: number, high: number) => (position: number) => position >= low - 1 && position <= high + 1;

    const ys = options.showHorizontal
      ? tickValues(scales.y, state.y.type, options.yTicks)
          .map((value) => scales.y(value) + offset)
          .filter(inside(plotArea.top, plotArea.top + plotArea.height))
      : [];
    const xs = options.showVertical
      ? tickValues(scales.x, state.x.type, options.xTicks)
          .map((value) => scales.x(value) + offset)
          .filter(inside(plotArea.left, plotArea.left + plotArea.width))
      : [];
    const [yLower, yUpper] = state.y.domain;
    const zeroYs = options.zeroLine !== undefined && yLower <= 0 && yUpper >= 0 ? [scales.y(0) + offset] : [];

    applyStyle(horizontal, options.grid, theme.gridColor);
    applyStyle(vertical, options.grid, theme.gridColor);
    if (options.zeroLine !== undefined) applyStyle(zero, options.zeroLine, theme.axisColor);
    drawLines(horizontal, 'horizontal', ys);
    drawLines(vertical, 'vertical', xs);
    drawLines(zero, 'horizontal', zeroYs);
  };

  // Drawn in the frame, after the viewport step has committed this frame's domains and fitted the
  // scales' ranges to the layout, so the grid moves on the same frame as the data.
  ctx.on('frame', () => {
    const state = ctx.viewport.state;
    const layout = ctx.layout;
    const theme = ctx.theme;
    if (!dirty && state === drawnState && layout === drawnLayout && theme === drawnTheme) return;
    dirty = false;
    drawnState = state;
    drawnLayout = layout;
    drawnTheme = theme;
    if (state.coordinateSystem === 'cartesian') draw(state);
    else clear();
  });

  ctx.requestUpdate();

  return {
    update(next) {
      const resolved = checkColors(resolveChartGridOptions(next, subject));
      if (sameGridOptions(options, resolved)) return;
      options = resolved;
      dirty = true;
      ctx.requestUpdate();
    },

    dispose() {
      root.remove();
    },
  };
}

/**
 * A grid for Cartesian charts: horizontal lines at the y axis' tick values and vertical lines at
 * the x axis' tick values, across the plot area, plus an optional emphasized line at y = 0
 * (FEAT-011). Drawn as SVG lines in the chart's SVG overlay.
 *
 * **Placement.** Lines sit at the scales' tick values for the {@link ChartGridOptions.xTicks} and
 * {@link ChartGridOptions.yTicks} hints, whose defaults match `chartTicks`'. With both plugins at
 * their defaults, every line therefore sits on a tick on `linear` and `time` axes. On an `index`
 * axis, lines sit at whole categories, while `chartTicks` thins its labels to what fits, so there
 * the labelled ticks are a subset of the lines only when both are given the same count hint.
 *
 * **Style.** Lines are dashed `2,2`, 1 pixel wide at opacity 0.5, in the theme's `gridColor`
 * (`--chartgl-grid-color`). The zero line, off by default, is solid, 1 pixel wide and opaque, in
 * the theme's `axisColor`. Every one of these is an option, and the theme colours follow
 * `refreshTheme()`. A colour the browser doesn't accept is reported as `INVALID_DATA` in
 * development builds, and the theme's colour is used.
 *
 * **Layering.** The grid is SVG, and the chart's SVG overlay sits above its GPU canvas, so the
 * lines are drawn over GPU-drawn marks such as `lineChart`'s, faintly at the default opacity. Among
 * SVG-drawn content, plugins draw in array order: put `chartGrid` before other plugins to keep it
 * beneath their SVG.
 *
 * **Redraws.** The grid is redrawn when the viewport's domains or scale types change, on the same
 * frame as the data, when the chart is resized, and when the theme or the options change. Other
 * frames don't touch its DOM.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It removes everything it drew when it's removed.
 *
 * @param options - See {@link ChartGridOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartGrid'` unless {@link ChartGridOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[chartGrid({ zeroLine: true }), lineChart(), chartTicks()]}
 *   series={series}
 * />
 * ```
 */
export function chartGrid<const TName extends string = 'chartGrid'>(
  options: ChartGridOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartGridOptions<TName>> {
  return {
    name: options.name ?? ('chartGrid' as TName),
    type: 'chartGrid',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartGrid(ctx, installOptions),
  };
}
