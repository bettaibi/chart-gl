// The attention heatmap (FEAT-027): a chart-type plugin that draws a transformer attention matrix,
// query tokens × key tokens, as a grid of cells coloured through a colormap. Each series is a
// matrix store (FEAT-002), drawn through the gl-heatmap renderer: the matrix is one float texture,
// and the colormap, the value domain, the row origin and visibility are uniforms and a lookup
// texture, so changing them never re-uploads it (Architecture §10). Both axes are `index` axes
// (AD-006): the plugin supplies the tokens as index labels, which chartTicks thins and the tooltip
// reads. Hover is index arithmetic, O(1) per series (Architecture §12). New code: time-chart has
// no heatmap.
import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  Domain,
  ExtentContribution,
  HitTestResult,
  LegendItem,
  PlotPoint,
  PluginContext,
  ReadonlySeriesStore,
  SeriesState,
} from '../../core/plugin-api.js';
import { finiteColumnExtent, type Extent } from '../../data/column-extent.js';
import type { ReadonlyMatrixStore } from '../../data/matrix-store.js';
import {
  createGlHeatmapRenderer,
  fitsHeatmapTexture,
  glHeatmapView,
  heatmapBounds,
  heatmapRowAt,
  type GlHeatmap,
} from '../../renderers/gl-heatmap/index.js';
import {
  resolveAttentionHeatmapOptions,
  sameDomain,
  sameRestriction,
  type AttentionHeatmapOptions,
  type ResolvedAttentionHeatmapOptions,
} from './attention-heatmap-options.js';

/** The domain drawn while a matrix has no finite value: nothing reads it. */
const UNUSED_DOMAIN: Domain = [0, 1];

/** What the plugin keeps per series it draws. */
interface SeriesEntry {
  readonly heatmap: GlHeatmap;
  /** The store and revision the entry's extent was computed for. */
  store: ReadonlyMatrixStore | undefined;
  revision: number;
  /** The matrix's finite extent, for an `auto` domain. `undefined` without a finite value. */
  extent: Extent | undefined;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function isMatrix(store: ReadonlySeriesStore): store is ReadonlyMatrixStore {
  return store.kind === 'matrix';
}

function installAttentionHeatmap(
  ctx: PluginContext,
  initialOptions: AttentionHeatmapOptions,
): ChartTypePluginInstance<undefined, AttentionHeatmapOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedAttentionHeatmapOptions = resolveAttentionHeatmapOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const renderer = createGlHeatmapRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  // Follows the theme's colormap through refreshTheme() and context restores, unless the option
  // names one (FEAT-008).
  const colormap = ctx.requestColormapLut(options.colormap);
  const entries = new Map<string, SeriesEntry>();

  /**
   * Whether a series' matrix is drawn: it has cells, fits the GPU's texture size, and its last
   * upload didn't fail. Checked from the store's shape, so the axes and labels drop an oversized
   * matrix in the very frame it arrives, before the upload that rejects it (FR 10).
   */
  const drawable = (series: SeriesState): series is SeriesState & { readonly store: ReadonlyMatrixStore } => {
    const { store } = series;
    if (!isMatrix(store) || store.rows === 0 || store.columns === 0) return false;
    if (!fitsHeatmapTexture(gpu, store.rows, store.columns)) return false;
    const entry = entries.get(series.id);
    // An entry synced to this revision that failed ran out of GPU memory.
    return !(entry !== undefined && entry.store === store && entry.revision === store.revision && entry.heatmap.failed);
  };

  /** The series whose tokens label the axes: the first visible one drawn, else the first drawn. */
  const labelSource = (): ReadonlyMatrixStore | undefined => {
    let fallback: ReadonlyMatrixStore | undefined;
    for (const series of ctx.drawnSeries()) {
      if (!drawable(series)) continue;
      if (series.visible) return series.store;
      fallback ??= series.store;
    }
    return fallback;
  };

  // Columns sit at x = c and rows at y = ±r, as gl-heatmap places them (FR 3). The labels are read
  // at lookup time, so a replaced matrix relabels the axes on the next frame without another call
  // (FR 9). Both settings are released when the plugin is disposed.
  ctx.viewport.setScaleType('x', 'index');
  ctx.viewport.setScaleType('y', 'index');
  ctx.viewport.setIndexLabels('x', (column) => {
    const store = labelSource();
    if (store === undefined || !(column >= 0 && column < store.columns)) return undefined;
    return store.columnLabels?.[column];
  });
  ctx.viewport.setIndexLabels('y', (position) => {
    const store = labelSource();
    const row = heatmapRowAt(position, options.rowOrigin);
    if (store === undefined || !(row >= 0 && row < store.rows)) return undefined;
    return store.rowLabels?.[row];
  });

  const releaseEntry = (seriesId: string): void => {
    entries.get(seriesId)?.heatmap.dispose();
    entries.delete(seriesId);
  };

  /** Uploads each drawn series' matrix when it changed, and recomputes its extent then. */
  const syncSeries = (): void => {
    const live = new Set<string>();
    for (const series of ctx.drawnSeries()) {
      const { store } = series;
      if (!isMatrix(store)) continue;
      live.add(series.id);
      let entry = entries.get(series.id);
      if (entry === undefined) {
        entry = {
          heatmap: renderer.createHeatmap({ label: describeSeries(series.id) }),
          store: undefined,
          revision: -1,
          extent: undefined,
        };
        entries.set(series.id, entry);
      }
      // Revisions are never reused, even across stores, so this is O(1) for an unchanged matrix.
      if (entry.store === store && entry.revision === store.revision) continue;
      entry.store = store;
      entry.revision = store.revision;
      entry.extent = undefined;
      try {
        // Checks the shape before allocating: DATA_TOO_LARGE leaves the series empty (FR 10).
        entry.heatmap.sync(store);
        // A plain loop over every cell, never spread (§12); only for a matrix that was accepted.
        entry.extent = finiteColumnExtent(store.values);
      } catch (error) {
        ctx.reportError(error);
      }
    }
    // Series no longer drawn by this plugin: removed, reassigned, or no longer accepted (FR 13).
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
  };

  /** The domain a series' cells are coloured over: the fixed one, or its matrix's extent. */
  const domainOf = (entry: SeriesEntry | undefined): Domain => {
    const { colorDomain } = options;
    if (colorDomain !== 'auto') return colorDomain;
    const extent = entry?.extent;
    return extent === undefined ? UNUSED_DOMAIN : [extent.min, extent.max];
  };

  /** The CSS colour the colormap gives `value` over `domain`, as the shader computes it. */
  const cellColor = (value: number, domain: Domain): string => {
    const [start, end] = domain;
    const t = end !== start ? (value - start) / (end - start) : 0.5;
    return colormap.colormap.interpolate(t);
  };

  ctx.on('frame', () => {
    syncSeries();
    const view = glHeatmapView(ctx);
    if (view === undefined) return;
    for (const series of ctx.drawnSeries()) {
      if (!series.visible || !drawable(series)) continue;
      const entry = entries.get(series.id);
      entry?.heatmap.draw(view, { colormap, domain: domainOf(entry), rowOrigin: options.rowOrigin });
    }
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data') {
      if (signal.kind === 'removed') releaseEntry(signal.seriesId);
      if (signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  // Legend swatches are colormap colours, which follow the theme's colormap.
  ctx.on('theme', () => ctx.notifyLegendItemsChanged());

  // Every drawn matrix's cell bands, so `auto` axes show the whole matrix (FR 7), and a replaced
  // matrix of another shape refits them (FR 9). Hidden series count, as in the other chart types.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const series of ctx.drawnSeries()) {
      if (!drawable(series)) continue;
      const bounds = heatmapBounds(series.store.rows, series.store.columns, options.rowOrigin);
      if (bounds === undefined) continue;
      xMin = Math.min(xMin, bounds.x[0]);
      xMax = Math.max(xMax, bounds.x[1]);
      yMin = Math.min(yMin, bounds.y[0]);
      yMax = Math.max(yMax, bounds.y[1]);
    }
    if (!(xMax > xMin && yMax > yMin)) return undefined;
    return { x: [xMin, xMax], y: [yMin, yMax] };
  });

  return {
    update(next) {
      const resolved = resolveAttentionHeatmapOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      // The lookup texture is rebuilt only when the resolved colormap differs: no matrix upload.
      if (previous.colormap !== resolved.colormap) colormap.setColormap(resolved.colormap);
      if (!sameSeries || previous.colormap !== resolved.colormap) ctx.notifyLegendItemsChanged();
      if (
        !sameSeries ||
        previous.colormap !== resolved.colormap ||
        !sameDomain(previous.colorDomain, resolved.colorDomain) ||
        previous.rowOrigin !== resolved.rowOrigin
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      // Releases every texture and the program; the lookup texture is released here and, failing
      // that, with the plugin's GPU access.
      renderer.dispose();
      entries.clear();
      colormap.release();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const state = ctx.viewport.state;
      if (state.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = state.x.domain;
      const [bottom, top] = state.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];

      // Index arithmetic (FR 8): the cell whose band holds the pointer, as the shader finds it.
      const column = Math.floor(left + (pointer.x / width) * (right - left) + 0.5);
      const position = Math.floor(top - (pointer.y / height) * (top - bottom) + 0.5);
      const row = heatmapRowAt(position, options.rowOrigin);
      // The cell's centre, kept inside the plot when the cell is larger than the view, since the
      // core drops hits positioned outside the plot area.
      const centre = {
        x: Math.min(Math.max(((column - left) / (right - left)) * width, 0), width),
        y: Math.min(Math.max(((top - position) / (top - bottom)) * height, 0), height),
      };

      const hits: HitTestResult[] = [];
      for (const series of ctx.drawnSeries()) {
        if (!series.visible || !drawable(series)) continue;
        const { rows, columns, values, rowLabels, columnLabels } = series.store;
        if (row < 0 || row >= rows || column < 0 || column >= columns) continue;
        const index = row * columns + column;
        const value = values[index];
        // Masked cells aren't drawn, so they aren't hit (FEAT-027 §20, decided: transparent).
        if (!Number.isFinite(value)) continue;
        const rowLabel = rowLabels?.[row] ?? String(row);
        const columnLabel = columnLabels?.[column] ?? String(column);
        hits.push({
          seriesId: series.id,
          index,
          values: { row, column, value },
          position: centre,
          distance: 0,
          // Query token → key token: the tooltip shows it in place of the series' name, with the
          // key token in its header too. Rendered as text only (§11).
          label: `${rowLabel} → ${columnLabel}`,
          color: cellColor(value, domainOf(entries.get(series.id))),
        });
      }
      return hits;
    },

    legendItems(): readonly LegendItem[] {
      // One item per series (FR 14), its swatch the colormap's high end: the series has no colour
      // of its own on screen. No colour bar: out of scope (§17).
      const swatch = colormap.colormap.interpolate(1);
      return ctx.drawnSeries().map((series) => ({
        id: series.id,
        label: series.name,
        color: swatch,
        visible: series.visible,
        toggle: () => {
          const current = ctx.getSeries(series.id);
          if (current !== undefined) ctx.series(series.id).setStyle({ visible: !current.visible });
        },
      }));
    },
  };
}

/**
 * The attention heatmap: a chart-type plugin that draws a transformer attention matrix, query
 * tokens × key tokens, as a grid of cells coloured on the GPU, with the tokens on the axes and the
 * weight on hover, for matrices up to 4096 × 4096 (FEAT-027). Cartesian only.
 *
 * **Data.** It draws every series holding a matrix store, or those listed in
 * {@link AttentionHeatmapOptions.series}. Create the store with `createMatrixStore`: `values` holds
 * the weights in row-major order, one row per query token, with `rowLabels` the query tokens and
 * `columnLabels` the key tokens. Rows and columns may differ, as in cross-attention, and tokens may
 * repeat: cells are identified by index. A `Float32Array` of values is adopted by reference, so
 * don't mutate it afterwards. The store checks the shape when it's created or replaced and throws
 * `ChartGLError('INVALID_DATA')` when `values` or a label list has the wrong length.
 *
 * **Placement.** Both axes are put in `index` scale mode. Column `c` is centred on `x = c`. Row `r`
 * is centred on `y = -r` with row 0 at the top, the default, or on `y = r` with
 * {@link AttentionHeatmapOptions.rowOrigin} `'bottom'`. Each cell fills the unit square around its
 * centre. With `auto` axes, the default, the view spans the whole matrix. `chartTicks` labels x with
 * the key tokens and y with the query tokens, thinned so they never overlap; zooming in labels
 * more. `chartZoom` and `chartPan` work as on any Cartesian chart.
 *
 * **Colour.** Each cell's value is mapped onto {@link AttentionHeatmapOptions.colormap}, the theme's
 * colormap by default, over {@link AttentionHeatmapOptions.colorDomain}: by default each matrix's
 * smallest to largest finite value. Cells whose value is `NaN`, `Infinity` or `-Infinity`, such as
 * masked positions, aren't drawn: the chart's background shows through, and they're never hit.
 * Changing the colormap, the domain, the row origin, the theme or a series' visibility uploads
 * nothing: the matrix texture stays as it is.
 *
 * **Replacing the matrix.** To show another head or layer, replace the series' data with a new
 * matrix store through the `series` prop or `handle.series(id).replace(store)`, or call the
 * store's own `replace(input)` and then `handle.update()`. Only that series' texture is uploaded
 * again, on the next frame; a matrix of the same shape is written into the existing texture. An
 * `auto` domain is recomputed from the new values. With another shape, the labels follow at once,
 * and `auto` axes refit; a view the end user zoomed or panned stays where it is until
 * `handle.viewport.reset()`.
 *
 * **Size.** A matrix with more rows or columns than the GPU's maximum texture size (commonly 8192
 * to 16384) isn't drawn: `ChartGLError('DATA_TOO_LARGE')` names the series, reported before anything
 * is allocated, and the series draws nothing, with no axis extent or labels, until a matrix that
 * fits replaces it. The chart and its other plugins keep working. A matrix the GPU runs out of
 * memory for is handled the same way. Larger matrices need tiling, which isn't offered.
 *
 * **Hover.** `hitTest` finds the cell under the pointer by index arithmetic, O(1) per series. Each
 * hit has the cell's row-major `index`, `values` `{ row, column, value }`, a `label` of the form
 * `"query token → key token"` (indices when a matrix has no labels), the cell's colormap colour, the
 * cell's centre as its position, and a distance of 0. With `chartTooltip`, the header shows the key
 * token and the row shows the label and the weight. `legendItems` lists one item per series, named
 * after it, with the colormap's high-end colour as its swatch; its toggle shows or hides the series.
 *
 * **Lifecycle.** After a lost WebGL context is restored, every matrix is uploaded again from its
 * store, and the heatmap redraws identically. Removing the plugin or a series releases its texture.
 * Token labels and series names are rendered as text only, never as HTML.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link AttentionHeatmapOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'attentionHeatmap'` unless
 *   {@link AttentionHeatmapOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without uploading the matrix again.
 *
 * @example
 * ```tsx
 * const tokens = ['The', 'cat', 'sat', 'down'];
 * const attention = createMatrixStore({
 *   values: weights, // Float32Array of tokens.length × tokens.length, row-major
 *   rows: tokens.length,
 *   columns: tokens.length,
 *   rowLabels: tokens,
 *   columnLabels: tokens,
 * });
 *
 * <ChartGL
 *   plugins={[attentionHeatmap({ colormap: 'magma' }), chartTicks(), chartTooltip()]}
 *   series={[{ id: 'head-0', name: 'Layer 1, head 1', data: attention }]}
 * />
 * ```
 */
export function attentionHeatmap<const TName extends string = 'attentionHeatmap'>(
  options: AttentionHeatmapOptions<TName> = {},
): ChartTypePlugin<TName, undefined, AttentionHeatmapOptions<TName>> {
  return {
    name: options.name ?? ('attentionHeatmap' as TName),
    type: 'attentionHeatmap',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'matrix',
    install: (ctx, installOptions) => installAttentionHeatmap(ctx, installOptions),
  };
}
