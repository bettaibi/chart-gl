// The bar chart (FEAT-019): a chart-type plugin that draws one bar per category for each series,
// on the x axis in `index` scale mode, through the gl-rect renderer. Several visible series are
// grouped side by side within each category's band. It follows the area chart (FEAT-017) for
// incremental sync, legend items and the development-only data checks, and finds hits by index
// arithmetic. New code: time-chart has no bar chart.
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
import { categoryPointIndex, findCategoryDataProblem } from '../../data/category-series.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { orderedXExtent } from '../../data/ordered-series.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlRectRenderer, glRectView, type GlRects } from '../../renderers/gl-rect/index.js';
import { groupLayout } from './bar-chart-layout.js';
import {
  resolveBarChartOptions,
  sameRestriction,
  type BarChartOptions,
  type ResolvedBarChartOptions,
} from './bar-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The y column a bar's value is read from: the first. */
const Y_COLUMN = 0;

/** What the plugin keeps per series it draws. */
interface SeriesEntry {
  readonly rects: GlRects;
  /** The store last synced into the rectangles. */
  store: ReadonlyColumnsStore | undefined;
  /** The colour string last parsed, and the colour it gave. */
  colorSource: string | undefined;
  color: Rgba;
  /** Development builds: why the series' points were rejected, or `undefined` while they're valid. */
  problem: string | undefined;
  /** Why the series' value count was rejected (FR 15), in every build, or `undefined`. */
  countProblem: string | undefined;
}

/** The y extent of one series' bars: its values and 0. */
interface TrackedExtent {
  readonly store: ReadonlyColumnsStore;
  revision: number;
  y: Extent | undefined;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function union(a: Extent | undefined, b: Extent | undefined): Extent | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/** The finite y extent of bars `[start, end)`: their values and the 0 they start from. */
function barExtent(store: ReadonlyColumnsStore, start: number, end: number): Extent | undefined {
  if (end <= start) return undefined;
  const y = store.y[Y_COLUMN];
  const values = y === undefined ? undefined : finiteColumnExtent(y, start, end);
  return union(values, { min: 0, max: 0 });
}

function installBarChart(
  ctx: PluginContext,
  initialOptions: BarChartOptions,
): ChartTypePluginInstance<undefined, BarChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedBarChartOptions = resolveBarChartOptions(initialOptions, subject);

  // Category i occupies the band centred on integer i (FR 1); its labels go to the ticks and the
  // tooltip through the viewport (FR 6). Both settings are released when the plugin is disposed.
  ctx.viewport.setScaleType('x', 'index');
  ctx.viewport.setIndexLabels('x', options.categories);

  const gpu = ctx.requestGpu();
  const renderer = createGlRectRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  const entries = new Map<string, SeriesEntry>();
  const extents = new Map<string, TrackedExtent>();
  /** Set when `categories` changes, so every series' count is checked again on the next frame. */
  let recheckCounts = false;

  const report = (series: SeriesState, problem: string): void => {
    ctx.reportError(
      new ChartGLError('INVALID_DATA', `${subject}: ${describeSeries(series.id)}: ${problem}; the series isn't drawn.`),
    );
  };

  /** Development builds: checks the points about to be drawn, reporting a newly invalid series. */
  const validatePoints = (
    series: SeriesState,
    entry: SeriesEntry,
    store: ReadonlyColumnsStore,
    changes?: ColumnsPendingChanges,
  ): void => {
    if (process.env.NODE_ENV !== 'production') {
      // An invalid series is checked whole again, so trimming or replacing the bad points clears it.
      const problem = findCategoryDataProblem(store, entry.problem === undefined ? changes : undefined);
      if (problem !== undefined && entry.problem === undefined) report(series, problem);
      entry.problem = problem;
    }
  };

  /**
   * Every build: with an array of categories, a series needs one value per category (FR 15).
   * Checked when its data is set or replaced and when the categories change, then on every sync
   * while it's rejected, so the series is drawn again once the counts agree. Appends and trims of a
   * valid series aren't checked: streamed bars can run ahead of their labels.
   */
  const validateCount = (series: SeriesState, entry: SeriesEntry, store: ReadonlyColumnsStore, full: boolean): void => {
    if (!full && entry.countProblem === undefined) return;
    const { categories } = options;
    const expected = typeof categories === 'function' || categories === undefined ? undefined : categories.length;
    const problem =
      expected === undefined || store.length === expected
        ? undefined
        : `it has ${store.length} values, but there are ${expected} categories`;
    if (problem !== undefined && problem !== entry.countProblem) report(series, problem);
    entry.countProblem = problem;
  };

  /** The colour to fill a series' bars with, parsed only when its colour string changes. */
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
    entries.get(seriesId)?.rects.dispose();
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState): SeriesEntry => {
    const entry: SeriesEntry = {
      // Upper edge: the value. Lower edge: 0. Width: 1 category, scaled by the layout's offsets.
      rects: renderer.createRects({ label: describeSeries(series.id), upper: Y_COLUMN }),
      store: undefined,
      colorSource: undefined,
      color: [0, 0, 0, 1],
      problem: undefined,
      countProblem: undefined,
    };
    entries.set(series.id, entry);
    return entry;
  };

  /** Brings every drawn series' GPU copy up to date with this frame's changes. */
  const syncSeries = (drawn: readonly SeriesState[], syncs: readonly SeriesSync[]): void => {
    const syncById = syncs.length > 0 ? new Map(syncs.map((sync) => [sync.series.id, sync])) : undefined;
    const recheck = recheckCounts;
    recheckCounts = false;
    const live = new Set<string>();
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const entry = entries.get(series.id) ?? createEntry(series);
      const sync = syncById?.get(series.id);
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store) {
        // Unchanged since the last frame: nothing to upload, but the categories may have changed.
        if (sync === undefined) {
          if (recheck) validateCount(series, entry, store, true);
          continue;
        }
        // The frame's changes describe the store it started with; any other store syncs whole.
        if (sync.store === store) changes = (sync as { readonly changes: ColumnsPendingChanges }).changes;
      }
      entry.store = store;
      validateCount(series, entry, store, recheck || changes === undefined || changes.replaced);
      validatePoints(series, entry, store, changes);
      try {
        entry.rects.sync(store, changes);
      } catch (error) {
        ctx.reportError(error);
      }
    }
    // Series no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) releaseEntry(seriesId);
    }
  };

  /**
   * The series that take a slot in each category's group, in series order: the visible ones. Hiding
   * a series regroups the rest (FR 9). A rejected series keeps its slot, empty, so the layout
   * doesn't jump while its data is being fixed.
   */
  const slottedSeries = (): SeriesState[] =>
    ctx.drawnSeries().filter((series) => series.visible && series.store.kind === 'columns');

  const drawable = (entry: SeriesEntry | undefined): entry is SeriesEntry =>
    entry !== undefined && entry.problem === undefined && entry.countProblem === undefined && !entry.rects.failed;

  ctx.on('frame', (frame) => {
    syncSeries(ctx.drawnSeries(), frame.syncs);
    const view = glRectView(ctx);
    if (view === undefined) return;
    const slotted = slottedSeries();
    const layout = groupLayout(options.categoryPadding, options.barPadding, slotted.length);
    slotted.forEach((series, slot) => {
      const entry = entries.get(series.id);
      if (!drawable(entry)) return;
      entry.rects.draw(view, { color: colorOf(series, entry), xStart: layout.start(slot), xEnd: layout.end(slot) });
    });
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
   * §20 Q2). Re-applying changes already seen is harmless: a union is idempotent.
   */
  const yExtentOf = (series: SeriesState, store: ReadonlyColumnsStore): Extent | undefined => {
    const tracked = extents.get(series.id);
    if (tracked === undefined || tracked.store !== store) {
      const fresh: TrackedExtent = { store, revision: store.revision, y: barExtent(store, 0, store.length) };
      extents.set(series.id, fresh);
      return fresh.y;
    }
    if (tracked.revision !== store.revision) {
      const changes = store.pendingChanges;
      tracked.revision = store.revision;
      if (changes.replaced) {
        tracked.y = barExtent(store, 0, store.length);
      } else {
        const { length } = store;
        if (changes.addedAtHead > 0) tracked.y = union(tracked.y, barExtent(store, 0, changes.addedAtHead));
        if (changes.addedAtTail > 0) tracked.y = union(tracked.y, barExtent(store, length - changes.addedAtTail, length));
      }
    }
    return tracked.y;
  };

  // x: every category band, from half a unit before the first category to half a unit after the
  // last, over the series' first and last points and, with an array of categories, every category,
  // so labels show on a chart without series. y: the values and 0, so `auto` y shows every bar
  // whole. Contributing y replaces the raw y extent for the series this plugin draws. Hidden series
  // count, as they do in the raw extent and in the area chart.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let x: Extent | undefined;
    let y: Extent | undefined;
    const { categories } = options;
    if (Array.isArray(categories) && categories.length > 0) x = { min: 0, max: categories.length - 1 };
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
      ...(x === undefined ? {} : { x: [x.min - 0.5, x.max + 0.5] as const }),
      ...(y === undefined ? {} : { y: [y.min, y.max] as const }),
    };
  });

  return {
    update(next) {
      const resolved = resolveBarChartOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      if (!sameSeries) ctx.notifyLegendItemsChanged();
      if (previous.categories !== resolved.categories) {
        ctx.viewport.setIndexLabels('x', resolved.categories);
        recheckCounts = true;
      }
      if (
        !sameSeries ||
        recheckCounts ||
        previous.categoryPadding !== resolved.categoryPadding ||
        previous.barPadding !== resolved.barPadding
      ) {
        ctx.requestUpdate();
      }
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

      // Index arithmetic (FR 11): the nearest category, and no hits in the padding between groups.
      const category = Math.round(target);
      const slotted = slottedSeries();
      const layout = groupLayout(options.categoryPadding, options.barPadding, slotted.length);
      if (!(Math.abs(target - category) <= layout.halfGroup)) return [];

      const toPixelX = (value: number) => ((value - left) / (right - left)) * width;
      const toPixelY = (value: number) => height - ((value - bottom) / (top - bottom)) * height;
      const zeroY = toPixelY(0);
      const hits: HitTestResult[] = [];
      slotted.forEach((series, slot) => {
        const { store } = series;
        if (store.kind !== 'columns' || !drawable(entries.get(series.id))) return;
        const index = categoryPointIndex(store.x, store.length, category);
        if (index < 0) return;
        const value = store.y[Y_COLUMN][index];
        if (!Number.isFinite(value)) return;

        const barLeft = toPixelX(category + layout.start(slot));
        const barRight = toPixelX(category + layout.end(slot));
        const valueY = toPixelY(value);
        const barTop = Math.min(valueY, zeroY);
        const barBottom = Math.max(valueY, zeroY);
        // 0 inside the bar, otherwise the distance to its nearest edge or corner.
        const dx = Math.max(barLeft - pointer.x, 0, pointer.x - barRight);
        const dy = Math.max(barTop - pointer.y, 0, pointer.y - barBottom);
        hits.push({
          seriesId: series.id,
          index,
          values: { x: category, y: value },
          // The bar's centre on its value end, kept inside the plot when the bar runs past its edge,
          // since the core drops hits positioned outside the plot area.
          position: { x: (barLeft + barRight) / 2, y: Math.min(Math.max(valueY, 0), height) },
          distance: Math.hypot(dx, dy),
        });
      });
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
 * The bar chart: a chart-type plugin that draws one bar per category for each series on the GPU,
 * for up to a million bars with pan, zoom and streaming (FEAT-019). Several series are grouped side
 * by side within each category. Cartesian only.
 *
 * **Categories.** The chart puts the x axis in `index` scale mode: category `i` occupies the band
 * from `i - 0.5` to `i + 0.5`. Give the category labels with {@link BarChartOptions.categories};
 * `chartTicks` shows them on the x axis, thinned so they never overlap, and `chartTooltip` in its
 * header. With an `auto` x axis, the domain spans every category band, and with an array of labels
 * it does so even with no series.
 *
 * **Data.** It draws every series holding a columns store, or those listed in
 * {@link BarChartOptions.series}. A series' `x` is the category index of each value, and its first
 * `y` column the value: `{ x: [0, 1, 2], y: [5, -2, 7] }` gives categories 0, 1 and 2 one bar each.
 * The indices must be whole numbers, strictly ascending; a series may skip categories. Each bar
 * runs from 0 to its value, so negative values extend below zero.
 *
 * With an array of categories, a series must have exactly as many values as there are categories:
 * otherwise it isn't drawn, and `ChartGLError('INVALID_DATA')` names it, when its data is set or
 * replaced, and when the categories change. Appends and trims through the handle aren't checked,
 * so streamed bars can run ahead of their labels; ticks show the index of a category without one.
 * Development builds also check every point, and a series whose `x` isn't whole and strictly
 * ascending, or whose `y` holds NaN or ±Infinity, isn't drawn and is reported as `INVALID_DATA`,
 * naming the series and the index, never values or labels. Production builds skip these per-point
 * checks. Typed arrays are adopted by reference, so don't mutate them after passing them in.
 *
 * **Drawing.** Each category's bars are grouped side by side, one slot per visible series in series
 * order, within the band less {@link BarChartOptions.categoryPadding}, with
 * {@link BarChartOptions.barPadding} between them. Hiding a series regroups the others to fill the
 * band. Bars take their series' colour, or the theme palette's. Only the bars of categories in the
 * visible x range are drawn, with one instanced draw call per series and texture segment. Bars are
 * at least one device pixel wide, so they don't vanish when many are in view. Appending,
 * prepending or trimming uploads only the changed bars; changing colour, name, visibility or the
 * padding uploads nothing. After a lost WebGL context is restored, every bar is redrawn from the
 * series' data. With an `auto` y axis, the y domain includes 0 as well as every value.
 *
 * **Combining.** Other Cartesian chart types can share the chart: they draw on the same `index`
 * x axis, where category `i` is at `x = i`, so a `lineChart` over `x = [0, 1, 2, …]` runs through
 * the bars' centres. Restrict each chart type to its series with the `series` option.
 *
 * **Hover.** `hitTest` maps the pointer to the nearest category by index arithmetic, O(1) per series
 * when each series has one value per category. It returns nothing when the pointer is in the
 * padding between two categories' bars. Otherwise it returns, for each visible series with a value
 * at that category, its bar: the point's index, `{ x, y }` values where `x` is the category index
 * and `y` the value, the position at the centre of the bar's value end, and the distance in pixels
 * from the pointer to the bar, 0 when the pointer is inside it. The category's label is
 * `handle.viewport.indexLabel('x', hit.values.x)`. `legendItems` lists one item per series it
 * draws, whose toggle shows or hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link BarChartOptions}. Invalid options throw `ChartGLError('INVALID_DATA')`
 *   when the plugin is installed or updated: development builds rethrow it, production builds
 *   report it.
 * @returns The plugin definition, named `'barChart'` unless {@link BarChartOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without uploading
 *   data again.
 *
 * @example
 * ```tsx
 * const months = ['Jan', 'Feb', 'Mar', 'Apr'];
 * const x = Float64Array.from(months, (_, index) => index);
 *
 * <ChartGL
 *   plugins={[barChart({ categories: months }), chartTicks(), chartTooltip(), chartLegend()]}
 *   series={[
 *     { id: 'revenue', name: 'Revenue', data: { x, y: [12, 15, 9, 18] } },
 *     { id: 'costs', name: 'Costs', data: { x, y: [8, 9, 11, 10] } },
 *   ]}
 * />
 * ```
 */
export function barChart<const TName extends string = 'barChart'>(
  options: BarChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, BarChartOptions<TName>> {
  return {
    name: options.name ?? ('barChart' as TName),
    type: 'barChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installBarChart(ctx, installOptions),
  };
}
