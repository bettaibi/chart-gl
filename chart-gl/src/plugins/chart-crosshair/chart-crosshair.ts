// The crosshair (FEAT-031): dashed guide lines under the pointer, and a marker on each point the
// chart is hovering. Merges time-chart's `plugins/crosshair.ts` and `plugins/nearestPoint.ts`, with
// the changes the architecture asks for:
// - markers come from the core's `hover` hits, which every chart type answers through `hitTest`, not
//   from a line-only nearest-point search, so they work on scatter, bar and heatmap charts too
//   (Architecture §9; AD-004). The crosshair never reads series data;
// - lines and markers are positioned from the `hover` event, which the core sends at most once per
//   frame, and again when data, styles, the viewport or the layout change under a stationary
//   pointer, so markers follow streamed data (FEAT-005);
// - colours come from the theme (FEAT-008), set as SVG presentation attributes (Architecture §11).
import type {
  ChartTheme,
  FeaturePlugin,
  HoverEvent,
  PluginContext,
  PluginInstance,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  LINE_DASH_ARRAY,
  LINE_WIDTH,
  resolveChartCrosshairOptions,
  sameCrosshairOptions,
  type ChartCrosshairOptions,
  type ResolvedChartCrosshairOptions,
} from './chart-crosshair-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

const SVG_NS = 'http://www.w3.org/2000/svg';

function installChartCrosshair(
  ctx: PluginContext,
  initialOptions: ChartCrosshairOptions,
): PluginInstance<undefined, ChartCrosshairOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report a colour option the browser doesn't accept. It then follows the theme. */
  const checkColors = (resolved: ResolvedChartCrosshairOptions): ResolvedChartCrosshairOptions => {
    const check = (color: string | undefined, key: string): string | undefined => {
      if (color === undefined || ctx.parseColor(color) !== undefined) return color;
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError('INVALID_DATA', `${subject}: "${key}" isn't a CSS colour the browser accepts; the theme's colour is used.`),
        );
      }
      return undefined;
    };
    return { ...resolved, color: check(resolved.color, 'color'), markerFill: check(resolved.markerFill, 'markerFill') };
  };

  let options = checkColors(resolveChartCrosshairOptions(initialOptions, subject));

  const document = ctx.svgGroup.ownerDocument;
  const create = <K extends keyof SVGElementTagNameMap>(tag: K, parent: Element, className: string): SVGElementTagNameMap[K] => {
    const element = document.createElementNS(SVG_NS, tag);
    element.setAttribute('class', className);
    parent.appendChild(element);
    return element;
  };

  // The overlay already ignores pointer events; saying so here keeps the crosshair inert even if a
  // host stylesheet changes that (FR 8).
  const root = create('g', ctx.svgGroup, 'chart-crosshair');
  root.setAttribute('pointer-events', 'none');
  const lines = create('g', root, 'crosshair-lines');
  lines.setAttribute('fill', 'none');
  lines.setAttribute('stroke-width', String(LINE_WIDTH));
  lines.setAttribute('stroke-dasharray', LINE_DASH_ARRAY);
  lines.setAttribute('display', 'none');
  const vertical = create('line', lines, 'crosshair-vertical');
  const horizontal = create('line', lines, 'crosshair-horizontal');
  const markerGroup = create('g', root, 'crosshair-markers');
  /** One circle per hit, reused across hovers; those past the current hit count are hidden. */
  const markers: SVGCircleElement[] = [];
  /** How many of {@link markers} are shown. */
  let shownMarkers = 0;

  /** The latest `hover` event, drawn again when the options change under a stationary pointer. */
  let latest: HoverEvent | undefined;

  /** Applies the colours and sizes shared by every line or marker, through attributes (§11). */
  const applyStyle = (theme: ChartTheme): void => {
    lines.setAttribute('stroke', options.color ?? theme.axisColor);
    markerGroup.setAttribute('fill', options.markerFill ?? theme.overlay.background);
    markerGroup.setAttribute('stroke-width', String(options.markerOutlineWidth));
  };

  const hideMarkersFrom = (count: number): void => {
    for (let index = count; index < shownMarkers; index++) markers[index]?.setAttribute('display', 'none');
    shownMarkers = count;
  };

  /** Places the guide lines through the pointer, within the plot area, or hides them (FR 2, FR 3). */
  const drawLines = (event: HoverEvent): void => {
    const { pointer } = event;
    const { left, top, width, height } = ctx.layout.plotArea;
    // A pointer on the plot's edge still lies inside it; anywhere else the lines would cover the axes.
    if (pointer === null || !(pointer.x >= 0 && pointer.x <= width && pointer.y >= 0 && pointer.y <= height)) {
      lines.setAttribute('display', 'none');
      return;
    }
    const x = String(left + pointer.x);
    const y = String(top + pointer.y);
    vertical.setAttribute('x1', x);
    vertical.setAttribute('x2', x);
    vertical.setAttribute('y1', String(top));
    vertical.setAttribute('y2', String(top + height));
    horizontal.setAttribute('x1', String(left));
    horizontal.setAttribute('x2', String(left + width));
    horizontal.setAttribute('y1', y);
    horizontal.setAttribute('y2', y);
    lines.removeAttribute('display');
  };

  /** One marker per hit, outlined in the hit's colour (FR 4, FR 5). Constant work per hit (§13). */
  const drawMarkers = (event: HoverEvent): void => {
    if (!options.markers || event.pointer === null) {
      hideMarkersFrom(0);
      return;
    }
    const { left, top, width, height } = ctx.layout.plotArea;
    const radius = String(options.markerRadius);
    let count = 0;
    for (const hit of event.hits) {
      // A hit whose series was removed in the same frame gets no marker (§14).
      const series = ctx.getSeries(hit.seriesId);
      if (series === undefined) continue;
      const { x, y } = hit.position;
      // The core drops hits outside the plot area; this keeps the guarantee for this plugin (FR 5).
      if (!(x >= 0 && x <= width && y >= 0 && y <= height)) continue;
      let marker = markers[count];
      if (marker === undefined) {
        marker = create('circle', markerGroup, 'crosshair-marker');
        markers.push(marker);
      }
      marker.setAttribute('cx', String(left + x));
      marker.setAttribute('cy', String(top + y));
      marker.setAttribute('r', radius);
      // An item's own colour, such as a bar category's, wins over its series', as in the tooltip.
      marker.setAttribute('stroke', hit.color ?? series.color);
      marker.removeAttribute('display');
      count++;
    }
    // Circles shown last time but not now are hidden.
    hideMarkersFrom(count);
  };

  const render = (event: HoverEvent): void => {
    drawLines(event);
    drawMarkers(event);
  };

  applyStyle(ctx.theme);

  // The `hover` event comes at most once per animation frame, so the crosshair changes at most once
  // per frame. It also comes again on frames where data, styles, the viewport or the layout change
  // under a stationary pointer, which keeps markers on streamed data and lines across a resized
  // plot area (FR 6, §15).
  ctx.onChartEvent('hover', (event) => {
    latest = event;
    render(event);
  });
  ctx.on('theme', (theme) => applyStyle(theme));

  return {
    update(next) {
      const resolved = checkColors(resolveChartCrosshairOptions(next, subject));
      if (sameCrosshairOptions(options, resolved)) return;
      options = resolved;
      applyStyle(ctx.theme);
      if (latest !== undefined) render(latest);
    },

    dispose() {
      root.remove();
      markers.length = 0;
      latest = undefined;
    },
  };
}

/**
 * A crosshair for Cartesian charts: a dashed vertical line and a dashed horizontal line that cross
 * under the pointer, across the plot area, and a small circle on each point the chart is hovering,
 * so you can see which points the tooltip refers to (FEAT-031). Drawn as SVG in the chart's SVG
 * overlay.
 *
 * **Lines.** Shown while the pointer is over the plot area and hidden when it leaves. They span
 * the plot area exactly and never extend over the axes. Dashed `2 1`, 1 pixel wide, as in time-chart.
 * They follow the pointer; they don't snap to the hovered point.
 *
 * **Markers.** One circle per item the chart's `hover` event reports under the pointer: on a line
 * chart the nearest point of each visible series, on a scatter chart the nearest point, on a bar
 * chart the hovered bar. They come from each chart type's `hitTest`, so every Cartesian chart type
 * gets them, and the crosshair never reads series data. Hidden series produce no hits, so no
 * markers; there's no cap on how many are shown. Markers follow streamed data and view changes
 * while the pointer stands still, because the chart sends `hover` again on those frames.
 * {@link ChartCrosshairOptions.markers} turns them off.
 *
 * **Theme.** The lines take the theme's `axisColor` (`--chartgl-axis-color`), unless
 * {@link ChartCrosshairOptions.color} is set. Markers are filled with the theme's overlay background
 * (`--chartgl-overlay-background`), unless {@link ChartCrosshairOptions.markerFill} is set, and
 * outlined in the hovered item's colour: its own, such as a bar category's, or its series'. Their
 * radius ({@link ChartCrosshairOptions.markerRadius}, 3 px) and outline width
 * ({@link ChartCrosshairOptions.markerOutlineWidth}, 1 px) are options; the theme has no sizes. The
 * theme colours follow `refreshTheme()`. A colour option the browser doesn't accept is reported as
 * `INVALID_DATA` in development builds, and the theme's colour is used.
 *
 * **Interaction.** Nothing it draws intercepts pointer events, so zoom, pan, the tooltip and other
 * plugins behave the same with or without it. It's a pointer aid: nothing in it is focusable, and
 * it does no React work. Among SVG-drawn content, plugins draw in array order: put it after
 * `chartTicks` and `chartGrid` to draw over them.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It removes everything it drew when it's removed.
 *
 * @param options - See {@link ChartCrosshairOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartCrosshair'` unless
 *   {@link ChartCrosshairOptions.name} says otherwise. It has no runtime API. Its options can change
 *   on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks(), chartCrosshair(), chartTooltip()]}
 *   series={series}
 * />
 * ```
 */
export function chartCrosshair<const TName extends string = 'chartCrosshair'>(
  options: ChartCrosshairOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartCrosshairOptions<TName>> {
  return {
    name: options.name ?? ('chartCrosshair' as TName),
    type: 'chartCrosshair',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartCrosshair(ctx, installOptions),
  };
}
