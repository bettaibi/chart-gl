// The t-SNE plot (FEAT-023): a chart-type plugin for 2D embeddings computed elsewhere (AD-013). Each
// series is a point cloud, a columns store with `x`, `y` and an optional `category` column, in any
// order, drawn as one disc per point through gl-point with the theme palette's colour per category.
// The drawing, hover, region queries, selection highlight and legend are the category point clouds
// shared with the PCA chart (renderers/gl-point/category-point-clouds, FEAT-026); this plugin adds
// its options and name. Composes the exported renderer, never another chart type (Architecture §7).
// New code: time-chart has no scatter chart.
import type { ChartTypePlugin, ChartTypePluginInstance, PluginContext } from '../../core/plugin-api.js';
import { createCategoryPointClouds, sameList } from '../../renderers/gl-point/index.js';
import { resolveTsnePlotOptions, type ResolvedTsnePlotOptions, type TsnePlotOptions } from './tsne-plot-options.js';

function installTsnePlot(ctx: PluginContext, initialOptions: TsnePlotOptions): ChartTypePluginInstance<undefined, TsnePlotOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedTsnePlotOptions = resolveTsnePlotOptions(initialOptions, subject);
  const clouds = createCategoryPointClouds(ctx, options, subject);

  return {
    update(next) {
      const resolved = resolveTsnePlotOptions(next, subject);
      const sameSeries = sameList(options.series, resolved.series);
      options = resolved;
      clouds.setOptions(resolved);
      if (!sameSeries) {
        ctx.notifyLegendItemsChanged();
        ctx.requestUpdate();
      }
    },
    dispose: () => clouds.dispose(),
    hitTest: (pointer) => clouds.hitTest(pointer),
    hitTestRegion: (region) => clouds.hitTestRegion(region),
    setSelection: (selection, style) => clouds.setSelection(selection, style),
    legendItems: () => clouds.legendItems(),
  };
}

/**
 * The t-SNE plot: a chart-type plugin for 2D embeddings, such as t-SNE or UMAP coordinates, drawn as
 * one point per sample, coloured by category, at up to 10 million points (FEAT-023). Cartesian only.
 *
 * **The library doesn't compute t-SNE.** Run the embedding yourself, in Python, a worker or a
 * server, and pass the resulting coordinates: the plugin draws them (AD-013).
 *
 * **Data.** Each series is a point cloud holding a columns store, and the plugin draws every such
 * series, or those listed in {@link TsnePlotOptions.series}: `x` and the first `y` column are each
 * point's coordinates, in any order, and an optional `category` column holds each point's category
 * index, such as its class or cluster. Every column has one value per point: a column of another
 * length is rejected when the series is set, as `ChartGLError('INVALID_DATA')` naming the series.
 * With {@link TsnePlotOptions.categories}, development builds also check that every category index
 * has a label: a series with a point beyond the labels isn't drawn and is reported the same way,
 * naming the series, never its values. A point whose `x` or `y` is NaN or ±Infinity isn't drawn and
 * can't be hovered. Typed arrays are adopted by reference, so don't mutate them after passing them
 * in.
 *
 * **Drawing.** Every point is a filled disc {@link TsnePlotOptions.pointSize} CSS pixels across.
 * A point with a category is drawn in the theme palette's colour for it: category `i` takes palette
 * colour `i`, and colours repeat from the start when there are more categories than palette
 * colours. A series without a category column is drawn in its series colour. Points are drawn in
 * series order, and within a series in store order, so later points cover earlier ones. Appending
 * or trimming points uploads only the changed points, so streaming stays O(k) per append; changing
 * a series' colour or visibility, a category's visibility, the theme or an option uploads nothing.
 * After a lost WebGL context is restored, every point is redrawn from the series' data, with the
 * same categories hidden. With `auto` axes, the domains span every drawn point. Zoom and pan
 * (`chartZoom`, `chartPan`) work on both axes; the aspect ratio isn't locked.
 *
 * **Axis ticks.** Embedding coordinates have no meaning, so ticks are hidden by default: a t-SNE
 * chart simply doesn't install `chartTicks`. Install it, as for any chart, to show them.
 *
 * **Hover.** `hitTest` returns the single nearest visible point within
 * {@link TsnePlotOptions.hitRadius} of the pointer, across every series, found through a spatial
 * grid built when a series is first hovered and kept current with every change after: its series,
 * index, `{ x, y, category }` values (`category` only for a series with a category column), its
 * position and its distance in pixels. Hidden series and hidden categories give no hits, nor does
 * the pointer farther than the radius from every point. A hit with a category carries the
 * category's label (its index as text without labels) and palette colour, which `chartTooltip`
 * shows in place of the series name and colour; its `getPointLabel` adds a label of your own per
 * point index. The grid holds up to about 8 bytes per point, plus about 12 more while it's built:
 * a few passes over the points when a series is first hovered, and again after it's replaced or
 * prepended to, or once as many points as it holds were trimmed. At 10 million points a build takes
 * a second or two on the main thread.
 *
 * **Selection.** The plot implements the region-query contract (FEAT-024), so `chartSelect` selects
 * its points with a box or a lasso: `hitTestRegion` returns, per series, the ascending indices of
 * the visible points inside the region, read through the same spatial grid as hover and visiting
 * only the cells that overlap it; hidden series and hidden categories give none. `setSelection`
 * dims every point a selection doesn't hold, through a 1-byte-per-point mask texture uploaded only
 * when the selection changes, and rebuilt after a context restore; point data is never uploaded
 * again for it.
 *
 * **Legend.** `legendItems` lists one item per category: one per label, or, without labels, one
 * for each index from 0 to the highest in the data, at most 256. Toggling one hides that category's
 * points in every series, on the GPU, without uploading data. A series without a category column
 * is listed as itself, and its toggle hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. A cloud larger than the GPU can hold is reported as
 * `ChartGLError('DATA_TOO_LARGE')` naming the series, and isn't drawn. It does nothing until a
 * chart installs it.
 *
 * @param options - See {@link TsnePlotOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'tsnePlot'` unless {@link TsnePlotOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without uploading data
 *   again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     tsnePlot({ categories: ['airplane', 'automobile', 'bird'] }),
 *     chartTooltip({ getPointLabel: (seriesId, index) => fileNames[index] }),
 *     chartLegend(),
 *     chartZoom(),
 *     chartPan(),
 *   ]}
 *   series={[{ id: 'embedding', name: 'Embedding', data: { x: tsneX, y: tsneY, category: labels } }]}
 * />
 * ```
 */
export function tsnePlot<const TName extends string = 'tsnePlot'>(
  options: TsnePlotOptions<TName> = {},
): ChartTypePlugin<TName, undefined, TsnePlotOptions<TName>> {
  return {
    name: options.name ?? ('tsnePlot' as TName),
    type: 'tsnePlot',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installTsnePlot(ctx, installOptions),
  };
}
