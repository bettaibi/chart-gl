// The histogram (FEAT-021): a chart-type plugin that bins each series' values with the bin
// transform (FEAT-003) and draws one bar per bin, from its lower to its upper edge and from 0 to
// its count, through the gl-rect renderer (FEAT-019), on a continuous x axis. It follows the stacked
// bar chart (FEAT-020) for wiring a transform to gl-rect: the transform is brought up to date from
// the extent provider, the frame and the hit test alike, its derived store is synced and then
// acknowledged, and it's released with the series or the plugin. New code: time-chart has no
// histogram.
//
// Bins are computed when the data or the bin options change, never on zoom or pan: the transform
// knows nothing of the viewport (Architecture §8, §12).
//
// Several series are overlaid, each binned over its own values with the same options and drawn in
// series order in its own colour (FEAT-021 §20, open: see `docs/features/things-to-flag.md`).
import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  ExtentContribution,
  HitTestResult,
  LegendItem,
  PlotPoint,
  PluginContext,
  Rgba,
  SeriesState,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { Extent } from '../../data/column-extent.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { upperBound } from '../../data/domain-search.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlRectRenderer, glRectView, type GlRects } from '../../renderers/gl-rect/index.js';
import { createBinTransform, type BinTransform } from '../../transforms/bin-transform.js';
import {
  resolveHistogramOptions,
  sameBinOptions,
  sameRestriction,
  type HistogramOptions,
  type ResolvedHistogramOptions,
} from './histogram-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The column a series' values are read from: its first `y` column, Float32 (§11). */
const VALUE_COLUMN = 0;
/** The bin store's columns, as the bin transform lays them out: `y[0]` the count, `y[1]` the width. */
const COUNT_COLUMN = 0;
const WIDTH_COLUMN = 1;
/**
 * How far, in CSS pixels, the pointer may be outside every bin and still hit the nearest one: a
 * bin of zero width, as all-equal values give, is drawn one device pixel wide, so it can be hovered.
 */
const EDGE_SLOP = 1;

/** What the plugin keeps per series it draws. */
interface SeriesBins {
  /** The store the transform bins: when the series' store changes, the entry is rebuilt. */
  readonly store: ReadonlyColumnsStore;
  readonly transform: BinTransform;
  /** The bins on the GPU: x the lower edge, upper edge the count, width the bin's width. */
  readonly rects: GlRects;
  /** The bin store's revision last uploaded, or -1 before the first upload. */
  syncedRevision: number;
  /** The bins last uploaded, so a count change uploads only from the first changed bin. */
  syncedLower: Float64Array;
  syncedCounts: Float32Array;
  syncedWidths: Float32Array;
  /** The largest count, for the y extent, and the bin store's revision it was computed at. */
  maxCount: number;
  maxCountRevision: number;
  /** Whether the transform's last update threw, so the failure is reported once per run. */
  failing: boolean;
}

/** The colour string last parsed for a series, and the colour it gave. */
interface SeriesColor {
  source: string;
  color: Rgba;
}

/** A drawn series whose bins are up to date. */
interface DrawnBins {
  readonly series: SeriesState;
  readonly entry: SeriesBins;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function union(a: Extent | undefined, b: Extent | undefined): Extent | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

function sameValues(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * The first bin whose count differs from what was uploaded, `-1` when none does, or `0` when the
 * bins themselves moved, which needs a full upload.
 */
function firstChangedBin(entry: SeriesBins, output: ReadonlyColumnsStore): number {
  const lower = output.x;
  const counts = output.y[COUNT_COLUMN];
  const widths = output.y[WIDTH_COLUMN];
  if (counts === undefined || widths === undefined) return 0;
  if (!sameValues(lower, entry.syncedLower) || !sameValues(widths, entry.syncedWidths)) return 0;
  const synced = entry.syncedCounts;
  for (let bin = 0; bin < counts.length; bin++) if (counts[bin] !== synced[bin]) return bin;
  return -1;
}

function installHistogram(
  ctx: PluginContext,
  initialOptions: HistogramOptions,
): ChartTypePluginInstance<undefined, HistogramOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedHistogramOptions = resolveHistogramOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const renderer = createGlRectRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  const entries = new Map<string, SeriesBins>();
  const colors = new Map<string, SeriesColor>();
  /** Stores a bin transform couldn't be created for, already reported: not retried every call. */
  let rejected = new WeakSet<ReadonlyColumnsStore>();

  const releaseEntry = (seriesId: string): void => {
    const entry = entries.get(seriesId);
    if (entry === undefined) return;
    // Disposing the transform empties its bin store and stops observing the series' store.
    entry.transform.dispose();
    entry.rects.dispose();
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState, store: ReadonlyColumnsStore): SeriesBins | undefined => {
    let transform: BinTransform;
    try {
      // Bins the values now, at O(n): the only full pass until the data or the bin options change.
      transform = createBinTransform({ store, column: VALUE_COLUMN }, options.bins);
    } catch (error) {
      rejected.add(store);
      ctx.reportError(error);
      return undefined;
    }
    const entry: SeriesBins = {
      store,
      transform,
      rects: renderer.createRects({ label: describeSeries(series.id), upper: COUNT_COLUMN, width: WIDTH_COLUMN }),
      syncedRevision: -1,
      syncedLower: new Float64Array(0),
      syncedCounts: new Float32Array(0),
      syncedWidths: new Float32Array(0),
      maxCount: 0,
      maxCountRevision: -1,
      failing: false,
    };
    entries.set(series.id, entry);
    return entry;
  };

  /**
   * Brings every drawn series' bins up to date with its store and the bin options, and returns the
   * series whose bins are valid, in series order, hidden ones included. Cheap when nothing changed,
   * so the extent provider, the frame and the hit test each call it: the transform does no work
   * unless its input's revision or its options moved.
   */
  const refresh = (): DrawnBins[] => {
    const drawn: DrawnBins[] = [];
    const live = new Set<string>();
    for (const series of ctx.drawnSeries()) {
      if (series.store.kind !== 'columns') continue;
      const store = series.store;
      live.add(series.id);
      let entry = entries.get(series.id);
      if (entry !== undefined && entry.store !== store) {
        // The series was given a new store, by `replace()` through the handle or a new `data` prop:
        // bin it from scratch.
        releaseEntry(series.id);
        entry = undefined;
      }
      if (entry === undefined && !rejected.has(store)) entry = createEntry(series, store);
      if (entry === undefined) continue;
      try {
        entry.transform.update();
        entry.failing = false;
      } catch (error) {
        if (!entry.failing) ctx.reportError(error);
        entry.failing = true;
        continue;
      }
      drawn.push({ series, entry });
    }
    // Series no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
    return drawn;
  };

  /**
   * Brings a series' GPU copy of its bins up to date, then acknowledges the bin store. The bin
   * transform reports every change as a replacement, since bins are few. When only counts changed,
   * as when values are appended to fixed bins, the bins from the first changed one onward are
   * uploaded as a rewrite of the store's tail, so the textures are kept and the unchanged bins
   * before it aren't uploaded again. When the bins moved, everything is uploaded.
   */
  const syncBins = (entry: SeriesBins): void => {
    const { output } = entry.transform;
    if (output.revision === entry.syncedRevision) return;
    const first = entry.syncedRevision < 0 || entry.rects.failed ? 0 : firstChangedBin(entry, output);
    if (first !== -1) {
      const rewritten = output.length - first;
      const changes: ColumnsPendingChanges | undefined =
        first === 0
          ? undefined
          : { replaced: false, addedAtHead: 0, removedFromHead: 0, addedAtTail: rewritten, removedFromTail: rewritten };
      try {
        entry.rects.sync(output, changes);
      } catch (error) {
        ctx.reportError(error);
      }
      entry.syncedLower = output.x.slice();
      entry.syncedCounts = (output.y[COUNT_COLUMN] ?? new Float32Array(0)).slice();
      entry.syncedWidths = (output.y[WIDTH_COLUMN] ?? new Float32Array(0)).slice();
    }
    entry.syncedRevision = output.revision;
    output.acknowledgeSync();
  };

  /** The colour to fill a series' bins with, parsed only when its colour string changes. */
  const colorOf = (series: SeriesState): Rgba => {
    const cached = colors.get(series.id);
    if (cached?.source === series.color) return cached.color;
    let color = ctx.parseColor(series.color);
    if (color === undefined) {
      // Not a colour the browser accepts: fall back to the theme palette's colour for its position.
      const { palette } = ctx.theme;
      const position = Math.max(ctx.listSeries().indexOf(series), 0);
      color = ctx.parseColor(palette[position % palette.length]) ?? [0, 0, 0, 1];
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: ${describeSeries(series.id)}: its colour isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
          ),
        );
      }
    }
    colors.set(series.id, { source: series.color, color });
    return color;
  };

  /** The largest count of a series' bins, recomputed only when its bins change: O(bins). */
  const maxCountOf = (entry: SeriesBins): number => {
    const { output } = entry.transform;
    if (entry.maxCountRevision !== output.revision) {
      entry.maxCountRevision = output.revision;
      const counts = output.y[COUNT_COLUMN];
      let max = 0;
      if (counts !== undefined) for (let bin = 0; bin < counts.length; bin++) if (counts[bin] > max) max = counts[bin];
      entry.maxCount = max;
    }
    return entry.maxCount;
  };

  ctx.on('frame', () => {
    const drawn = refresh();
    for (const { entry } of drawn) syncBins(entry);
    const view = glRectView(ctx);
    if (view === undefined) return;
    for (const { series, entry } of drawn) {
      // Visibility and colour are per draw: hiding, showing or recolouring uploads nothing.
      if (!series.visible || entry.rects.failed) continue;
      // Each bar spans its bin, from its lower edge to the lower edge plus its width.
      entry.rects.draw(view, { color: colorOf(series), xStart: 0, xEnd: 1 });
    }
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data') {
      if (signal.kind === 'removed') {
        releaseEntry(signal.seriesId);
        colors.delete(signal.seriesId);
      }
      if (signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  // x: from the first bin's lower edge to the last bin's upper edge, over every series. y: 0 to the
  // largest count, so `auto` y shows every bar whole. Contributing both replaces the raw extent of
  // the series this plugin draws, whose `x` column it ignores and whose values are on x, not y.
  // Hidden series count, as in the bar chart, so hiding one doesn't rescale the axes.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let x: Extent | undefined;
    let y: Extent | undefined;
    for (const { entry } of refresh()) {
      const domain = entry.transform.domain;
      if (domain === undefined) continue;
      x = union(x, { min: domain[0], max: domain[1] });
      y = union(y, { min: 0, max: maxCountOf(entry) });
    }
    if (x === undefined || y === undefined) return undefined;
    return { x: [x.min, x.max], y: [y.min, y.max] };
  });

  return {
    update(next) {
      const resolved = resolveHistogramOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      if (!sameSeries) ctx.notifyLegendItemsChanged();
      const sameBins = sameBinOptions(previous.bins, resolved.bins);
      if (!sameBins) {
        // The next update re-bins every value of every series, and the new bins are uploaded.
        for (const entry of entries.values()) entry.transform.setOptions(resolved.bins);
        rejected = new WeakSet();
      }
      if (!sameSeries || !sameBins) ctx.requestUpdate();
    },

    dispose() {
      for (const seriesId of [...entries.keys()]) releaseEntry(seriesId);
      renderer.dispose();
      colors.clear();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const viewState = ctx.viewport.state;
      if (viewState.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = viewState.x.domain;
      const [bottom, top] = viewState.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const target = left + (pointer.x / width) * (right - left);
      const toPixelX = (value: number) => ((value - left) / (right - left)) * width;
      const toPixelY = (value: number) => height - ((value - bottom) / (top - bottom)) * height;
      const zeroY = toPixelY(0);

      const hits: HitTestResult[] = [];
      for (const { series, entry } of refresh()) {
        // A hidden series isn't drawn, so it gives no hit.
        if (!series.visible || entry.rects.failed) continue;
        const { transform } = entry;
        const { output } = transform;
        const bins = output.length;
        if (bins === 0) continue;
        // The bin whose [x0, x1) holds the pointer, by binary search over the lower edges: O(log
        // bins). Bins are contiguous, so only a pointer before the first bin or after the last one
        // misses, and then the nearest bin still counts within EDGE_SLOP pixels.
        const bin = Math.min(Math.max(upperBound(output.x, target) - 1, 0), bins - 1);
        const x0 = transform.lowerEdge(bin);
        const x1 = transform.upperEdge(bin);
        const inside = x0 <= target && (target < x1 || (bin === bins - 1 && target <= x1));
        const barLeft = toPixelX(x0);
        const barRight = toPixelX(x1);
        const dx = Math.max(barLeft - pointer.x, 0, pointer.x - barRight);
        if (!inside && dx > EDGE_SLOP) continue;

        const count = transform.count(bin);
        const countY = toPixelY(count);
        const barTop = Math.min(countY, zeroY);
        const barBottom = Math.max(countY, zeroY);
        // 0 inside the bar, otherwise the distance to its nearest edge or corner.
        const dy = Math.max(barTop - pointer.y, 0, pointer.y - barBottom);
        // The centre of the bar's visible part on its count, kept inside the plot, since the core
        // drops hits positioned outside the plot area: zoomed in, a bin can be wider than the view.
        const visibleLeft = Math.min(Math.max(barLeft, 0), width);
        const visibleRight = Math.min(Math.max(barRight, 0), width);
        hits.push({
          seriesId: series.id,
          index: bin,
          values: { x0, x1, y: count },
          position: { x: (visibleLeft + visibleRight) / 2, y: Math.min(Math.max(countY, 0), height) },
          distance: Math.hypot(dx, dy),
        });
      }
      return hits;
    },

    legendItems(): readonly LegendItem[] {
      return ctx.drawnSeries().map((series) => ({
        id: series.id,
        label: series.name,
        color: series.color,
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
 * The histogram: a chart-type plugin that bins each series' values and draws one bar per bin on the
 * GPU, so the distribution of millions of values shows without the app binning them first
 * (FEAT-021). Cartesian only, on a continuous x axis: `linear` by default.
 *
 * **Data.** It draws every series holding a columns store, or those listed in
 * {@link HistogramOptions.series}. A series' values are its first `y` column, in any order; its
 * `x` column is ignored, so it can hold anything of the same length, such as each value's index or
 * timestamp: `{ x: indices, y: latencies }`. Other `y` columns and `y0` are ignored. `NaN` and
 * ±Infinity values are never counted, and no error is reported for them: an automatic domain
 * covers the finite values only. Typed arrays are adopted by reference, so don't mutate them after
 * passing them in.
 *
 * **Bins.** The values are binned by the bin transform (`createBinTransform`), with d3-array's
 * semantics: each bin includes its lower edge and excludes its upper edge, except the last bin,
 * which includes both. By default the bin count comes from Sturges' rule and the domain from the
 * data, both rounded to nice values, as d3-array's `bin()` does. Set
 * {@link HistogramOptions.count}, {@link HistogramOptions.thresholds} or
 * {@link HistogramOptions.domain} to choose them. Thresholds outside the domain are dropped, as in
 * d3-array. Each series is binned over its own values, with the same options: to give several
 * series the same bin edges, set the thresholds, or a count and a domain.
 *
 * **When bins are computed.** When a series' data or the bin options change, never on zoom or pan:
 * zooming in shows the same bins, larger. Binning costs O(n) on the main thread, about 0.14 s per
 * 10 million values. With fixed bins, a domain with a count or thresholds, values appended or
 * trimmed through the handle update the counts in O(k) for k values. Otherwise every change can
 * move the bin edges, so the series is binned again in full on the next frame. Either way only the
 * bins are uploaded, never the values, and when only counts changed, only the bins from the first
 * changed one onward.
 *
 * **Drawing.** Each bin is a bar from its lower to its upper edge, so neighbouring bars touch, and
 * from 0 to its count, in its series' colour, or the theme palette's. Several series are overlaid
 * in series order, the last on top: give them colours with some transparency, such as
 * `'rgba(37, 99, 235, 0.5)'`, to see every one. Only the bins in the visible x range are drawn,
 * with one instanced draw call per series and texture segment of 524,288 bins. Bars are at least
 * one device pixel wide. Changing a series' colour, name or visibility uploads nothing. After a lost WebGL context is restored, the same bins
 * are redrawn from the bin store, without binning again. With an `auto` x axis, the domain spans
 * every series' bins, and with an `auto` y axis, it runs from 0 to the largest count. Hidden series
 * count toward both. When the plugin is disposed, its textures and every series' bins are released.
 *
 * **Hover.** `hitTest` finds, for each visible series, the bin whose range holds the pointer's x, by
 * binary search over the bin edges. Its hit has the bin's index as its `index`, and the values
 * `x0` and `x1`, the bin's lower and upper edges, and `y`, its exact count, which the tooltip shows
 * in each row. The position is the centre of the bar's top, and the distance is 0 when the pointer
 * is inside the bar, otherwise the distance in pixels to it. `chartTooltip` shows the count in
 * each row and the pointer's x in its header: to show the bin's range, read `hit.values.x0` and
 * `hit.values.x1` in its `getPointLabel` or `valueFormat`. `legendItems` lists one item per series
 * it draws, whose toggle shows or hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link HistogramOptions}. Invalid options, such as both a count and
 *   thresholds, a count that isn't a whole number from 1 to 1,000,000, thresholds that aren't
 *   finite and strictly ascending, or a domain that isn't finite or is inverted, throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'histogram'` unless {@link HistogramOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them, and re-bins only when
 *   the bin options changed.
 *
 * @example
 * ```tsx
 * // Response times in milliseconds; x is each value's index, which the histogram ignores.
 * const latencies = Float32Array.from(samples);
 * const x = Float64Array.from(latencies, (_, index) => index);
 *
 * <ChartGL
 *   plugins={[histogram({ count: 40 }), chartTicks(), chartTooltip()]}
 *   series={[{ id: 'latency', name: 'Latency', data: { x, y: latencies } }]}
 * />
 * ```
 */
export function histogram<const TName extends string = 'histogram'>(
  options: HistogramOptions<TName> = {},
): ChartTypePlugin<TName, undefined, HistogramOptions<TName>> {
  return {
    name: options.name ?? ('histogram' as TName),
    type: 'histogram',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installHistogram(ctx, installOptions),
  };
}
