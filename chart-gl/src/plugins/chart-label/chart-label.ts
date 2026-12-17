// Axis titles (FEAT-011): an x title below the x axis and a y title rotated at the left edge.
// Extracted from time-chart's `plugins/axis-labels-plugin.ts`. Legacy removed and recreated both
// titles 10 ms after every update, coloured them from the host's CSS `color` and styled them
// through a built `style` string; here they're kept, moved only when the layout changes, coloured
// from the theme, and styled through attributes (Architecture §11, §12).
import { select } from 'd3-selection';

import type { FeaturePlugin, PluginContext, PluginInstance } from '../../core/plugin-api.js';
import {
  resolveChartLabelOptions,
  sameLabelOptions,
  type ChartLabelOptions,
  type ResolvedChartLabelOptions,
} from './chart-label-options.js';

function installChartLabel(ctx: PluginContext, initialOptions: ChartLabelOptions): PluginInstance<undefined, ChartLabelOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartLabelOptions = resolveChartLabelOptions(initialOptions, subject);

  const root = select(ctx.svgGroup).append('g').attr('class', 'chart-label');

  /** The title to draw on `axis`: this plugin's own, else the chart type's, else none (`''`). */
  const titleOf = (axis: 'x' | 'y'): string =>
    (axis === 'x' ? options.xTitle : options.yTitle) ?? ctx.viewport.axisTitle(axis) ?? '';
  // The titles last drawn, so a frame redraws only when a chart type's title changed.
  let drawnX = '';
  let drawnY = '';

  /** Places, styles and fills both titles, creating or removing each as its text requires. */
  const draw = (): void => {
    drawnX = titleOf('x');
    drawnY = titleOf('y');
    const { width, height, plotArea } = ctx.layout;
    const hasSize = plotArea.width > 0 && plotArea.height > 0;
    const { textColor, fontFamily } = ctx.theme;
    const { fontSize, xOffset, yOffset } = options;

    // The x axis' line is the plot area's bottom edge. Legacy placement: a negative offset puts
    // the text's top about |offset| below it, a positive one its baseline that far above it.
    const axisY = plotArea.top + plotArea.height;
    const xBaseline = xOffset < 0 ? axisY - xOffset + fontSize : axisY - xOffset;
    // Centred on the whole chart, as in legacy (FEAT-011 §20, working assumption).
    const centreX = width / 2;
    const centreY = height / 2;

    const titles = root
      .selectAll<SVGTextElement, 'x' | 'y'>('text')
      .data(
        hasSize ? (['x', 'y'] as const).filter((axis) => (axis === 'x' ? drawnX : drawnY) !== '') : [],
        (axis) => axis,
      )
      .join('text')
      .attr('class', (axis) => `${axis}-title`)
      .attr('text-anchor', 'middle')
      .attr('font-size', fontSize)
      .attr('font-weight', 'bold')
      .attr('font-family', fontFamily.trim() === '' ? null : fontFamily)
      .attr('fill', textColor)
      .attr('x', (axis) => (axis === 'x' ? centreX : yOffset))
      .attr('y', (axis) => (axis === 'x' ? xBaseline : centreY))
      .attr('transform', (axis) => (axis === 'x' ? null : `rotate(-90,${yOffset},${centreY})`));
    // Text only, never HTML (Architecture §11).
    titles.text((axis) => (axis === 'x' ? drawnX : drawnY));
  };

  // The titles depend on the layout, the theme, the options and the chart type's titles, never on
  // the view, so they're drawn when one of those changes (FR 18). A chart type's title change
  // requests a frame; frames otherwise compare two strings and leave the titles alone.
  ctx.on('resize', draw);
  ctx.on('theme', draw);
  ctx.on('frame', () => {
    if (titleOf('x') !== drawnX || titleOf('y') !== drawnY) draw();
  });
  draw();

  return {
    update(next) {
      const resolved = resolveChartLabelOptions(next, subject);
      if (sameLabelOptions(options, resolved)) return;
      options = resolved;
      draw();
    },

    dispose() {
      root.remove();
    },
  };
}

/**
 * Axis titles for Cartesian charts: an x title centred below the x axis and a y title rotated
 * −90° near the left edge, centred vertically (FEAT-011). Both are bold SVG text in the chart's
 * SVG overlay, in the theme's `textColor` and `fontFamily` (`--chartgl-text-color`,
 * `--chartgl-font-family`), and follow `refreshTheme()`.
 *
 * Titles are rendered as text only, never as HTML. Both are centred on the whole chart, not on the
 * plot area, as time-chart did.
 *
 * **Titles from the chart type.** An axis without a title of its own here takes the title the
 * chart-type plugin supplies, if any: the PCA chart supplies `"PC1 (42.3%)"`-style titles this way
 * (`ctx.viewport.setAxisTitle`). A title given here always wins; an empty string draws no title on
 * that axis, even when the chart type supplies one. A title that's empty after this isn't drawn.
 *
 * **Layout.** The titles sit in the chart's padding, which they don't resize. The default offsets
 * put the x title below the tick labels and the y title left of them, so give the chart room for
 * both, such as `padding={{ bottom: 45, left: 60 }}`; otherwise the titles are clipped.
 *
 * **Redraws.** The titles move when the chart is resized, and restyle when the theme, the options
 * or the chart type's titles change. They don't depend on the view, so zooming, panning and
 * hovering never touch them.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It removes everything it drew when it's removed.
 *
 * @param options - See {@link ChartLabelOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartLabel'` unless {@link ChartLabelOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   padding={{ bottom: 45, left: 60 }}
 *   plugins={[lineChart(), chartTicks(), chartLabel({ xTitle: 'Step', yTitle: 'Loss' })]}
 *   series={series}
 * />
 * ```
 */
export function chartLabel<const TName extends string = 'chartLabel'>(
  options: ChartLabelOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartLabelOptions<TName>> {
  return {
    name: options.name ?? ('chartLabel' as TName),
    type: 'chartLabel',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartLabel(ctx, installOptions),
  };
}
