// The legend (FEAT-014): one toggle per legend item, in a corner of the chart. Extracted from
// time-chart's `plugins/time-chart-legend-plugin.ts`, with the changes the architecture asks for:
// - it's driven by the core's `legendItems()` aggregate, so by every chart type, and knows none
//   (Architecture §7, §9; AD-004). Toggling calls the item's own toggle, which changes visibility
//   only: no data is re-uploaded (§10);
// - items are native buttons exposing their state, so the legend is keyboard-operable and
//   announced (Architecture §20, v1 accessibility baseline). Legacy's "Legend ▼" was a `div`;
// - items for removed series are removed, where legacy kept them;
// - colours and font come from the theme (FEAT-008), and every string goes in as text (§11).
import type { FeaturePlugin, PluginContext, PluginInstance } from '../../core/plugin-api.js';
import {
  resolveChartLegendOptions,
  type ChartLegendOptions,
  type ResolvedChartLegendOptions,
} from './chart-legend-options.js';
import { LegendPanel } from './legend-panel.js';

function installChartLegend(ctx: PluginContext, initialOptions: ChartLegendOptions): PluginInstance<undefined, ChartLegendOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartLegendOptions = resolveChartLegendOptions(initialOptions, subject);

  const panel = new LegendPanel(ctx.htmlContainer, ctx.signal);
  panel.applyTheme(ctx.theme);
  panel.applyLayout(ctx.layout);
  panel.applyOptions(options);
  panel.sync(ctx.legendItems());

  /** Whether the items changed since they were last shown. */
  let stale = false;

  // A burst of changes, such as forty series added in one render, is shown once, on the next frame
  // (FR 8). Frames in which nothing changed, such as hover and streaming frames, cost the legend
  // nothing (§13).
  ctx.on('legenditems', () => {
    if (stale) return;
    stale = true;
    // Usually a frame is already scheduled by the change itself; this makes sure of it.
    ctx.requestUpdate();
  });
  ctx.on('frame', () => {
    if (!stale) return;
    stale = false;
    panel.sync(ctx.legendItems());
  });
  ctx.on('resize', (layout) => panel.applyLayout(layout));
  ctx.on('theme', (theme) => panel.applyTheme(theme));

  return {
    update(next) {
      options = resolveChartLegendOptions(next, subject);
      panel.applyOptions(options);
    },

    dispose() {
      // Series keep the visibility they have: the legend only ever changed it on request.
      panel.remove();
    },
  };
}

/**
 * A legend: one item per series, or per category or slice, each with a colour swatch and its name,
 * in a corner of the chart (FEAT-014). Activating an item shows or hides what it stands for. It
 * works with every chart type, Cartesian or polar, because it lists the items chart types return
 * from `legendItems`: one per series on a line chart, one per slice on a pie chart. Items come in
 * chart-type plugin order, then each plugin's own order.
 *
 * **Toggling.** Clicking an item, or pressing Enter or Space while it has focus, calls that item's
 * toggle: on a line chart, the series' visibility changes, which redraws on the next frame without
 * uploading any data, and without re-rendering the React component that renders `ChartGL`. A hidden
 * item stays listed, with a faded swatch and a struck-through name, so it can be turned back on.
 * The legend changes visibility only when asked: removing the plugin leaves every series as it is.
 *
 * **Accessibility.** Every item is a native `<button>` in the page's tab order, named by its label
 * and exposing whether its item is shown through `aria-pressed` (pressed means shown). Focus is
 * shown with a ring in the theme's focus-ring colour, and stays on an item after it's toggled. If
 * the focused item's series is removed, focus moves to the next item, or to the legend itself when
 * it was the last. With {@link ChartLegendOptions.collapsible}, a **Legend** button opens and closes
 * the list and exposes its state through `aria-expanded`. The legend is a group named "Legend".
 *
 * **Updates.** Series added, removed, renamed, recoloured or hidden through the handle, and
 * categories a chart type adds or removes, show on the next frame. Only the items that changed are
 * touched.
 *
 * **Layout.** The legend sits 20 pixels from the edges of the corner {@link ChartLegendOptions.position}
 * names. It grows with its items up to the chart's size less those margins, and then the list
 * scrolls. Labels longer than about 15 em are cut with an ellipsis; the full label stays the item's
 * accessible name and shows as its tooltip. With no items, nothing is shown.
 *
 * **Text, never HTML.** Labels are rendered as text: a series named `<b>Loss</b>` shows those
 * eleven characters. Swatch colours are set through CSSOM.
 *
 * **Theme and parts.** The panel takes the theme's legend colours, font and focus-ring colour
 * (`--chartgl-legend-background`, `--chartgl-legend-border-color`, `--chartgl-legend-text-color`,
 * `--chartgl-font-family`, `--chartgl-font-size`, `--chartgl-focus-ring-color`) and follows
 * `refreshTheme()`. Host CSS styles it through these shadow parts: `legend` (the panel),
 * `legend-toggle` (the collapsible legend's button), `legend-list`, `legend-item` (each item's
 * button), `legend-swatch` and `legend-label`. For example
 * `.my-chart::part(legend) { border-radius: 6px; }` or
 * `.my-chart::part(legend-item):focus-visible { outline-width: 3px; }`.
 *
 * It removes its panel and listeners when it's removed, and never leaves focus on a removed element.
 *
 * @param options - See {@link ChartLegendOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartLegend'` unless {@link ChartLegendOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart(), chartTicks(), chartLegend({ position: 'top-left' })]}
 *   series={series}
 * />
 * ```
 */
export function chartLegend<const TName extends string = 'chartLegend'>(
  options: ChartLegendOptions<TName> = {},
): FeaturePlugin<TName, undefined, ChartLegendOptions<TName>> {
  return {
    name: options.name ?? ('chartLegend' as TName),
    type: 'chartLegend',
    kind: 'decoration',
    supportedCoordinates: ['cartesian', 'polar'],
    options,
    install: (ctx, installOptions) => installChartLegend(ctx, installOptions),
  };
}
