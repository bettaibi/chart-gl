// The accuracy curve (FEAT-022): a chart-type plugin for ML training metrics. Each run is a series
// whose first `y` column is the metric per step, drawn as a line through gl-line, and whose
// optional second and third `y` columns are the lower and upper bounds of a variance band, filled
// through gl-area beneath every line. Runs stream in through the handle as training goes on. It
// follows the line chart (FEAT-010) for incremental sync, hit tests by binary search, legend items
// and the development-only data checks; it composes the exported renderers, never `lineChart` or
// `areaChart` themselves (Architecture §7). New code: time-chart has no accuracy curve.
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
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { lowerBound } from '../../data/domain-search.js';
import { findOrderedDataProblem, orderedXExtent, type DrawnColumn } from '../../data/ordered-series.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlAreaRenderer, type GlArea } from '../../renderers/gl-area/index.js';
import { createGlLineRenderer, glLineView, type GlLine } from '../../renderers/gl-line/index.js';
import {
  resolveAccuracyCurveOptions,
  sameRestriction,
  type AccuracyCurveOptions,
  type ResolvedAccuracyCurveOptions,
} from './accuracy-curve-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The `y` column holding a run's metric. */
const METRIC_COLUMN = 0;
/** The `y` column holding a run's lower band bound, when it has a band. */
const LOWER_COLUMN = 1;
/** The `y` column holding a run's upper band bound, when it has a band. */
const UPPER_COLUMN = 2;

/** The columns a run without a band draws, and with one, which development builds check. */
const LINE_COLUMNS: readonly DrawnColumn[] = [METRIC_COLUMN];
const BAND_COLUMNS: readonly DrawnColumn[] = [METRIC_COLUMN, LOWER_COLUMN, UPPER_COLUMN];

/** What the plugin keeps per run it draws. */
interface RunEntry {
  readonly line: GlLine;
  /** The run's band, while its store has band columns. */
  band: GlArea | undefined;
  /** The store last seen for the run, synced or not. */
  store: ReadonlyColumnsStore | undefined;
  /**
   * Whether the GPU copies missed changes while the run's columns were invalid, so the next valid
   * store is uploaded whole.
   */
  stale: boolean;
  /** The colour string last parsed, and the colour it gave. */
  colorSource: string | undefined;
  color: Rgba;
  /** Every build: why the run's columns don't form a run, or `undefined` while they do. */
  shapeProblem: string | undefined;
  /** Development builds: why the run's points were rejected, or `undefined` while they're valid. */
  problem: string | undefined;
}

function describeRun(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

/**
 * Why a store's columns don't form a run, or `undefined` when they do: a run has the metric
 * alone, or the metric with both band bounds. Equal lengths are guaranteed by the store itself,
 * which rejects a column of another length when the series is set. O(1), so every build checks it.
 */
function findShapeProblem(store: ReadonlyColumnsStore): string | undefined {
  const columns = store.y.length;
  if (columns === 1 || columns === 3) return undefined;
  if (columns === 2) {
    return 'it has a lower band column (y[1]) but no upper band column (y[2]); give both bounds or neither';
  }
  return `it has ${columns} y columns; a run takes 1 (the metric) or 3 (the metric, then the lower and upper band bounds)`;
}

function hasBand(store: ReadonlyColumnsStore): boolean {
  return store.y.length === 3;
}

function installAccuracyCurve(
  ctx: PluginContext,
  initialOptions: AccuracyCurveOptions,
): ChartTypePluginInstance<undefined, AccuracyCurveOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedAccuracyCurveOptions = resolveAccuracyCurveOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const onError = (error: ChartGLError) => ctx.reportError(error);
  const lines = createGlLineRenderer(gpu, { onError });
  const bands = createGlAreaRenderer(gpu, { onError });
  const entries = new Map<string, RunEntry>();

  const reportInvalid = (series: SeriesState, problem: string): void => {
    ctx.reportError(
      new ChartGLError('INVALID_DATA', `${subject}: ${describeRun(series.id)}: ${problem}; the run isn't drawn.`),
    );
  };

  /** Development builds: checks the points about to be drawn, reporting a newly invalid run. */
  const validate = (
    series: SeriesState,
    entry: RunEntry,
    store: ReadonlyColumnsStore,
    changes?: ColumnsPendingChanges,
  ) => {
    if (process.env.NODE_ENV !== 'production') {
      // An invalid run is checked whole again, so trimming or replacing the bad points clears it.
      const problem = findOrderedDataProblem(
        store,
        hasBand(store) ? BAND_COLUMNS : LINE_COLUMNS,
        entry.problem === undefined ? changes : undefined,
      );
      if (problem !== undefined && entry.problem === undefined) reportInvalid(series, problem);
      entry.problem = problem;
    }
  };

  /** The colour to draw a run in, parsed only when its colour string changes. */
  const colorOf = (series: SeriesState, entry: RunEntry): Rgba => {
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
            `${subject}: ${describeRun(series.id)}: its colour isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
          ),
        );
      }
    }
    return entry.color;
  };

  /** Whether a run is drawn this frame: known, valid, and with a line that holds its data. */
  const isDrawn = (entry: RunEntry | undefined): entry is RunEntry =>
    entry !== undefined && entry.shapeProblem === undefined && entry.problem === undefined && !entry.line.failed;

  const releaseBand = (entry: RunEntry): void => {
    entry.band?.dispose();
    entry.band = undefined;
  };

  const releaseEntry = (seriesId: string): void => {
    const entry = entries.get(seriesId);
    if (entry === undefined) return;
    entry.line.dispose();
    releaseBand(entry);
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState): RunEntry => {
    const entry: RunEntry = {
      line: lines.createLine({ label: describeRun(series.id), yColumn: METRIC_COLUMN }),
      band: undefined,
      store: undefined,
      stale: false,
      colorSource: undefined,
      color: [0, 0, 0, 1],
      shapeProblem: undefined,
      problem: undefined,
    };
    entries.set(series.id, entry);
    return entry;
  };

  /** Brings every drawn run's GPU copies, line and band, up to date with this frame's changes. */
  const syncRuns = (drawn: readonly SeriesState[], syncs: readonly SeriesSync[]): void => {
    const syncById = syncs.length > 0 ? new Map(syncs.map((sync) => [sync.series.id, sync])) : undefined;
    const live = new Set<string>();
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const entry = entries.get(series.id) ?? createEntry(series);
      const sync = syncById?.get(series.id);
      // Unchanged since the last frame: nothing to check or upload.
      if (entry.store === store && sync === undefined) continue;
      // The frame's changes describe the store it started with; any other store, or a store whose
      // earlier changes were skipped while it was invalid, syncs whole.
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store && !entry.stale && sync !== undefined && sync.store === store) {
        changes = (sync as { readonly changes: ColumnsPendingChanges }).changes;
      }
      entry.store = store;

      // The band columns are checked in every build: both bounds or neither (FR 10).
      const shapeProblem = findShapeProblem(store);
      if (shapeProblem !== undefined && entry.shapeProblem === undefined) reportInvalid(series, shapeProblem);
      entry.shapeProblem = shapeProblem;
      if (shapeProblem !== undefined) {
        entry.stale = true;
        continue;
      }
      entry.stale = false;

      // A replacement added or dropped the band: create or release the band's area. A new area
      // uploads the whole store on its first sync, whatever `changes` says.
      if (hasBand(store)) {
        entry.band ??= bands.createArea({
          label: `${describeRun(series.id)} band`,
          lower: LOWER_COLUMN,
          upper: UPPER_COLUMN,
        });
      } else {
        releaseBand(entry);
      }

      validate(series, entry, store, changes);
      try {
        entry.line.sync(store, changes);
      } catch (error) {
        ctx.reportError(error);
      }
      if (entry.band !== undefined) {
        try {
          entry.band.sync(store, changes);
        } catch (error) {
          ctx.reportError(error);
        }
      }
    }
    // Runs no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
  };

  ctx.on('frame', (frame) => {
    const drawn = ctx.drawnSeries();
    syncRuns(drawn, frame.syncs);
    // A gl-line view is a gl-area view too: one view for both renderers.
    const view = glLineView(ctx);
    if (view === undefined) return;
    const visible: (readonly [SeriesState, RunEntry])[] = [];
    for (const series of drawn) {
      const entry = entries.get(series.id);
      if (series.visible && isDrawn(entry)) visible.push([series, entry]);
    }
    // Every band first, then every line, so no run's band covers another run's line.
    const opacity = options.bandOpacity ?? ctx.theme.fillOpacity;
    for (const [series, entry] of visible) {
      if (entry.band !== undefined && !entry.band.failed) {
        entry.band.draw(view, { color: colorOf(series, entry), opacity });
      }
    }
    for (const [series, entry] of visible) {
      entry.line.draw(view, {
        color: colorOf(series, entry),
        lineType: 'line',
        lineWidth: options.lineWidth,
        stepLocation: 1,
      });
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

  // x: the first and last step of each run, so `auto` x follows trims at either end, as the line
  // chart does. y keeps the raw extent, which already spans every `y` column: the metric and both
  // band bounds, so an `auto` y axis shows the whole band.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let min = Infinity;
    let max = -Infinity;
    for (const series of ctx.drawnSeries()) {
      if (series.store.kind !== 'columns') continue;
      const extent = orderedXExtent(series.store);
      if (extent === undefined) continue;
      min = Math.min(min, extent[0]);
      max = Math.max(max, extent[1]);
    }
    return min <= max ? { x: [min, max] } : undefined;
  });

  return {
    update(next) {
      const resolved = resolveAccuracyCurveOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      if (!sameSeries) ctx.notifyLegendItemsChanged();
      if (
        !sameSeries ||
        previous.lineWidth !== resolved.lineWidth ||
        previous.bandOpacity !== resolved.bandOpacity
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      lines.dispose();
      bands.dispose();
      entries.clear();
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
        // Below two steps nothing is drawn, so nothing is hit.
        if (!series.visible || store.kind !== 'columns' || store.length < 2) continue;
        if (!isDrawn(entries.get(series.id))) continue;

        const { x, length } = store;
        // A run that stopped early, or started late, has no step near a pointer beyond its ends:
        // half its mean step spacing is as far past an end as its end step is still the nearest.
        const halfStep = (x[length - 1] - x[0]) / (length - 1) / 2;
        if (target < x[0] - halfStep || target > x[length - 1] + halfStep) continue;

        // The nearest step in x: the first at or after the pointer, or the one before it.
        const after = lowerBound(x, target);
        let index = after;
        if (after === length || (after > 0 && target - x[after - 1] <= x[after] - target)) index = after - 1;

        const y = store.y[METRIC_COLUMN][index];
        const position = {
          x: ((x[index] - left) / (right - left)) * width,
          y: height - ((y - bottom) / (top - bottom)) * height,
        };
        // Outside the plot area, NaN included: no hit for this run.
        if (!(position.x >= 0 && position.x <= width && position.y >= 0 && position.y <= height)) continue;
        const values: Record<string, number> = { x: x[index], y };
        if (hasBand(store)) {
          values.lower = store.y[LOWER_COLUMN][index];
          values.upper = store.y[UPPER_COLUMN][index];
        }
        hits.push({
          seriesId: series.id,
          index,
          values,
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
        // One item per run: its visibility hides or shows the line and the band together.
        toggle: () => {
          const current = ctx.getSeries(series.id);
          if (current !== undefined) ctx.series(series.id).setStyle({ visible: !current.visible });
        },
      }));
    },
  };
}

/**
 * The accuracy curve: a chart-type plugin for ML training metrics, such as accuracy or loss per
 * step or epoch, for one or more runs, each with an optional variance band (FEAT-022). Runs can
 * stream in as training goes on. Cartesian only, on a linear x axis of steps or epochs.
 *
 * **Data.** Each run is a series holding a columns store, and the plugin draws every such series,
 * or those listed in {@link AccuracyCurveOptions.series}. A run's `x` is its step, ascending, and
 * its `y` is either the metric alone, `y: metric`, or the metric followed by the band's lower and
 * upper bounds, `y: [metric, lower, upper]`. Every column has one value per step: a column of
 * another length is rejected when the series is set. A run with two `y` columns, a lower bound but
 * no upper bound, or with more than three, isn't drawn and is reported as
 * `ChartGLError('INVALID_DATA')` naming the run, in every build. Development builds also check each
 * run's points: a run whose steps decrease, or whose metric or band holds NaN or ±Infinity, isn't
 * drawn and is reported the same way, naming the run, never its values. Production builds skip
 * these per-point checks: such data then draws wrongly, but nothing throws. The library computes
 * no statistics: supply the bounds, such as mean ± one standard deviation, and any smoothing,
 * yourself. Typed arrays are adopted by reference, so don't mutate them after passing them in.
 *
 * **Drawing.** Each run's metric is a line in its series' colour, or the theme palette's, of
 * {@link AccuracyCurveOptions.lineWidth}. A run with a band also fills the region between its
 * lower and upper bounds in the same colour at the band opacity:
 * {@link AccuracyCurveOptions.bandOpacity}, or the theme's `--chartgl-fill-opacity` (default
 * `0.4`). Every band is drawn beneath every line, so no run's band hides another run's line. Where
 * the lower bound rises above the upper, the region between them is still filled. A run with
 * fewer than two steps draws nothing. Only the steps inside the visible x domain are drawn, plus
 * one either side. Appending, prepending or trimming steps uploads only the changed steps, to the
 * line and the band alike, so live training with the x axis in `follow` mode stays O(k) per
 * append; changing a run's colour, name or visibility, or an option, uploads nothing. After a lost
 * WebGL context is restored, every line and band is redrawn from the runs' data. With an `auto` y
 * axis, the y domain spans each run's metric and band.
 *
 * **Hover.** `hitTest` returns, for each visible run, the step nearest the pointer in x, found by
 * binary search, with its index, `{ x, y }` values (`y` is the metric) plus `{ lower, upper }` for
 * a run with a band, its position on the line and its distance in pixels. A run gives no hit when
 * the pointer is beyond its first or last step by more than half its mean step spacing, as for a
 * run that stopped early, nor when that step lies outside the plot area. The default tooltip shows
 * `y`; its `valueFormat` can read `lower` and `upper` from the hit. `legendItems` lists one item
 * per run, whose toggle shows or hides the run's line and band together.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link AccuracyCurveOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'accuracyCurve'` unless {@link AccuracyCurveOptions.name}
 *   says otherwise. Its options can change on every render: `update` applies them without
 *   uploading data again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[accuracyCurve({ bandOpacity: 0.25 }), chartTicks(), chartTooltip(), chartLegend()]}
 *   series={[
 *     { id: 'baseline', name: 'Baseline', data: { x: steps, y: [accuracy, lower, upper] } },
 *     { id: 'warmup', name: 'With warm-up', data: { x: steps, y: warmupAccuracy } },
 *   ]}
 * />
 * ```
 */
export function accuracyCurve<const TName extends string = 'accuracyCurve'>(
  options: AccuracyCurveOptions<TName> = {},
): ChartTypePlugin<TName, undefined, AccuracyCurveOptions<TName>> {
  return {
    name: options.name ?? ('accuracyCurve' as TName),
    type: 'accuracyCurve',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installAccuracyCurve(ctx, installOptions),
  };
}
