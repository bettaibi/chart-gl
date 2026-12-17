// Group labels (FEAT-034): a bracket right of the plot spanning a y-range, with a bold label, to
// name a group of rows or series. Extracted from time-chart's `plugins/group-labels-plugin.ts`,
// with these changes:
// - each instance draws into its own SVG group, where legacy removed elements by class across the
//   whole SVG layer, so two instances deleted each other's output (AD-003);
// - brackets are positioned in the chart's frame, after the viewport has committed, where legacy
//   redrew 10 ms after every update and resize, so they follow zoom and pan on the same frame;
// - the list and the options are replaced through `update(options)` or the runtime API;
// - a bracket whose range is partly out of view is cut at the plot's top or bottom edge, without a
//   cap there, and one wholly out of view isn't drawn, where legacy drew them over the padding
//   (FEAT-034 §20, working assumption);
// - colours come from the theme (FEAT-008), and every style is an SVG presentation attribute, where
//   legacy built a `style` string (Architecture §11).
import { select } from 'd3-selection';

import type {
  ChartLayout,
  ChartTheme,
  FeaturePlugin,
  PluginContext,
  PluginInstance,
  ViewportState,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import {
  LABEL_GAP,
  resolveChartGroupLabelsOptions,
  resolveGroupList,
  sameGroupLabelsStyle,
  sameGroupList,
  type ChartGroupLabelsApi,
  type ChartGroupLabelsOptions,
  type GroupLabel,
  type ResolvedGroupLabelsStyle,
  type ResolvedGroupList,
} from './chart-group-labels-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** A group as drawn this frame, in SVG overlay pixels. */
interface PlacedGroup {
  readonly group: GroupLabel;
  /** The visible part of the bracket: `top ≤ bottom`, within the plot's vertical extent. */
  readonly top: number;
  readonly bottom: number;
  /** Whether each end is the group's own end, which gets a cap, rather than a plot edge. */
  readonly capTop: boolean;
  readonly capBottom: boolean;
}

/** A pixel of tolerance, so an end exactly on the plot's edge keeps its cap despite rounding. */
const EDGE_TOLERANCE = 0.5;

/** The bracket's outline: a vertical line with a cap pointing back toward the plot at each own end. */
function bracketPath(x: number, placed: PlacedGroup, capLength: number): string {
  const { top, bottom, capTop, capBottom } = placed;
  const start = capTop && capLength > 0 ? `M${x - capLength},${top}H${x}` : `M${x},${top}`;
  const end = capBottom && capLength > 0 ? `H${x - capLength}` : '';
  return `${start}V${bottom}${end}`;
}

function installChartGroupLabels(
  ctx: PluginContext,
  initialOptions: ChartGroupLabelsOptions,
): PluginInstance<ChartGroupLabelsApi, ChartGroupLabelsOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  const isDevelopment = process.env.NODE_ENV !== 'production';

  const report = (problem: string): void => {
    ctx.reportError(new ChartGLError('INVALID_DATA', `${subject}: ${problem}`));
  };

  /**
   * The list as drawn: groups whose colour the browser doesn't accept take the theme's text colour.
   * Development builds report what isn't drawn as given: counts only, never labels or values (§15).
   */
  const applyList = (resolved: ResolvedGroupList): readonly GroupLabel[] => {
    let unaccepted = 0;
    const groups = resolved.groups.map((group) => {
      if (group.color === undefined || ctx.parseColor(group.color) !== undefined) return group;
      unaccepted++;
      return { label: group.label, yStart: group.yStart, yEnd: group.yEnd };
    });
    if (isDevelopment && resolved.skipped > 0) {
      report(`${resolved.skipped} group(s) whose yStart or yEnd isn't a finite number aren't drawn.`);
    }
    if (isDevelopment && unaccepted > 0) {
      report(`${unaccepted} group colour(s) aren't CSS colours the browser accepts; the theme's text colour is used.`);
    }
    return groups;
  };

  /** Development builds report a stroke colour the browser doesn't accept. It then follows the theme. */
  const checkStyle = (style: ResolvedGroupLabelsStyle): ResolvedGroupLabelsStyle => {
    if (style.strokeColor === undefined || ctx.parseColor(style.strokeColor) !== undefined) return style;
    if (isDevelopment) report(`"strokeColor" isn't a CSS colour the browser accepts; the theme's colour is used.`);
    return { ...style, strokeColor: undefined };
  };

  const initial = resolveChartGroupLabelsOptions(initialOptions, subject);
  /** The list and style the options last carried: `update` applies only what changed. */
  let optionList = initial.groups;
  let optionStyle = initial.style;
  /** The groups drawn: the options' or the runtime API's, whichever came last. */
  let groups = applyList(initial.groups);
  let style = checkStyle(initial.style);

  // Decorations never take the pointer, even if a host stylesheet changes the overlay's (FR 11).
  const root = select(ctx.svgGroup)
    .append('g')
    .attr('class', 'chart-group-labels')
    .attr('pointer-events', 'none');

  // What the groups were last drawn for. A frame redraws only when one of these changed.
  let drawnState: ViewportState | undefined;
  let drawnLayout: ChartLayout | undefined;
  let drawnTheme: ChartTheme | undefined;
  let dirty = true;

  const invalidate = (): void => {
    dirty = true;
    ctx.requestUpdate();
  };

  /** Where each group's bracket lies within the plot's vertical extent; groups out of view drop out. */
  const place = (y: (value: number) => number, plotTop: number, plotBottom: number): PlacedGroup[] => {
    const placed: PlacedGroup[] = [];
    for (const group of groups) {
      const a = y(group.yStart);
      const b = y(group.yEnd);
      if (!(Number.isFinite(a) && Number.isFinite(b))) continue;
      // In either order (§14).
      const top = Math.min(a, b);
      const bottom = Math.max(a, b);
      const visibleTop = Math.max(top, plotTop);
      const visibleBottom = Math.min(bottom, plotBottom);
      if (visibleTop > visibleBottom) continue;
      placed.push({
        group,
        top: visibleTop,
        bottom: visibleBottom,
        capTop: top >= plotTop - EDGE_TOLERANCE,
        capBottom: bottom <= plotBottom + EDGE_TOLERANCE,
      });
    }
    return placed;
  };

  const draw = (): void => {
    const scales = ctx.viewport.scales;
    const { plotArea } = ctx.layout;
    const placed =
      scales.coordinateSystem === 'cartesian' && plotArea.width > 0 && plotArea.height > 0
        ? place((value) => scales.y(value), plotArea.top, plotArea.top + plotArea.height)
        : [];
    const theme = ctx.theme;
    const fontFamily = theme.fontFamily.trim() === '' ? null : theme.fontFamily;
    root
      .attr('font-size', style.fontSize)
      .attr('font-weight', 'bold')
      .attr('font-family', fontFamily);

    const items = root
      .selectAll<SVGGElement, PlacedGroup>('g.group-label')
      .data(placed)
      .join((enter) => {
        const item = enter.append('g').attr('class', 'group-label');
        item.append('path').attr('class', 'group-bracket').attr('fill', 'none');
        item.append('text').attr('class', 'group-name').attr('text-anchor', 'start').attr('dominant-baseline', 'central');
        return item;
      });
    if (placed.length === 0) return;

    // As in time-chart: the bracket at the plot's right edge plus the offset, the label beside it.
    const x = plotArea.left + plotArea.width + style.offset;
    items
      .select<SVGPathElement>('path')
      .attr('stroke', style.strokeColor ?? theme.axisColor)
      .attr('stroke-width', style.strokeWidth)
      .attr('d', (placedGroup) => bracketPath(x, placedGroup, style.capLength));
    // Text only, never HTML (FR 12, Architecture §11).
    items
      .select<SVGTextElement>('text')
      .attr('x', x + LABEL_GAP)
      .attr('y', ({ top, bottom }) => (top + bottom) / 2)
      .attr('fill', ({ group }) => group.color ?? theme.textColor)
      .text(({ group }) => group.label);
  };

  // Drawn in the frame, after the viewport step has committed this frame's domains and fitted the
  // scales to the layout, so brackets follow zoom, pan and resizes on the same frame (FR 8).
  ctx.on('frame', () => {
    const state = ctx.viewport.state;
    const layout = ctx.layout;
    const theme = ctx.theme;
    if (!dirty && state === drawnState && layout === drawnLayout && theme === drawnTheme) return;
    dirty = false;
    drawnState = state;
    drawnLayout = layout;
    drawnTheme = theme;
    draw();
  });

  ctx.requestUpdate();

  let disposed = false;

  const api: ChartGroupLabelsApi = {
    setGroups(next) {
      let resolved: ResolvedGroupList;
      try {
        resolved = resolveGroupList(next, subject, 'setGroups()');
      } catch (error) {
        if (isDevelopment) throw error;
        return;
      }
      if (disposed) return;
      groups = applyList(resolved);
      invalidate();
    },
  };

  return {
    api,

    update(next) {
      const resolved = resolveChartGroupLabelsOptions(next, subject);
      // Inline arrays are re-created on every render: only a list with different content replaces
      // what's drawn, so a list set through the runtime API survives unrelated renders (FR 9).
      if (!sameGroupList(optionList, resolved.groups)) {
        optionList = resolved.groups;
        groups = applyList(resolved.groups);
        dirty = true;
      }
      // Compared as given, so an unaccepted colour is reported once, not on every render.
      if (!sameGroupLabelsStyle(optionStyle, resolved.style)) {
        optionStyle = resolved.style;
        style = checkStyle(resolved.style);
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
 * Group labels for Cartesian charts: a bracket just right of the plot area spanning a y-range, with
 * a bold label beside it, to name a group of rows or series (FEAT-034). Drawn as SVG in the chart's
 * SVG overlay.
 *
 * **Brackets.** Each group in {@link ChartGroupLabelsOptions.groups} gets a vertical line from
 * `yStart` to `yEnd`, in either order, {@link ChartGroupLabelsOptions.offset} pixels (10) right of
 * the plot area, with a cap {@link ChartGroupLabelsOptions.capLength} pixels (10) long at each end,
 * pointing back toward the plot. Its label is drawn 4 pixels right of the bracket, vertically
 * centred on it, bold at {@link ChartGroupLabelsOptions.fontSize} (12). Brackets follow zoom, pan
 * and resizes on the same frame as the data. A bracket partly out of view is cut at the plot's top
 * or bottom edge, with no cap on that end, and its label centres on what's visible; a group wholly
 * out of view isn't drawn.
 *
 * **Layout.** The brackets and labels sit in the chart's right padding, which they don't resize.
 * The default padding clips them: give the chart room, such as `padding={{ right: 100 }}`.
 *
 * **Changing the list.** Pass a new `groups` option, or call {@link ChartGroupLabelsApi.setGroups}
 * through the chart handle's `plugin(name)`. Either way the plugin keeps its own copy. Whichever
 * came last wins: re-rendering with a `groups` option of the same content keeps a list set through
 * the API. Every other option can change on any render too.
 *
 * **Theme.** Brackets take the theme's `axisColor` (`--chartgl-axis-color`) unless
 * {@link ChartGroupLabelsOptions.strokeColor} is set. A label takes its group's
 * {@link GroupLabel.color}, else the theme's `textColor`, in the theme's `fontFamily`. Theme colours
 * follow `refreshTheme()`. A colour the browser doesn't accept is reported as `INVALID_DATA` in
 * development builds, and the theme's colour is used.
 *
 * **Safety.** Labels are rendered as text only, never as HTML. A group whose ends aren't both
 * finite numbers isn't drawn, and development builds report it through `onError`.
 *
 * **Interaction.** Nothing it draws takes pointer events, and nothing is focusable. Several
 * instances with distinct {@link ChartGroupLabelsOptions.name}s coexist, each drawing and removing
 * only its own brackets.
 *
 * Cartesian charts only: installing it on a polar chart is rejected with
 * `UNSUPPORTED_COORDINATES`, which development builds throw and production builds report while
 * skipping the plugin. It removes everything it drew when it's removed.
 *
 * @param options - See {@link ChartGroupLabelsOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartGroupLabels'` unless
 *   {@link ChartGroupLabelsOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without reinstalling. Its runtime API is {@link ChartGroupLabelsApi}.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   padding={{ right: 100 }}
 *   plugins={[
 *     lineChart(),
 *     chartTicks(),
 *     chartGroupLabels({ groups: [{ label: 'Group A', yStart: 0, yEnd: 10, color: '#2563eb' }] }),
 *   ]}
 *   series={series}
 * />
 * ```
 */
export function chartGroupLabels<const TName extends string = 'chartGroupLabels'>(
  options: ChartGroupLabelsOptions<TName> = {},
): FeaturePlugin<TName, ChartGroupLabelsApi, ChartGroupLabelsOptions<TName>> {
  return {
    name: options.name ?? ('chartGroupLabels' as TName),
    type: 'chartGroupLabels',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartGroupLabels(ctx, installOptions),
  };
}
