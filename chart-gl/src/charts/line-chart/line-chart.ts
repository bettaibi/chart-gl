// The line chart (FEAT-010): the first chart-type plugin. It draws every series it's assigned as a
// line, steps, a native line strip or native points through the gl-line renderer, answers hit tests
// by binary search, and lists one legend item per series. Extracted from time-chart's
// `plugins/lineChart.ts` (drawing) and `core/nearestPoint.ts` (hover).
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
} from "../../core/plugin-api.js";
import { ChartGLError } from "../../data/chart-gl-error.js";
import type { ReadonlyColumnsStore } from "../../data/columns-store.js";
import { lowerBound } from "../../data/domain-search.js";
import {
  findOrderedDataProblem,
  orderedXExtent,
} from "../../data/ordered-series.js";
import type { ColumnsPendingChanges } from "../../data/pending-changes.js";
import {
  createGlLineRenderer,
  glLineView,
  type GlLine,
} from "../../renderers/gl-line/index.js";
import {
  resolveLineChartOptions,
  sameDrawing,
  sameRestriction,
  type LineChartOptions,
  type ResolvedLineChartOptions,
  type ResolvedLineStyle,
} from "./line-chart-options.js";

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The y column a line chart draws: the first. */
const Y_COLUMN = 0;

/** What the plugin keeps per series it draws. */
interface SeriesEntry {
  readonly line: GlLine;
  /** The store last synced into the line. */
  store: ReadonlyColumnsStore | undefined;
  /** The colour string last parsed, and the colour it gave. */
  colorSource: string | undefined;
  color: Rgba;
  /** Development builds: why the series' data was rejected, or `undefined` while it's valid. */
  problem: string | undefined;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function installLineChart(
  ctx: PluginContext,
  initialOptions: LineChartOptions,
): ChartTypePluginInstance<undefined, LineChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedLineChartOptions = resolveLineChartOptions(
    initialOptions,
    subject,
  );

  const gpu = ctx.requestGpu();
  const renderer = createGlLineRenderer(gpu, {
    onError: (error) => ctx.reportError(error),
  });
  const entries = new Map<string, SeriesEntry>();

  const styleOf = (seriesId: string): ResolvedLineStyle =>
    options.perSeries.get(seriesId) ?? options.base;

  /** Whether a series has enough points to draw with its line type: native points need one. */
  const isDrawable = (
    series: SeriesState,
    store: ReadonlyColumnsStore,
  ): boolean =>
    store.length >= (styleOf(series.id).lineType === "native-point" ? 1 : 2);

  const reportInvalid = (series: SeriesState, problem: string): void => {
    ctx.reportError(
      new ChartGLError(
        "INVALID_DATA",
        `${subject}: ${describeSeries(series.id)}: ${problem}; the series isn't drawn.`,
      ),
    );
  };

  /** Development builds: checks the points about to be drawn, reporting a newly invalid series. */
  const validate = (
    series: SeriesState,
    entry: SeriesEntry,
    store: ReadonlyColumnsStore,
    changes?: ColumnsPendingChanges,
  ) => {
    if (process.env.NODE_ENV !== "production") {
      // An invalid series is checked whole again, so trimming or replacing the bad points clears it.
      const problem = findOrderedDataProblem(
        store,
        [Y_COLUMN],
        entry.problem === undefined ? changes : undefined,
      );
      if (problem !== undefined && entry.problem === undefined)
        reportInvalid(series, problem);
      entry.problem = problem;
    }
  };

  /** The colour to draw a series in, parsed only when its colour string changes. */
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
      entry.color = ctx.parseColor(palette[position % palette.length]) ?? [
        0, 0, 0, 1,
      ];
      if (process.env.NODE_ENV !== "production") {
        ctx.reportError(
          new ChartGLError(
            "INVALID_DATA",
            `${subject}: ${describeSeries(series.id)}: its colour isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
          ),
        );
      }
    }
    return entry.color;
  };

  const releaseEntry = (seriesId: string): void => {
    entries.get(seriesId)?.line.dispose();
    entries.delete(seriesId);
  };

  /** Brings every drawn series' GPU copy up to date with this frame's changes. */
  const syncSeries = (
    drawn: readonly SeriesState[],
    syncs: readonly SeriesSync[],
  ): void => {
    const syncById =
      syncs.length > 0
        ? new Map(syncs.map((sync) => [sync.series.id, sync]))
        : undefined;
    const live = new Set<string>();
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== "columns") continue;
      live.add(series.id);
      let entry = entries.get(series.id);
      if (entry === undefined) {
        entry = {
          line: renderer.createLine({
            label: describeSeries(series.id),
            yColumn: Y_COLUMN,
          }),
          store: undefined,
          colorSource: undefined,
          color: [0, 0, 0, 1],
          problem: undefined,
        };
        entries.set(series.id, entry);
      }
      const sync = syncById?.get(series.id);
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store) {
        // Unchanged since the last frame: nothing to upload.
        if (sync === undefined) continue;
        // The frame's changes describe the store it started with; any other store syncs whole.
        if (sync.store === store)
          changes = (sync as { readonly changes: ColumnsPendingChanges })
            .changes;
      }
      entry.store = store;
      validate(series, entry, store, changes);
      try {
        entry.line.sync(store, changes);
      } catch (error) {
        ctx.reportError(error);
      }
    }
    // Series no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
  };

  ctx.on("frame", (frame) => {
    const drawn = ctx.drawnSeries();
    syncSeries(drawn, frame.syncs);
    const view = glLineView(ctx);
    if (view === undefined) return;
    for (const series of drawn) {
      if (!series.visible) continue;
      const entry = entries.get(series.id);
      if (
        entry === undefined ||
        entry.problem !== undefined ||
        entry.line.failed
      )
        continue;
      entry.line.draw(view, {
        ...styleOf(series.id),
        color: colorOf(series, entry),
      });
    }
  });

  ctx.on("data", (signal) => {
    if (signal.type === "data") {
      if (signal.kind === "removed") releaseEntry(signal.seriesId);
      if (signal.kind === "added" || signal.kind === "removed")
        ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  // The x extent of an ordered series is its first and last point, so `auto` x follows trims at
  // either end, which the raw extent of the unordered store a series gets from columns doesn't
  // (FEAT-006). y keeps the raw extent.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let min = Infinity;
    let max = -Infinity;
    for (const series of ctx.drawnSeries()) {
      if (series.store.kind !== "columns") continue;
      const extent = orderedXExtent(series.store);
      if (extent === undefined) continue;
      min = Math.min(min, extent[0]);
      max = Math.max(max, extent[1]);
    }
    return min <= max ? { x: [min, max] } : undefined;
  });

  return {
    update(next) {
      const resolved = resolveLineChartOptions(next, subject);
      const previous = options;
      options = resolved;
      if (!sameRestriction(previous.series, resolved.series))
        ctx.notifyLegendItemsChanged();
      if (
        !sameDrawing(previous, resolved) ||
        !sameRestriction(previous.series, resolved.series)
      )
        ctx.requestUpdate();
    },

    dispose() {
      renderer.dispose();
      entries.clear();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const state = ctx.viewport.state;
      if (state.coordinateSystem !== "cartesian") return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = state.x.domain;
      const [bottom, top] = state.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const target = left + (pointer.x / width) * (right - left);

      const hits: HitTestResult[] = [];
      for (const series of ctx.drawnSeries()) {
        const { store } = series;
        if (
          !series.visible ||
          store.kind !== "columns" ||
          !isDrawable(series, store)
        )
          continue;
        const entry = entries.get(series.id);
        if (entry?.problem !== undefined || entry?.line.failed === true)
          continue;

        // The nearest point in x: the first at or after the pointer, or the one before it.
        const { x, length } = store;
        const after = lowerBound(x, target);
        let index = after;
        if (
          after === length ||
          (after > 0 && target - x[after - 1] <= x[after] - target)
        )
          index = after - 1;

        const y = store.y[Y_COLUMN][index];
        const position = {
          x: ((x[index] - left) / (right - left)) * width,
          y: height - ((y - bottom) / (top - bottom)) * height,
        };
        // Outside the plot area, NaN included: no hit for this series.
        if (
          !(
            position.x >= 0 &&
            position.x <= width &&
            position.y >= 0 &&
            position.y <= height
          )
        )
          continue;
        hits.push({
          seriesId: series.id,
          index,
          values: { x: x[index], y },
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
          if (current !== undefined)
            ctx.series(series.id).setStyle({ visible: !current.visible });
        },
      }));
    },
  };
}

/**
 * The line chart: a chart-type plugin that draws series of ordered x/y points as lines, steps or
 * points on the GPU, for up to millions of points with streaming (FEAT-010). Cartesian only.
 *
 * **Data.** It draws every series holding a columns store, or those listed in
 * {@link LineChartOptions.series}: the `x` column against the first `y` column. Each series' x
 * must be non-decreasing. Series given as columns or `{ x, y }` points are checked in development
 * builds, and a series whose x decreases, or whose y holds NaN or ±Infinity, isn't drawn and is
 * reported as `ChartGLError('INVALID_DATA')` naming the series, never its values. Production
 * builds skip these per-point checks: such data then draws wrongly, but nothing throws. Typed
 * arrays are adopted by reference, so don't mutate them after passing them in.
 *
 * **Drawing.** Each series is drawn in its own colour, or the theme palette's. Only the points
 * inside the visible x domain are drawn, plus one point either side, so lines reach the plot
 * edges. A series with fewer than two points draws nothing, except with line type
 * `'native-point'`, which draws a single point. Appending, prepending or trimming uploads only the
 * changed points; changing colour, visibility or a line option uploads nothing. After a lost
 * WebGL context is restored, every line is redrawn from the series' data.
 *
 * **Hover.** `hitTest` returns, for each visible series it draws, the point nearest the pointer in
 * x, found by binary search, with its index, `{ x, y }` values, position and distance in pixels,
 * unless that point lies outside the plot area. `legendItems` lists one item per series it draws,
 * whose toggle shows or hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link LineChartOptions}. Invalid options throw `ChartGLError('INVALID_DATA')`
 *   when the plugin is installed or updated: development builds rethrow it, production builds
 *   report it.
 * @returns The plugin definition, named `'lineChart'` unless {@link LineChartOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without uploading
 *   data again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[lineChart({ lineWidth: 1.5 })]}
 *   series={[{ id: 'loss', name: 'Loss', data: { x: steps, y: loss } }]}
 * />
 * ```
 */
export function lineChart<const TName extends string = "lineChart">(
  options: LineChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, LineChartOptions<TName>> {
  return {
    name: options.name ?? ("lineChart" as TName),
    type: "lineChart",
    kind: "chart-type",
    supportedCoordinates: ["cartesian"],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === "columns",
    install: (ctx, installOptions) => installLineChart(ctx, installOptions),
  };
}
