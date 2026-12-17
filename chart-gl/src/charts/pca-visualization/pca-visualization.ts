// The PCA visualization (FEAT-026): a chart-type plugin for principal-component scores computed
// elsewhere (AD-013). The points are the category point clouds shared with the t-SNE plot
// (renderers/gl-point/category-point-clouds): category colour, hover, region queries, selection
// highlight and legend. On top, it asks the viewport for an aspect lock (FEAT-006), supplies
// explained-variance axis titles that chartLabel draws (core/plugin-api's setAxisTitle), and draws
// an optional biplot of loading vectors in SVG (pca-biplot.ts). Both viewport settings are released
// with the plugin. Composes the exported renderer, never another chart type (Architecture §7). New
// code: time-chart has no PCA chart.
import type { ChartTypePlugin, ChartTypePluginInstance, PluginContext } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { createCategoryPointClouds, sameList } from '../../renderers/gl-point/index.js';
import { Biplot, type BiplotView } from './pca-biplot.js';
import {
  AUTO_LOADING_REACH,
  defaultPcaTitle,
  resolvePcaVisualizationOptions,
  samePair,
  sameLoadings,
  type PcaAxis,
  type PcaVisualizationOptions,
  type ResolvedPcaVisualizationOptions,
} from './pca-visualization-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

const AXES: readonly PcaAxis[] = ['x', 'y'];

/**
 * Development builds: warns about what changed between `previous` and `next` and is drawn or shown
 * differently from what was asked: non-finite loadings, which aren't drawn, and explained-variance
 * ratios outside 0 to 1, which are shown as given. Names positions, never labels or values.
 */
function warnAboutOptions(
  subject: string,
  previous: ResolvedPcaVisualizationOptions | undefined,
  next: ResolvedPcaVisualizationOptions,
): void {
  if (process.env.NODE_ENV !== 'production') {
    if (previous === undefined || !sameLoadings(previous.loadings, next.loadings)) {
      const skipped: string[] = [];
      next.loadings.forEach((loading, position) => {
        if (!Number.isFinite(loading.x) || !Number.isFinite(loading.y)) skipped.push(`"loadings[${position}]"`);
      });
      if (skipped.length > 0) {
        console.warn(
          `chart-gl: ${subject}: ${skipped.join(', ')} ${skipped.length === 1 ? 'has a' : 'have'} non-finite loading${
            skipped.length === 1 ? '' : 's'
          }, so ${skipped.length === 1 ? "it isn't" : "they aren't"} drawn.`,
        );
      }
    }
    const ratios = next.explainedVariance;
    if (ratios !== undefined && (previous === undefined || !samePair(previous.explainedVariance, ratios))) {
      ratios.forEach((ratio, position) => {
        if (ratio < 0 || ratio > 1) {
          console.warn(
            `chart-gl: ${subject}: "explainedVariance[${position}]" is outside 0 to 1; its axis title shows it as given.`,
          );
        }
      });
    }
  }
}

function installPcaVisualization(
  ctx: PluginContext,
  initialOptions: PcaVisualizationOptions,
): ChartTypePluginInstance<undefined, PcaVisualizationOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedPcaVisualizationOptions = resolvePcaVisualizationOptions(initialOptions, subject);
  warnAboutOptions(subject, undefined, options);

  const clouds = createCategoryPointClouds(ctx, options, subject);
  // FR 3: one data unit spans as many pixels on x as on y, whatever resizes, zooms or pans; the
  // viewport enforces it and releases the request when the plugin is disposed (FEAT-006).
  ctx.viewport.setConstraints({ aspectLock: true });

  // --- Axis titles (FR 4) ---------------------------------------------------------------------

  // The titles last supplied, so an update supplies (and requests a frame for) changes only.
  const supplied: Record<PcaAxis, string | undefined> = { x: undefined, y: undefined };

  const titleOf = (axis: PcaAxis): string | undefined => {
    const ratios = options.explainedVariance;
    if (ratios === undefined) return undefined;
    const position = axis === 'x' ? 0 : 1;
    const component = options.components[position];
    const ratio = ratios[position];
    const { formatTitle } = options;
    if (formatTitle === undefined) return defaultPcaTitle(component, ratio);
    try {
      const title: unknown = formatTitle(component, ratio, axis);
      if (typeof title === 'string') return title;
      ctx.reportError(new ChartGLError('INVALID_DATA', `${subject}: "formatTitle" must return a string; the ${axis} axis has no title.`));
    } catch (error) {
      ctx.reportError(error);
    }
    return undefined;
  };

  const supplyTitles = (): void => {
    for (const axis of AXES) {
      const title = titleOf(axis);
      if (title === supplied[axis]) continue;
      supplied[axis] = title;
      ctx.viewport.setAxisTitle(axis, title);
    }
  };
  supplyTitles();

  // --- Biplot (FR 5–7) ------------------------------------------------------------------------

  const biplot = new Biplot(ctx.svgGroup);
  // What the biplot was last drawn for, so frames that change none of it leave the SVG alone.
  let drawnKey: string | undefined;
  let biplotDirty = true;

  /** The scale loadings are multiplied by, or `undefined` while `'auto'` has no data to scale to. */
  const loadingScale = (): number | undefined => {
    if (options.loadingScale !== 'auto') return options.loadingScale;
    let longest = 0;
    for (const { x, y } of options.loadings) {
      if (Number.isFinite(x) && Number.isFinite(y)) longest = Math.max(longest, Math.hypot(x, y));
    }
    const extent = ctx.viewport.dataExtent();
    let reach = 0;
    for (const domain of [extent.x, extent.y]) {
      if (domain !== undefined) reach = Math.max(reach, Math.abs(domain[0]), Math.abs(domain[1]));
    }
    if (!(reach > 0) || !Number.isFinite(reach)) return undefined;
    // Every vector has zero length: any scale draws them at the origin.
    return longest > 0 ? (AUTO_LOADING_REACH * reach) / longest : 1;
  };

  const drawBiplot = (): void => {
    const state = ctx.viewport.state;
    const shown = options.showLoadings && options.loadings.length > 0 && state.coordinateSystem === 'cartesian';
    if (!shown) {
      if (drawnKey !== '') biplot.draw([], undefined, undefined, ctx.theme);
      drawnKey = '';
      biplotDirty = false;
      return;
    }
    const scale = loadingScale();
    const { plotArea } = ctx.layout;
    const view: BiplotView = { plotArea, x: state.x.domain, y: state.y.domain };
    const key = [
      scale,
      plotArea.left,
      plotArea.top,
      plotArea.width,
      plotArea.height,
      view.x[0],
      view.x[1],
      view.y[0],
      view.y[1],
    ].join(',');
    if (!biplotDirty && key === drawnKey) return;
    drawnKey = key;
    biplotDirty = false;
    biplot.draw(options.loadings, scale, view, ctx.theme);
  };

  // After the points' own frame listener: the view is committed and the data extent current.
  ctx.on('frame', drawBiplot);
  ctx.on('theme', () => {
    biplotDirty = true;
    ctx.requestUpdate();
  });

  return {
    update(next) {
      const resolved = resolvePcaVisualizationOptions(next, subject);
      const previous = options;
      options = resolved;
      warnAboutOptions(subject, previous, resolved);
      clouds.setOptions(resolved);
      if (!sameList(previous.series, resolved.series)) {
        ctx.notifyLegendItemsChanged();
        ctx.requestUpdate();
      }
      supplyTitles();
      // FR 7, FR 11: biplot changes redraw SVG only; no point data is uploaded.
      if (
        !sameLoadings(previous.loadings, resolved.loadings) ||
        previous.showLoadings !== resolved.showLoadings ||
        previous.loadingScale !== resolved.loadingScale
      ) {
        biplotDirty = true;
        ctx.requestUpdate();
      }
    },

    dispose() {
      // The aspect lock and the axis titles are this plugin's viewport settings: the viewport
      // releases them with the plugin.
      clouds.dispose();
      biplot.remove();
    },

    hitTest: (pointer) => clouds.hitTest(pointer),
    hitTestRegion: (region) => clouds.hitTestRegion(region),
    setSelection: (selection, style) => clouds.setSelection(selection, style),
    legendItems: () => clouds.legendItems(),
  };
}

/**
 * The PCA visualization: a chart-type plugin for principal-component scores, drawn as one point
 * per sample on an aspect-locked viewport, with explained-variance axis titles and an optional
 * biplot of loading vectors (FEAT-026). Cartesian only.
 *
 * **The library doesn't compute PCA.** Run it yourself, in Python, a worker or a server, and pass
 * the scores of the two components to show, their explained-variance ratios and, for a biplot,
 * their loadings: the plugin draws them (AD-013).
 *
 * **Data.** Each series is a columns store, and the plugin draws every such series, or those listed
 * in {@link PcaVisualizationOptions.series}: `x` and the first `y` column are each point's scores on
 * the two displayed components, in any order, and an optional `category` column holds each point's
 * category index. Every column has one value per point: a column of another length is rejected when
 * the series is set, as `ChartGLError('INVALID_DATA')` naming the series. A point whose score is
 * NaN or ±Infinity isn't drawn and can't be hovered. Typed arrays are adopted by reference, so don't
 * mutate them after passing them in.
 *
 * **Aspect lock.** While installed, the plugin locks the viewport's aspect ratio: one score unit
 * covers as many pixels on x as on y, through resizes, zooms, pans and handle calls, so distances
 * read the same in every direction. The viewport enforces it: zooming one axis only, such as with
 * `chartZoom({ axis: 'x' })`, still keeps the units equal. The lock applies to the whole chart,
 * including other chart types installed beside this one. A `viewport` chart option that sets
 * `aspectLock: false` takes precedence. Removing the plugin releases the lock.
 *
 * **Axis titles.** With {@link PcaVisualizationOptions.explainedVariance}, the plugin supplies the
 * titles `"PC1 (42.3%)"` and `"PC2 (18.1%)"` (with the numbers of
 * {@link PcaVisualizationOptions.components}, through {@link PcaVisualizationOptions.formatTitle}
 * if given), which `chartLabel` draws: install `chartLabel()` to show them. A title given to
 * `chartLabel` itself wins over the supplied one, and an empty one hides it. Titles are text only.
 *
 * **Biplot.** {@link PcaVisualizationOptions.loadings} are drawn as SVG arrows from the data
 * origin `(0, 0)` to each loading times {@link PcaVisualizationOptions.loadingScale}, with the
 * variable's label at the tip, in the theme's `axisColor`, `textColor`, `fontSize` and `fontFamily`.
 * They move with the points on zoom and pan, are redrawn when the view, the size, the theme or the
 * options change, and are clipped to the plot area, so arrows still start at the origin when it's
 * out of view. A vector with a non-finite loading isn't drawn, and development builds warn, naming
 * its position. Arrows aren't hovered or selected. Hiding them, rescaling them or changing them
 * never uploads point data, and a lost WebGL context leaves them on screen.
 *
 * **Drawing, hover, selection and legend** are the t-SNE plot's: points are discs
 * {@link PcaVisualizationOptions.pointSize} pixels across, in the palette's colour per category or
 * the series colour without a `category` column. `hitTest` returns the nearest visible point within
 * {@link PcaVisualizationOptions.hitRadius}, with its series, index, `{ x, y, category }` scores,
 * and its category's label and colour, through a spatial grid built at the first hover.
 * `hitTestRegion` answers `chartSelect`'s box and lasso with the visible points inside, and
 * `setSelection` dims the rest. `legendItems` lists one item per category, or per series without a
 * `category` column; toggling one hides its points without uploading data. Appending points uploads
 * only the new ones; replacing a series uploads that series only. After a context restore, every
 * point is redrawn from the series' data.
 *
 * The plugin needs WebGL2: a chart without it reports `WEBGL2_UNAVAILABLE` and doesn't install
 * it. A series larger than the GPU can hold is reported as `ChartGLError('DATA_TOO_LARGE')` and
 * isn't drawn. Installing it beside a polar chart type is rejected with `COORDINATE_CONFLICT`.
 *
 * @param options - See {@link PcaVisualizationOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'pcaVisualization'` unless
 *   {@link PcaVisualizationOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without uploading point data again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   padding={{ bottom: 45, left: 60 }}
 *   plugins={[
 *     pcaVisualization({
 *       categories: ['setosa', 'versicolor', 'virginica'],
 *       explainedVariance: [0.73, 0.229],
 *       loadings: [
 *         { label: 'sepal length', x: 0.52, y: 0.38 },
 *         { label: 'petal width', x: 0.57, y: -0.07 },
 *       ],
 *     }),
 *     chartTicks(),
 *     chartLabel(),
 *     chartTooltip(),
 *     chartLegend(),
 *   ]}
 *   series={[{ id: 'scores', name: 'Samples', data: { x: pc1, y: pc2, category: species } }]}
 * />
 * ```
 */
export function pcaVisualization<const TName extends string = 'pcaVisualization'>(
  options: PcaVisualizationOptions<TName> = {},
): ChartTypePlugin<TName, undefined, PcaVisualizationOptions<TName>> {
  return {
    name: options.name ?? ('pcaVisualization' as TName),
    type: 'pcaVisualization',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installPcaVisualization(ctx, installOptions),
  };
}
