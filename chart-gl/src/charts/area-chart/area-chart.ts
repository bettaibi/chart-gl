// The area chart (FEAT-017): a chart-type plugin that fills the region between each series' `y`
// and its baseline, `y0` or 0, through the gl-area renderer. It follows the line chart (FEAT-010)
// for everything but the mark: incremental sync, the visible range, hit tests by binary search,
// legend items and the development-only data checks. New code: time-chart has no area chart.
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
  SeriesSync,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { finiteColumnExtent, type Extent } from '../../data/column-extent.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { lowerBound } from '../../data/domain-search.js';
import { findOrderedDataProblem, orderedXExtent, type DrawnColumn } from '../../data/ordered-series.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlAreaRenderer, glAreaView, type GlArea } from '../../renderers/gl-area/index.js';
import {
  resolveAreaChartOptions,
  sameRestriction,
  type AreaChartOptions,
  type ResolvedAreaChartOptions,
} from './area-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The y column an area chart fills to: the first. */
const Y_COLUMN = 0;

/** What the plugin keeps per series it draws. */
interface SeriesEntry {
  readonly area: GlArea;
  /** Whether the area was created with the store's `y0` column as its lower edge, or with 0. */
  readonly hasBaselineColumn: boolean;
  /** The store last synced into the area. */
  store: ReadonlyColumnsStore | undefined;
  /** The colour string last parsed, and the colour it gave. */
  colorSource: string | undefined;
  color: Rgba;
  /** Development builds: why the series' data was rejected, or `undefined` while it's valid. */
  problem: string | undefined;
}

/** The y extent of one series' area: its `y` values and its baseline. */
interface TrackedExtent {
  readonly store: ReadonlyColumnsStore;
  revision: number;
  y: Extent | undefined;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

/** The columns an area series draws, which development builds check. */
function drawnColumns(store: ReadonlyColumnsStore): readonly DrawnColumn[] {
  return store.y0 === undefined ? [Y_COLUMN] : [Y_COLUMN, 'y0'];
}

function union(a: Extent | undefined, b: Extent | undefined): Extent | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/** The finite y extent of points `[start, end)` of an area: its `y` and its baseline, `y0` or 0. */
function areaExtent(store: ReadonlyColumnsStore, start: number, end: number): Extent | undefined {
  if (end <= start) return undefined;
  const y = store.y[Y_COLUMN];
  const values = y === undefined ? undefined : finiteColumnExtent(y, start, end);
  const baseline = store.y0 === undefined ? { min: 0, max: 0 } : finiteColumnExtent(store.y0, start, end);
  return union(values, baseline);
}

function installAreaChart(
  ctx: PluginContext,
  initialOptions: AreaChartOptions,
): ChartTypePluginInstance<undefined, AreaChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedAreaChartOptions = resolveAreaChartOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const renderer = createGlAreaRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  const entries = new Map<string, SeriesEntry>();
  const extents = new Map<string, TrackedExtent>();

  const reportInvalid = (series: SeriesState, problem: string): void => {
    ctx.reportError(
      new ChartGLError('INVALID_DATA', `${subject}: ${describeSeries(series.id)}: ${problem}; the series isn't drawn.`),
    );
  };

  /** Development builds: checks the points about to be drawn, reporting a newly invalid series. */
  const validate = (
    series: SeriesState,
    entry: SeriesEntry,
    store: ReadonlyColumnsStore,
    changes?: ColumnsPendingChanges,
  ) => {
    if (process.env.NODE_ENV !== 'production') {
      // An invalid series is checked whole again, so trimming or replacing the bad points clears it.
      const problem = findOrderedDataProblem(
        store,
        drawnColumns(store),
        entry.problem === undefined ? changes : undefined,
      );
      if (problem !== undefined && entry.problem === undefined) reportInvalid(series, problem);
      entry.problem = problem;
    }
  };

  /** The colour to fill a series with, parsed only when its colour string changes. */
  const colorOf = (series: SeriesState, entry: SeriesEntry): Rgba => {
    if (entry.colorSource === series.color) return entry.color;
    entry.colorSource = series.color;
    const parsed = ctx.parseColor(series.color);
    if (parsed !== undefined) {
      entry.color = parsed;
    } else {
      // Not a colour the browser accepts: fall back to the theme palette's colour for its position.
      const { palette } = ctx.theme;
      const position = Math.max(ctx.listSeries().indexOf(series), 0);
      entry.color = ctx.parseColor(palette[position % palette.length]) ?? [0, 0, 0, 1];
      if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: ${describeSeries(series.id)}: its colour isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
          ),
        );
      }
    }
    return entry.color;
  };

  const releaseEntry = (seriesId: string): void => {
    entries.get(seriesId)?.area.dispose();
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState, hasBaselineColumn: boolean): SeriesEntry => {
    const entry: SeriesEntry = {
      area: renderer.createArea({
        label: describeSeries(series.id),
        upper: Y_COLUMN,
        lower: hasBaselineColumn ? 'y0' : undefined,
      }),
      hasBaselineColumn,
      store: undefined,
      colorSource: undefined,
      color: [0, 0, 0, 1],
      problem: undefined,
    };
    entries.set(series.id, entry);
    return entry;
  };

  /** Brings every drawn series' GPU copy up to date with this frame's changes. */
  const syncSeries = (drawn: readonly SeriesState[], syncs: readonly SeriesSync[]): void => {
    const syncById = syncs.length > 0 ? new Map(syncs.map((sync) => [sync.series.id, sync])) : undefined;
    const live = new Set<string>();
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const hasBaselineColumn = store.y0 !== undefined;
      let entry = entries.get(series.id);
      // A replacement added or dropped the y0 column: the area's lower edge changes with it.
      if (entry !== undefined && entry.hasBaselineColumn !== hasBaselineColumn) {
        releaseEntry(series.id);
        entry = undefined;
      }
      entry ??= createEntry(series, hasBaselineColumn);
      const sync = syncById?.get(series.id);
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store) {
        // Unchanged since the last frame: nothing to upload.
        if (sync === undefined) continue;
        // The frame's changes describe the store it started with; any other store syncs whole.
        if (sync.store === store) changes = (sync as { readonly changes: ColumnsPendingChanges }).changes;
      }
      entry.store = store;
      validate(series, entry, store, changes);
      try {
        entry.area.sync(store, changes);
      } catch (error) {
        ctx.reportError(error);
      }
    }
    // Series no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
  };

  ctx.on('frame', (frame) => {
    const drawn = ctx.drawnSeries();
    syncSeries(drawn, frame.syncs);
    const view = glAreaView(ctx);
    if (view === undefined) return;
    const opacity = options.fillOpacity ?? ctx.theme.fillOpacity;
    for (const series of drawn) {
      if (!series.visible) continue;
      const entry = entries.get(series.id);
      if (entry === undefined || entry.problem !== undefined || entry.area.failed) continue;
      entry.area.draw(view, { color: colorOf(series, entry), opacity });
    }
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data') {
      if (signal.kind === 'removed') {
        releaseEntry(signal.seriesId);
        extents.delete(signal.seriesId);
      }
      if (signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  /**
   * A series' y extent, kept up to date from its store's pending changes in O(k) for k new points.
   * Like the chart's raw extent it grows with added points and never shrinks on a trim (FEAT-006
   * §20 Q2). Re-applying changes already seen, as after a frame that didn't acknowledge them, is
   * harmless: a union is idempotent.
   */
  const yExtentOf = (series: SeriesState, store: ReadonlyColumnsStore): Extent | undefined => {
    const tracked = extents.get(series.id);
    if (tracked === undefined || tracked.store !== store) {
      const fresh: TrackedExtent = { store, revision: store.revision, y: areaExtent(store, 0, store.length) };
      extents.set(series.id, fresh);
      return fresh.y;
    }
    if (tracked.revision !== store.revision) {
      const changes = store.pendingChanges;
      tracked.revision = store.revision;
      if (changes.replaced) {
        tracked.y = areaExtent(store, 0, store.length);
      } else {
        const { length } = store;
        if (changes.addedAtHead > 0) tracked.y = union(tracked.y, areaExtent(store, 0, changes.addedAtHead));
        if (changes.addedAtTail > 0) tracked.y = union(tracked.y, areaExtent(store, length - changes.addedAtTail, length));
      }
    }
    return tracked.y;
  };

  // x: the first and last point of each ordered series, so `auto` x follows trims at either end,
  // as the line chart does. y: the values and the baseline, so `auto` y shows the whole fill, down
  // to 0 or to `y0`. Contributing y replaces the raw y extent for the series this plugin draws, so
  // it covers their values too. Hidden series count, as they do in the raw extent.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let x: Extent | undefined;
    let y: Extent | undefined;
    const live = new Set<string>();
    for (const series of ctx.drawnSeries()) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const xExtent = orderedXExtent(store);
      if (xExtent !== undefined) x = union(x, { min: xExtent[0], max: xExtent[1] });
      y = union(y, yExtentOf(series, store));
    }
    for (const seriesId of [...extents.keys()]) {
      if (!live.has(seriesId)) extents.delete(seriesId);
    }
    if (x === undefined && y === undefined) return undefined;
    return {
      ...(x === undefined ? {} : { x: [x.min, x.max] as const }),
      ...(y === undefined ? {} : { y: [y.min, y.max] as const }),
    };
  });

  return {
    update(next) {
      const resolved = resolveAreaChartOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      if (!sameSeries) ctx.notifyLegendItemsChanged();
      if (!sameSeries || previous.fillOpacity !== resolved.fillOpacity) ctx.requestUpdate();
    },

    dispose() {
      renderer.dispose();
      entries.clear();
      extents.clear();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const state = ctx.viewport.state;
      if (state.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = state.x.domain;
      const [bottom, top] = state.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const target = left + (pointer.x / width) * (right - left);

      const hits: HitTestResult[] = [];
      for (const series of ctx.drawnSeries()) {
        const { store } = series;
        // Below two points nothing is drawn, so nothing is hit.
        if (!series.visible || store.kind !== 'columns' || store.length < 2) continue;
        const entry = entries.get(series.id);
        if (entry?.problem !== undefined || entry?.area.failed === true) continue;

        // The nearest point in x: the first at or after the pointer, or the one before it.
        const { x, length } = store;
        const after = lowerBound(x, target);
        let index = after;
        if (after === length || (after > 0 && target - x[after - 1] <= x[after] - target)) index = after - 1;

        const y = store.y[Y_COLUMN][index];
        const y0 = store.y0 === undefined ? 0 : store.y0[index];
        const position = {
          x: ((x[index] - left) / (right - left)) * width,
          y: height - ((y - bottom) / (top - bottom)) * height,
        };
        // Outside the plot area, NaN included: no hit for this series.
        if (!(position.x >= 0 && position.x <= width && position.y >= 0 && position.y <= height)) continue;
        hits.push({
          seriesId: series.id,
          index,
          values: { x: x[index], y, y0 },
          position,
          distance: Math.hypot(position.x - pointer.x, position.y - pointer.y),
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
 * The area chart: a chart-type plugin that fills the region between each series' values and a
 * baseline on the GPU, for up to millions of ordered points with streaming (FEAT-017). Cartesian
 * only.
 *
 * **Data.** It draws every series holding a columns store, or those listed in
 * {@link AreaChartOptions.series}: the region between the first `y` column and the baseline, the
 * store's `y0` column when it has one and `y = 0` otherwise, from the first point to the last, with
 * straight edges between consecutive points. Where `y` crosses the baseline, both sides of the
 * crossing are filled. Each series' x must be non-decreasing. Series given as columns or `{ x, y }`
 * points are checked in development builds, and a series whose x decreases, or whose `y` or `y0`
 * holds NaN or ±Infinity, isn't drawn and is reported as `ChartGLError('INVALID_DATA')` naming the
 * series, never its values. Production builds skip these per-point checks: such data then draws
 * wrongly, but nothing throws. A `y0` column of a different length from `x` is rejected when the
 * series is set, as every columns store rejects one. Typed arrays are adopted by reference, so
 * don't mutate them after passing them in.
 *
 * **Drawing.** Each area is filled in its series' colour, or the theme palette's, at the fill
 * opacity: {@link AreaChartOptions.fillOpacity}, or the theme's `--chartgl-fill-opacity` (default
 * `0.4`). Only the points inside the visible x domain are drawn, plus one point either side, so the
 * fill reaches both plot edges. A series with fewer than two points draws nothing. Appending,
 * prepending or trimming uploads only the changed points; changing colour, visibility or the fill
 * opacity uploads nothing. After a lost WebGL context is restored, every area is redrawn from the
 * series' data. With an `auto` y axis, the y domain includes each series' baseline as well as its
 * values, so the whole fill is in view.
 *
 * **Hover.** `hitTest` returns, for each visible series it draws, the point nearest the pointer in
 * x, found by binary search, with its index, `{ x, y, y0 }` values (`y0` is 0 without a `y0`
 * column), its position on the upper edge and its distance in pixels, unless that point lies
 * outside the plot area. `legendItems` lists one item per series it draws, whose toggle shows or
 * hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link AreaChartOptions}. Invalid options throw `ChartGLError('INVALID_DATA')`
 *   when the plugin is installed or updated: development builds rethrow it, production builds
 *   report it.
 * @returns The plugin definition, named `'areaChart'` unless {@link AreaChartOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without uploading
 *   data again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[areaChart({ fillOpacity: 0.3 })]}
 *   series={[
 *     { id: 'load', name: 'CPU load', data: { x: time, y: load } },
 *     { id: 'range', name: 'Min to max', data: { x: time, y: max, y0: min } },
 *   ]}
 * />
 * ```
 */
export function areaChart<const TName extends string = 'areaChart'>(
  options: AreaChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, AreaChartOptions<TName>> {
  return {
    name: options.name ?? ('areaChart' as TName),
    type: 'areaChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installAreaChart(ctx, installOptions),
  };
}
