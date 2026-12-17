// The axes (FEAT-011): an x axis along the bottom of the plot area and a y axis along its left,
// with d3-axis tick marks and plain-text labels. Extracted from time-chart's `plugins/d3Axis.ts`,
// with three changes the architecture asks for: it redraws only when the view, the size, the theme
// or its options change (Architecture §12), it takes its colours and font from the theme
// (FEAT-008), and it labels index axes with the chart type's categories, thinned so they never
// overlap. Legacy's `${x}` tick format, which defeated time formatting, isn't carried over.
import { axisBottom, axisLeft, type Axis } from 'd3-axis';
import type { NumberValue } from 'd3-scale';
import { select, type Selection } from 'd3-selection';

import type {
  CartesianAxis,
  CartesianScales,
  CartesianViewportState,
  ChartLayout,
  ChartTheme,
  FeaturePlugin,
  PluginContext,
  PluginInstance,
  ViewportState,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  resolveChartTicksOptions,
  sameTicksOptions,
  type ChartTicksOptions,
  type ResolvedChartTicksOptions,
} from './chart-ticks-options.js';
import { computeAxisTicks, type AxisTicks } from './tick-values.js';
import { createTextWidthMeasurer } from './text-width.js';

/** A line of tick text, as a multiple of the font size: how much room a y label takes. */
const LINE_HEIGHT = 1.2;
/** The narrowest an x label can be, as a multiple of the font size: about one glyph. */
const MIN_GLYPH_WIDTH = 0.5;

type GroupSelection = Selection<SVGGElement, unknown, null, undefined>;

/** What the plugin keeps per axis. */
interface AxisEntry {
  readonly axis: CartesianAxis;
  readonly group: GroupSelection;
  /** The ticks last drawn, or `undefined` when the axis is empty. */
  drawn: AxisTicks | undefined;
  /** Whether the formatter threw at the last attempt: reported once per run of failures. */
  failing: boolean;
}

function installChartTicks(ctx: PluginContext, initialOptions: ChartTicksOptions): PluginInstance<undefined, ChartTicksOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartTicksOptions = resolveChartTicksOptions(initialOptions, subject);

  const root = select(ctx.svgGroup).append('g').attr('class', 'chart-ticks');
  const createEntry = (axis: CartesianAxis): AxisEntry => ({
    axis,
    group: root.append('g').attr('class', `${axis}-axis`),
    drawn: undefined,
    failing: false,
  });
  const entries: Readonly<Record<CartesianAxis, AxisEntry>> = { x: createEntry('x'), y: createEntry('y') };
  const measurer = createTextWidthMeasurer(ctx.svgGroup.ownerDocument);

  // What the axes were last drawn for. A frame redraws only when one of these changed (FR 9).
  let drawnState: ViewportState | undefined;
  let drawnLayout: ChartLayout | undefined;
  let drawnTheme: ChartTheme | undefined;
  let dirty = true;

  const clearAxis = (entry: AxisEntry): void => {
    entry.drawn = undefined;
    // Already empty: no DOM change.
    if (entry.group.node()?.firstChild == null) return;
    entry.group.selectAll('*').remove();
  };

  const drawAxis = (entry: AxisEntry, state: CartesianViewportState, scales: CartesianScales): void => {
    const { axis, group } = entry;
    const { plotArea } = ctx.layout;
    const theme = ctx.theme;
    const scale = axis === 'x' ? scales.x : scales.y;

    let ticks: AxisTicks;
    try {
      ticks = computeAxisTicks({
        axis,
        scale,
        type: state[axis].type,
        domain: state[axis].domain,
        length: axis === 'x' ? plotArea.width : plotArea.height,
        count: axis === 'x' ? options.xTicks : options.yTicks,
        format: axis === 'x' ? options.xFormat : options.yFormat,
        categoryLabel: (index) => ctx.viewport.indexLabel(axis, index),
        labelExtent: axis === 'x' ? (label) => measurer.width(label) : () => theme.fontSize * LINE_HEIGHT,
        minLabelExtent: theme.fontSize * (axis === 'x' ? MIN_GLYPH_WIDTH : LINE_HEIGHT),
      });
    } catch (error) {
      // The formatter threw: keep what's drawn (§14), and report once until a redraw succeeds.
      if (!entry.failing) {
        entry.failing = true;
        ctx.reportError(
          new ChartGLError(
            'PLUGIN_FAILED',
            `${subject}: the ${axis} tick formatter threw; the ${axis} axis keeps its previous labels.`,
            { cause: error },
          ),
        );
      }
      return;
    }
    entry.failing = false;
    entry.drawn = ticks;

    const labelByValue = new Map<number, string>();
    ticks.values.forEach((value, index) => labelByValue.set(value, ticks.labels[index]));
    const generator: Axis<NumberValue> = (axis === 'x' ? axisBottom<NumberValue> : axisLeft<NumberValue>)(scale)
      .tickValues(ticks.values)
      .tickFormat((value) => labelByValue.get(Number(value)) ?? '');

    group.attr(
      'transform',
      axis === 'x' ? `translate(0,${plotArea.top + plotArea.height})` : `translate(${plotArea.left},0)`,
    );
    group.call(generator);
    // d3-axis strokes the domain line and tick marks with `currentColor`, and sets its own font on
    // the group when it first draws: replace both with the theme's, through attributes and CSSOM.
    group
      .style('color', theme.axisColor)
      .attr('font-size', theme.fontSize)
      .attr('font-family', theme.fontFamily.trim() === '' ? null : theme.fontFamily);
    group.selectAll('.tick text').attr('fill', theme.textColor);
  };

  /** Whether an index axis' category labels changed under the ticks drawn, without a viewport change. */
  const categoryLabelsChanged = (state: CartesianViewportState): boolean =>
    (['x', 'y'] as const).some((axis) => {
      const drawn = entries[axis].drawn;
      if (state[axis].type !== 'index' || drawn?.categoryLabels === undefined) return false;
      return drawn.values.some((value, index) => ctx.viewport.indexLabel(axis, value) !== drawn.categoryLabels?.[index]);
    });

  const draw = (): void => {
    const state = ctx.viewport.state;
    const scales = ctx.viewport.scales;
    const { plotArea } = ctx.layout;
    // Nothing to draw on: a polar chart (the host rejects the plugin there), or a host without size.
    if (
      state.coordinateSystem !== 'cartesian' ||
      scales.coordinateSystem !== 'cartesian' ||
      !(plotArea.width > 0 && plotArea.height > 0)
    ) {
      clearAxis(entries.x);
      clearAxis(entries.y);
      return;
    }
    measurer.setFont(ctx.theme.fontSize, ctx.theme.fontFamily);
    if (options.showX) drawAxis(entries.x, state, scales);
    else clearAxis(entries.x);
    if (options.showY) drawAxis(entries.y, state, scales);
    else clearAxis(entries.y);
  };

  // Drawn in the frame, after the viewport step has committed this frame's domains and fitted the
  // scales' ranges to the layout, so the axes move on the same frame as the data (FR 9).
  ctx.on('frame', () => {
    const state = ctx.viewport.state;
    const layout = ctx.layout;
    const theme = ctx.theme;
    const changed =
      dirty ||
      state !== drawnState ||
      layout !== drawnLayout ||
      theme !== drawnTheme ||
      (state.coordinateSystem === 'cartesian' && categoryLabelsChanged(state));
    if (!changed) return;
    dirty = false;
    drawnState = state;
    drawnLayout = layout;
    drawnTheme = theme;
    draw();
  });

  // New data can bring new categories without moving the view.
  ctx.on('data', (signal) => {
    if (signal.type !== 'data') return;
    const state = ctx.viewport.state;
    if (state.coordinateSystem === 'cartesian' && (state.x.type === 'index' || state.y.type === 'index')) dirty = true;
  });

  ctx.requestUpdate();

  return {
    update(next) {
      const resolved = resolveChartTicksOptions(next, subject);
      if (sameTicksOptions(options, resolved)) return;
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
 * Axes for Cartesian charts: an x axis along the bottom edge of the plot area and a y axis along
 * its left edge, each with tick marks and tick labels, drawn with d3-axis in the chart's SVG
 * overlay (FEAT-011).
 *
 * **Ticks.** Tick values are the axes' data values:
 * - a `linear` axis uses d3's ticks and number format;
 * - a `time` axis uses d3's time ticks and multi-scale time format, so labels read as hours when
 *   a day is in view and as months when a year is;
 * - an `index` axis has ticks at whole categories only, labelled with the category labels the
 *   chart type supplies through the viewport's index labels (`ctx.viewport.setIndexLabels`), or
 *   with the position as a number when it supplies none. When labels would overlap, only every
 *   2nd, 5th, 10th, 20th, … category is labelled, so no two overlap; zooming in labels more, until
 *   every category in view has its label. Hidden labels are never created, so 4,096 categories
 *   cost as many label nodes as fit on screen.
 *
 * Per axis, {@link ChartTicksOptions.xTicks} hints at the number of ticks and
 * {@link ChartTicksOptions.xFormat} formats the labels. Labels, category labels included, are
 * rendered as text only, never as HTML.
 *
 * **Layout.** The axes sit in the chart's padding, which they don't resize: long labels are clipped
 * by it. Give the chart a `padding` wide enough for your labels.
 *
 * **Theme.** Axis lines and tick marks take the theme's `axisColor`, labels its `textColor`,
 * `fontFamily` and `fontSize` (`--chartgl-axis-color`, `--chartgl-text-color`,
 * `--chartgl-font-family`, `--chartgl-font-size`). They follow `refreshTheme()`.
 *
 * **Redraws.** The axes are redrawn when the viewport's domains or scale types change, on the same
 * frame as the data, when the chart is resized, and when the theme or the options change. Frames
 * that change none of these, such as hover-only frames, don't touch the axes' DOM.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It does nothing until a chart installs it, and removes everything it drew
 * when it's removed.
 *
 * @param options - See {@link ChartTicksOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartTicks'` unless {@link ChartTicksOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks({ yTicks: 5, yFormat: (value) => `${value} ms` })]}
 *   series={series}
 * />
 * ```
 */
export function chartTicks<const TName extends string = 'chartTicks'>(
  options: ChartTicksOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartTicksOptions<TName>> {
  return {
    name: options.name ?? ('chartTicks' as TName),
    type: 'chartTicks',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartTicks(ctx, installOptions),
  };
}
