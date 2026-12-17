// Event markers (FEAT-034): a dashed vertical line and a name at each marked x position. Extracted
// from time-chart's `plugins_extra/events.ts`, with these changes:
// - the list is replaced through `update(options)` or the runtime API, never by mutating the
//   caller's array, and the plugin keeps its own copy;
// - each instance draws into its own SVG group, so several instances coexist (AD-003);
// - only events within the visible x domain are drawn, where legacy drew them over the axis
//   padding (FEAT-034 FR 5, §20);
// - markers are positioned in the chart's frame, after the viewport has committed, so they move on
//   the same frame as the data, and only when the view, the layout, the theme or the list changed;
// - colours come from the theme (FEAT-008), set as SVG presentation attributes (Architecture §11).
import { select } from 'd3-selection';

import type {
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
  LINE_DASH_ARRAY,
  LINE_OPACITY,
  LINE_WIDTH,
  NAME_OFFSET,
  resolveChartEventsOptions,
  resolveEventList,
  sameEventList,
  type ChartEventsApi,
  type ChartEventsOptions,
  type EventMarker,
  type ResolvedEventList,
} from './chart-events-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

function installChartEvents(
  ctx: PluginContext,
  initialOptions: ChartEventsOptions,
): PluginInstance<ChartEventsApi, ChartEventsOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;

  /** Development builds report what isn't drawn. Counts only, never names or values (§15). */
  const reportSkipped = (list: ResolvedEventList): void => {
    if (list.skipped === 0 || process.env.NODE_ENV === 'production') return;
    ctx.reportError(
      new ChartGLError('INVALID_DATA', `${subject}: ${list.skipped} event(s) with an x that isn't a finite number aren't drawn.`),
    );
  };

  /** Development builds report a colour the browser doesn't accept. It then follows the theme. */
  const checkColor = (color: string | undefined): string | undefined => {
    if (color === undefined || ctx.parseColor(color) !== undefined) return color;
    if (process.env.NODE_ENV !== 'production') {
      ctx.reportError(
        new ChartGLError('INVALID_DATA', `${subject}: "color" isn't a CSS colour the browser accepts; the theme's colour is used.`),
      );
    }
    return undefined;
  };

  const initial = resolveChartEventsOptions(initialOptions, subject);
  /** The list the options last carried: `update` replaces the drawn list only when this changes. */
  let optionList = initial.events;
  /** The list drawn: the options' or the runtime API's, whichever came last. */
  let list = initial.events;
  /** The `color` option as given, and as drawn: `undefined` while it follows the theme. */
  let optionColor = initial.color;
  let color = checkColor(initial.color);
  reportSkipped(list);

  // Decorations never take the pointer, even if a host stylesheet changes the overlay's (FR 11).
  const root = select(ctx.svgGroup).append('g').attr('class', 'chart-events').attr('pointer-events', 'none');

  // What the markers were last drawn for. A frame redraws only when one of these changed.
  let drawnState: ViewportState | undefined;
  let drawnLayout: ChartLayout | undefined;
  let drawnTheme: ChartTheme | undefined;
  let dirty = true;

  const invalidate = (): void => {
    dirty = true;
    ctx.requestUpdate();
  };

  /** The events within the visible x domain, ends included (FR 2, FR 5). */
  const visibleEvents = (state: CartesianViewportState): readonly EventMarker[] => {
    const [a, b] = state.x.domain;
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    return list.events.filter((event) => event.x >= low && event.x <= high);
  };

  const draw = (state: ViewportState): void => {
    const scales = ctx.viewport.scales;
    const { plotArea } = ctx.layout;
    const shown =
      state.coordinateSystem === 'cartesian' &&
      scales.coordinateSystem === 'cartesian' &&
      plotArea.width > 0 &&
      plotArea.height > 0
        ? visibleEvents(state)
        : [];
    const theme = ctx.theme;
    const fontFamily = theme.fontFamily.trim() === '' ? null : theme.fontFamily;
    // Names inherit the fill and font from the group; lines carry their own stroke, which text
    // must not inherit.
    root.attr('fill', theme.textColor).attr('font-size', theme.fontSize).attr('font-family', fontFamily);

    const markers = root
      .selectAll<SVGGElement, EventMarker>('g.event-marker')
      .data(shown)
      .join((enter) => {
        const marker = enter.append('g').attr('class', 'event-marker');
        marker
          .append('line')
          .attr('class', 'event-line')
          .attr('stroke-width', LINE_WIDTH)
          .attr('stroke-dasharray', LINE_DASH_ARRAY)
          .attr('stroke-opacity', LINE_OPACITY);
        marker.append('text').attr('class', 'event-name').attr('x', NAME_OFFSET).attr('dy', '0.8em');
        return marker;
      });
    if (shown.length === 0 || scales.coordinateSystem !== 'cartesian') return;

    // As in time-chart: from the chart's top edge to the plot's bottom edge, the name at the top
    // padding's lower edge.
    const bottom = plotArea.top + plotArea.height;
    markers.attr('transform', (event) => `translate(${scales.x(event.x)},0)`);
    markers
      .select<SVGLineElement>('line')
      .attr('stroke', color ?? theme.textColor)
      .attr('y1', 0)
      .attr('y2', bottom);
    // Text only, never HTML (FR 12, Architecture §11).
    markers
      .select<SVGTextElement>('text')
      .attr('y', plotArea.top)
      .text((event) => event.name);
  };

  // Drawn in the frame, after the viewport step has committed this frame's domains and fitted the
  // scales to the layout, so markers move on the same frame as the data (FR 3).
  ctx.on('frame', () => {
    const state = ctx.viewport.state;
    const layout = ctx.layout;
    const theme = ctx.theme;
    if (!dirty && state === drawnState && layout === drawnLayout && theme === drawnTheme) return;
    dirty = false;
    drawnState = state;
    drawnLayout = layout;
    drawnTheme = theme;
    draw(state);
  });

  ctx.requestUpdate();

  let disposed = false;

  const api: ChartEventsApi = {
    setEvents(events) {
      let resolved: ResolvedEventList;
      try {
        resolved = resolveEventList(events, subject, 'setEvents()');
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') throw error;
        return;
      }
      if (disposed) return;
      reportSkipped(resolved);
      list = resolved;
      invalidate();
    },
  };

  return {
    api,

    update(next) {
      const resolved = resolveChartEventsOptions(next, subject);
      // Inline arrays are re-created on every render: only a list with different content replaces
      // what's drawn, so a list set through the runtime API survives unrelated renders (FR 4).
      if (!sameEventList(optionList, resolved.events)) {
        optionList = resolved.events;
        list = resolved.events;
        reportSkipped(list);
        dirty = true;
      }
      // Compared as given, so an unaccepted colour is reported once, not on every render.
      if (resolved.color !== optionColor) {
        optionColor = resolved.color;
        color = checkColor(resolved.color);
        dirty = true;
      }
      if (dirty) ctx.requestUpdate();
    },

    dispose() {
      disposed = true;
      root.remove();
    },
  };
}

/**
 * Event markers for Cartesian charts: a dashed vertical line and a name at each x position you
 * give, such as deployments, epoch boundaries or phase changes (FEAT-034). Drawn as SVG in the
 * chart's SVG overlay.
 *
 * **Markers.** Each event in {@link ChartEventsOptions.events} whose `x` lies within the visible x
 * domain gets a line from the chart's top edge to the bottom of the plot area, dashed `2 1`,
 * 1 pixel wide at opacity 0.7, as in time-chart. Its name is drawn 5 pixels to the right of the
 * line, at the top of the plot area. Events outside the visible domain aren't drawn, and appear
 * once a zoom or pan brings them into view. Markers move with the view and the chart's size on the
 * same frame as the data. Names close together overlap: they aren't thinned.
 *
 * **Changing the list.** Pass a new `events` option, or call {@link ChartEventsApi.setEvents}
 * through the chart handle's `plugin(name)`. Either way the plugin keeps its own copy, so mutating
 * your array afterwards changes nothing. Whichever came last wins: re-rendering with an `events`
 * option of the same content keeps a list set through the API.
 *
 * **Theme.** Lines take the theme's `textColor` (`--chartgl-text-color`) unless
 * {@link ChartEventsOptions.color} is set. Names take the theme's text colour, `fontFamily` and
 * `fontSize`, and follow `refreshTheme()`. A colour option the browser doesn't accept is reported
 * as `INVALID_DATA` in development builds, and the theme's colour is used.
 *
 * **Safety.** Names are rendered as text only, never as HTML, so a name such as `<b>x</b>` is shown
 * literally. An event whose `x` isn't a finite number isn't drawn, and development builds report it
 * through `onError`.
 *
 * **Interaction.** Nothing it draws takes pointer events, and nothing is focusable. Among SVG-drawn
 * content, plugins draw in array order. Several instances with distinct
 * {@link ChartEventsOptions.name}s coexist, each drawing and removing only its own markers.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It removes everything it drew when it's removed.
 *
 * @param options - See {@link ChartEventsOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartEvents'` unless {@link ChartEventsOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without
 *   reinstalling. Its runtime API is {@link ChartEventsApi}.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     lineChart(),
 *     chartTicks(),
 *     chartEvents({ events: [{ name: 'deploy', x: 120 }, { name: 'rollback', x: 310 }] }),
 *   ]}
 *   series={series}
 * />
 * ```
 */
export function chartEvents<const TName extends string = 'chartEvents'>(
  options: ChartEventsOptions<TName> = {},
): FeaturePlugin<TName, ChartEventsApi, ChartEventsOptions<TName>> {
  return {
    name: options.name ?? ('chartEvents' as TName),
    type: 'chartEvents',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartEvents(ctx, installOptions),
  };
}
