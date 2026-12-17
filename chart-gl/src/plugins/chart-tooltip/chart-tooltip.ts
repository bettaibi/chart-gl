// The tooltip (FEAT-013): a panel next to the pointer listing what is under it. Extracted from
// time-chart's `plugins/tooltip-chart-plugin.ts`, with the changes the architecture asks for:
// - it's driven by the core's `hover` event, so by every chart type's `hitTest`, and knows no chart
//   type (Architecture §7, §9; AD-004). Rows show the nearest point of each series as hit-tested,
//   not a value interpolated at the pointer's x (FEAT-013 §20, nearest points until decided);
// - rows are updated in place, where legacy rebuilt them on every model update (Architecture §12);
// - colours and font come from the theme (FEAT-008), and every string goes in as text (§11).
import type {
  FeaturePlugin,
  Hit,
  HoverEvent,
  PlotPoint,
  PluginContext,
  PluginInstance,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  resolveChartTooltipOptions,
  sameTooltipOptions,
  type ChartTooltipOptions,
  type ResolvedChartTooltipOptions,
} from './chart-tooltip-options.js';
import { defaultXLabel, formatNumber, rowValue } from './tooltip-format.js';
import { isDomNode, TooltipPanel, type TooltipHeaderModel, type TooltipRowModel } from './tooltip-panel.js';

// Replaced by bundlers in consumer builds (Architecture §11): production builds drop the
// development check on the content function's result.
declare const process: { readonly env: { readonly NODE_ENV?: string } };

function installChartTooltip(
  ctx: PluginContext,
  initialOptions: ChartTooltipOptions,
): PluginInstance<undefined, ChartTooltipOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartTooltipOptions = resolveChartTooltipOptions(initialOptions, subject);

  const panel = new TooltipPanel(ctx.htmlContainer);
  panel.applyTheme(ctx.theme);

  /** The latest `hover` event, shown again when the options change under a stationary pointer. */
  let latest: HoverEvent | undefined;
  /** Whether the last render threw: a run of failures is reported once (FEAT-005 item 5). */
  let failing = false;
  /** The consumer function being called, named in the report when it throws. */
  let calling = '';

  /** The header on Cartesian charts: the x label and the pointer's x in data space (FR 5, FR 7). */
  const buildHeader = (pointer: PlotPoint): TooltipHeaderModel | undefined => {
    const state = ctx.viewport.state;
    if (state.coordinateSystem !== 'cartesian') return undefined;
    const { width } = ctx.layout.plotArea;
    const [left, right] = state.x.domain;
    // The pointer's x, not each hit's: hits of different series can sit at different x (§20).
    const value = width > 0 ? left + (pointer.x / width) * (right - left) : left;
    const scaleType = state.x.type;
    const defaultLabel = defaultXLabel(value, scaleType, (index) => ctx.viewport.indexLabel('x', index));
    calling = 'xFormat';
    const label = options.xFormat === undefined ? defaultLabel : String(options.xFormat(value, { scaleType, defaultLabel }));
    return { label: options.xLabel, value: label };
  };

  /** One row per hit, in the aggregate's order: plugin order, then each plugin's (FR 6). */
  const buildRow = (hit: Hit): TooltipRowModel => {
    const series = ctx.getSeries(hit.seriesId);
    let value = '';
    const shown = rowValue(hit);
    if (shown !== undefined) {
      const defaultLabel = formatNumber(shown.value);
      calling = 'valueFormat';
      value =
        options.valueFormat === undefined
          ? defaultLabel
          : String(options.valueFormat(shown.value, { hit, key: shown.key, defaultLabel }));
    }
    let label = '';
    if (options.getPointLabel !== undefined) {
      calling = 'getPointLabel';
      const pointLabel = options.getPointLabel(hit.seriesId, hit.index, hit);
      label = pointLabel === undefined || pointLabel === null ? '' : String(pointLabel);
    }
    return {
      // An item's own label and colour, such as a pie slice's, win over its series'.
      color: hit.color ?? series?.color ?? '',
      name: hit.label ?? series?.name ?? hit.seriesId,
      label,
      value,
    };
  };

  /** Writes the content. Returns whether there's something to show. */
  const writeContent = (pointer: PlotPoint, hits: readonly Hit[]): boolean => {
    if (options.content === undefined) {
      const header = buildHeader(pointer);
      const rows = hits.map(buildRow);
      // Built in full before anything is written, so a throwing formatter leaves no half-written rows.
      panel.showDefault(header, rows, options.getPointLabel !== undefined);
      return true;
    }
    calling = 'content';
    const content: unknown = options.content(hits, pointer);
    if (typeof content === 'string' || isDomNode(content)) {
      panel.showCustom(content);
      return true;
    }
    if (process.env.NODE_ENV !== 'production') {
      throw new ChartGLError(
        'INVALID_DATA',
        `${subject}: the "content" function returned neither a DOM Node nor a string; the tooltip is hidden.`,
      );
    }
    return false;
  };

  const render = (event: HoverEvent): void => {
    const { pointer, hits } = event;
    // Hidden when the pointer left, and when nothing is under it (FR 2).
    if (pointer === null || hits.length === 0) {
      panel.hide();
      return;
    }
    let shown: boolean;
    try {
      shown = writeContent(pointer, hits);
    } catch (error) {
      // Hidden for this frame; the next hover tries again (§14). Never logs hit values (§12).
      panel.hide();
      if (!failing) {
        failing = true;
        ctx.reportError(
          error instanceof ChartGLError
            ? error
            : new ChartGLError('PLUGIN_FAILED', `${subject}: the "${calling}" function threw; the tooltip is hidden.`, {
                cause: error,
              }),
        );
      }
      return;
    }
    failing = false;
    if (!shown) {
      panel.hide();
      return;
    }
    const { plotArea, width, height } = ctx.layout;
    panel.showAt(plotArea.left + pointer.x, plotArea.top + pointer.y, width, height, options.offset);
  };

  // The `hover` event is emitted at most once per animation frame, so the panel changes at most
  // once per frame (FR 12). It also comes again when data, styles, the viewport or the layout
  // change under a stationary pointer, which keeps names, colours and placement current.
  ctx.onChartEvent('hover', (event) => {
    latest = event;
    render(event);
  });
  ctx.on('theme', (theme) => panel.applyTheme(theme));

  return {
    update(next) {
      const resolved = resolveChartTooltipOptions(next, subject);
      if (sameTooltipOptions(options, resolved)) return;
      options = resolved;
      if (latest !== undefined) render(latest);
    },

    dispose() {
      panel.remove();
    },
  };
}

/**
 * A tooltip: a small panel next to the pointer listing what is under it (FEAT-013). It works with
 * every chart type, Cartesian or polar, because it shows the hits chart types return from
 * `hitTest`, which the chart sends in its `hover` event: on a line chart the nearest point of each
 * visible series, on a scatter chart the nearest point, on a pie chart the hovered slice.
 *
 * **Default content.** On Cartesian charts, a header holds the x label (`'X'` by default) and the
 * pointer's position on the x axis: a number on a `linear` axis, a date and time on a `time` axis,
 * a category label on an `index` axis. Polar charts have no header. Then comes one row per hit, in
 * chart-type plugin order and then series order. Each row shows a swatch in the series' colour, the
 * series' name, an optional per-point label, and the hit's `y` value (or `value`, for items such as
 * pie slices), in the browser's locale number format. An item with its own label and colour, such
 * as a pie slice, shows those instead of its series'. Hidden series and items produce no hits, so
 * no rows.
 *
 * **Customising.** {@link ChartTooltipOptions.xFormat} and {@link ChartTooltipOptions.valueFormat}
 * format the values, {@link ChartTooltipOptions.getPointLabel} adds a label looked up by series
 * and point index, such as a design ID, and {@link ChartTooltipOptions.content} replaces the whole
 * content with a DOM node you build, or a string.
 *
 * **Text, never HTML.** Series names, item labels, category labels, point labels, formatter output
 * and string content are all rendered as text: a series named `<b>Loss</b>` shows those eleven
 * characters. There's no HTML-string option; build a `Node` for rich content.
 *
 * **Placement.** The panel sits {@link ChartTooltipOptions.offset} pixels above and to the left of
 * the pointer, flips to the pointer's other side where it would overflow the chart, and is clamped
 * to stay inside it. It never intercepts pointer events, so hovering, panning and zooming go through
 * it. It's shown while something is under the pointer, and hidden when the pointer leaves the plot
 * area or nothing is under it. It updates at most once per animation frame, never through React.
 * With many series it grows as tall as it needs: all rows are shown.
 *
 * **Errors.** A formatter, label function or content function that throws is reported through the
 * chart's `error` event as `PLUGIN_FAILED`, naming the plugin and the option, once per run of
 * failures; the panel is hidden for that frame and the next hover tries again. In development
 * builds, a content function returning neither a node nor a string is reported as `INVALID_DATA`;
 * production builds hide the panel for that frame.
 *
 * **Theme and parts.** The panel takes the theme's tooltip colours and font
 * (`--chartgl-tooltip-background`, `--chartgl-tooltip-border-color`, `--chartgl-tooltip-text-color`,
 * `--chartgl-font-family`, `--chartgl-font-size`) and follows `refreshTheme()`. Host CSS styles it
 * through these shadow parts: `tooltip` (the panel), `tooltip-header`, `tooltip-row`,
 * `tooltip-swatch`, `tooltip-name`, `tooltip-label`, `tooltip-value`, and `tooltip-content` (the
 * container of custom content). For example `.my-chart::part(tooltip) { border-radius: 6px; }`.
 *
 * The tooltip is pointer-only: it isn't keyboard-reachable and screen readers don't announce it.
 * It removes its panel and listeners when it's removed.
 *
 * @param options - See {@link ChartTooltipOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartTooltip'` unless {@link ChartTooltipOptions.name}
 *   says otherwise. Its options can change on every render: `update` applies them without
 *   reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     lineChart(),
 *     chartTicks(),
 *     chartTooltip({
 *       valueFormat: (value) => `${value.toFixed(2)} ms`,
 *       getPointLabel: (seriesId, index) => `design-${index}`,
 *     }),
 *   ]}
 *   series={series}
 * />
 * ```
 */
export function chartTooltip<const TName extends string = 'chartTooltip'>(
  options: ChartTooltipOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartTooltipOptions<TName>> {
  return {
    name: options.name ?? ('chartTooltip' as TName),
    type: 'chartTooltip',
    kind: 'interaction',
    supportedCoordinates: ['cartesian', 'polar'],
    options,
    install: (ctx, installOptions) => installChartTooltip(ctx, installOptions),
  };
}
