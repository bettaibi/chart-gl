// The stacked bar chart (FEAT-020): a chart-type plugin that stacks its series per category with
// the stack transform (FEAT-003) and draws each series' segments between their stacked lower and
// upper bounds through the gl-rect renderer (FEAT-019). It follows the bar chart for everything
// about categories: the `index` x scale, labels, padding, the count check and the development-only
// data checks. It follows the stacked area chart (FEAT-018) for everything about stacking: layers
// are series, the stack is rebuilt when the stacked stores change, and incremental otherwise.
// New code: time-chart has no stacked bar chart.
//
// Each drawn series is one layer, read from its first `y` column, and its name, colour and
// visibility are the layer's. Every layer shares the first layer's categories. Hiding a layer
// restacks the others, as in the stacked area chart (FEAT-018 §20, decided by the user; FEAT-020
// §20 follows it): the hidden layer is excluded from the stack, so only the derived bounds are
// recomputed and uploaded.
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
import { categoryPointIndex, findCategoryDataProblem } from '../../data/category-series.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { finiteColumnExtent, type Extent } from '../../data/column-extent.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { orderedXExtent } from '../../data/ordered-series.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlRectRenderer, glRectView, type GlRects } from '../../renderers/gl-rect/index.js';
import type { DerivedColumnsStore } from '../../transforms/derived-columns-store.js';
import { createStackTransform, type StackOffset, type StackTransform } from '../../transforms/stack-transform.js';
import {
  resolveStackedBarChartOptions,
  sameRestriction,
  type ResolvedStackedBarChartOptions,
  type StackedBarChartOptions,
} from './stacked-bar-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The y column each layer's values are read from: the series' first. */
const Y_COLUMN = 0;

/** One layer's GPU rectangles, drawn between output columns `2i` (lower) and `2i + 1` (upper). */
interface LayerRects {
  readonly rects: GlRects;
  /** Whether the rectangles hold the stack's output, so later syncs can upload only the deltas. */
  synced: boolean;
}

/** The colour string last parsed for a series, and the colour it gave. */
interface LayerColor {
  source: string;
  color: Rgba;
}

/** A series' category-count check (FEAT-019 FR 15): the store and revision it last saw. */
interface CountCheck {
  store: ReadonlyColumnsStore;
  revision: number;
  /** Why the series' value count was rejected, or `undefined` while it's accepted. */
  problem: string | undefined;
}

/** What a frame or a hit test reads once the stack is up to date and valid. */
interface StackState {
  /** The layers, bottom first: the drawn series with a columns store and an accepted count. */
  readonly layers: readonly SeriesState[];
  readonly stack: StackTransform;
  readonly output: DerivedColumnsStore;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function union(a: Extent | undefined, b: Extent | undefined): Extent | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/** The finite extent of every stacked bound of points `[start, end)`, and 0, where stacks start. */
function boundsExtent(output: ReadonlyColumnsStore, start: number, end: number): Extent | undefined {
  if (end <= start) return undefined;
  let extent: Extent | undefined = { min: 0, max: 0 };
  for (const column of output.y) extent = union(extent, finiteColumnExtent(column, start, end));
  return extent;
}

function sameStores(a: readonly ReadonlyColumnsStore[], b: readonly ReadonlyColumnsStore[]): boolean {
  return a.length === b.length && a.every((store, index) => store === b[index]);
}

/** Layers whose value count differs from the first layer's: the stack transform would reject them. */
function findLengthProblem(layers: readonly SeriesState[]): string | undefined {
  const first = layers[0];
  const { length } = first.store as ReadonlyColumnsStore;
  for (const layer of layers) {
    const layerLength = (layer.store as ReadonlyColumnsStore).length;
    if (layerLength !== length) {
      return `${describeSeries(layer.id)} has ${layerLength} values, but ${describeSeries(first.id)} has ${length}. Stacked series must share one sequence of categories: append, prepend or trim every series alike before the next frame. Nothing is drawn until they agree.`;
    }
  }
  return undefined;
}

/** The first index in `[start, end)` where `x` differs from the stack's `x`, or -1. */
function firstMisalignment(x: Float64Array, reference: Float64Array, start: number, end: number): number {
  if (x === reference) return -1;
  for (let index = start; index < end; index++) if (x[index] !== reference[index]) return index;
  return -1;
}

/**
 * Development builds: checks the points the last update added to the stack, or every point after a
 * replacement or while the stack is invalid. Every layer's x must hold whole, strictly ascending
 * category indices and its values must be finite, as in the bar chart; and every layer's x must
 * equal the first layer's.
 */
function findStackDataProblem(
  layers: readonly SeriesState[],
  output: ReadonlyColumnsStore,
  changes: ColumnsPendingChanges | undefined,
): string | undefined {
  const first = layers[0];
  const firstStore = first.store as ReadonlyColumnsStore;
  const { length } = output;
  const ranges: (readonly [number, number])[] =
    changes === undefined || changes.replaced
      ? [[0, length]]
      : [
          [0, changes.addedAtHead],
          [length - changes.addedAtTail, length],
        ];
  for (const [index, layer] of layers.entries()) {
    const store = layer.store as ReadonlyColumnsStore;
    const problem = findCategoryDataProblem(store, changes);
    if (problem !== undefined) return `${describeSeries(layer.id)}: ${problem}; the stack isn't drawn.`;
    if (index === 0) continue;
    for (const [start, end] of ranges) {
      const at = firstMisalignment(store.x, firstStore.x, start, end);
      if (at >= 0) {
        return `${describeSeries(layer.id)}: its column "x" differs from that of ${describeSeries(first.id)} at index ${at}. Stacked series must share one sequence of categories; the stack isn't drawn.`;
      }
    }
  }
  return undefined;
}

function installStackedBarChart(
  ctx: PluginContext,
  initialOptions: StackedBarChartOptions,
): ChartTypePluginInstance<undefined, StackedBarChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedStackedBarChartOptions = resolveStackedBarChartOptions(initialOptions, subject);

  // Category i occupies the band centred on integer i; its labels go to the ticks and the tooltip
  // through the viewport, as in the bar chart. Both settings are released when the plugin is
  // disposed.
  ctx.viewport.setScaleType('x', 'index');
  ctx.viewport.setIndexLabels('x', options.categories);

  const gpu = ctx.requestGpu();
  const renderer = createGlRectRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  const colors = new Map<string, LayerColor>();
  const countChecks = new Map<string, CountCheck>();
  /** Set when `categories` changes, so every series' count is checked again. */
  let recheckCounts = false;

  /** The stack over the current layers' stores, `undefined` until one can be built. */
  let stack: StackTransform | undefined;
  /** The stores the stack reads, in layer order: when they change, the stack is rebuilt. */
  let stackStores: readonly ReadonlyColumnsStore[] = [];
  /** The stack options last applied, as `offset|exclusions`, so unchanged ones aren't set again. */
  let appliedStackKey = '';
  /** The rectangles of the current stack, by layer index. */
  let segments: LayerRects[] = [];
  let segmentsStack: StackTransform | undefined;

  /** Why the layers can't be stacked: they differ in length. Checked in every build. */
  let lengthProblem: string | undefined;
  /** Development builds: why the stacked data is invalid, or `undefined` while it's valid. */
  let dataProblem: string | undefined;
  /** Whether the stack's last update threw something other than a length problem. */
  let updateFailing = false;

  /** The stacked y extent, kept up to date from the output's changes, and what it was folded from. */
  let extent: Extent | undefined;
  let extentRevision = -1;
  /** The output revision the development checks last ran on. */
  let checkedRevision = -1;

  const reportProblem = (problem: string): void => {
    ctx.reportError(new ChartGLError('INVALID_DATA', `${subject}: ${problem}`));
  };

  const releaseSegments = (): void => {
    for (const { rects } of segments) rects.dispose();
    segments = [];
    segmentsStack = undefined;
  };

  const releaseStack = (): void => {
    // Disposing the transform empties its derived store and stops observing the series' stores.
    stack?.dispose();
    stack = undefined;
    appliedStackKey = '';
    releaseSegments();
    dataProblem = undefined;
    updateFailing = false;
    extent = undefined;
    extentRevision = -1;
    checkedRevision = -1;
  };

  /**
   * Every build: with an array of categories, a series needs one value per category (FEAT-019 FR
   * 15). Checked when the series is first seen, when its data is set or replaced and when the
   * categories change, then on every call while it's rejected, so it's stacked again once the
   * counts agree. Appends and trims of an accepted series aren't checked: streamed bars can run
   * ahead of their labels. A rejected series is left out of the stack, and reported once per
   * problem.
   *
   * A replacement through the handle keeps the store and is read from its pending changes, which
   * the chart acknowledges only at the end of the frame that synced them, after this has run.
   */
  const checkCounts = (drawn: readonly SeriesState[]): void => {
    const recheck = recheckCounts;
    recheckCounts = false;
    const { categories } = options;
    const expected = typeof categories === 'function' || categories === undefined ? undefined : categories.length;
    const live = new Set<string>();
    for (const series of drawn) {
      const store = series.store as ReadonlyColumnsStore;
      live.add(series.id);
      let check = countChecks.get(series.id);
      const full =
        check === undefined ||
        check.store !== store ||
        recheck ||
        check.problem !== undefined ||
        (check.revision !== store.revision && store.pendingChanges.replaced);
      if (check === undefined) {
        check = { store, revision: store.revision, problem: undefined };
        countChecks.set(series.id, check);
      }
      check.store = store;
      check.revision = store.revision;
      if (!full) continue;
      const problem =
        expected === undefined || store.length === expected
          ? undefined
          : `it has ${store.length} values, but there are ${expected} categories`;
      if (problem !== undefined && problem !== check.problem) {
        reportProblem(`${describeSeries(series.id)}: ${problem}; the series isn't drawn.`);
      }
      check.problem = problem;
    }
    for (const seriesId of [...countChecks.keys()]) {
      if (!live.has(seriesId)) countChecks.delete(seriesId);
    }
  };

  /**
   * Folds the output's changes into the y extent. Runs after every update, before the frame
   * acknowledges the output, so the pending changes it reads cover everything since the last fold.
   * It grows with added bars and doesn't shrink on a trim; a restack (a series hidden or shown, the
   * offset changed) recomputes it.
   */
  const foldExtent = (output: DerivedColumnsStore): void => {
    if (output.revision === extentRevision) return;
    extentRevision = output.revision;
    const changes = output.pendingChanges;
    const { length } = output;
    if (changes.replaced) {
      extent = boundsExtent(output, 0, length);
      return;
    }
    if (changes.addedAtHead > 0) extent = union(extent, boundsExtent(output, 0, changes.addedAtHead));
    if (changes.addedAtTail > 0) extent = union(extent, boundsExtent(output, length - changes.addedAtTail, length));
  };

  /**
   * Brings the stack up to date with the drawn series, their visibility, their counts and the
   * options, and returns it, or `undefined` when there's nothing valid to draw. Cheap when nothing
   * changed, so the extent provider, the frame and the hit test each call it.
   */
  const refresh = (): StackState | undefined => {
    const drawn = ctx.drawnSeries().filter((series) => series.store.kind === 'columns');
    checkCounts(drawn);
    const layers = drawn.filter((series) => countChecks.get(series.id)?.problem === undefined);
    const stores = layers.map((series) => series.store as ReadonlyColumnsStore);
    if (!sameStores(stores, stackStores)) {
      // A layer was added, removed, reassigned, rejected, accepted again or given a new store:
      // stack from scratch.
      releaseStack();
      stackStores = stores;
    }
    if (layers.length === 0) {
      lengthProblem = undefined;
      return undefined;
    }

    const problem = findLengthProblem(layers);
    if (problem !== undefined) {
      if (lengthProblem === undefined) reportProblem(problem);
      lengthProblem = problem;
      return undefined;
    }
    lengthProblem = undefined;

    const offset: StackOffset = options.offset;
    const excluded: number[] = [];
    layers.forEach((series, index) => {
      if (!series.visible) excluded.push(index);
    });
    const stackKey = `${offset}|${excluded.join(',')}`;
    try {
      if (stack === undefined) {
        stack = createStackTransform(
          stores.map((store) => ({ store, column: Y_COLUMN })),
          { offset, excluded },
        );
      } else {
        // Hiding or showing a series restacks: the hidden series is excluded, and the segments
        // above it drop down. Only the derived bounds change; the series' own data is never
        // uploaded.
        if (stackKey !== appliedStackKey) stack.setOptions({ offset, excluded });
        stack.update();
      }
      appliedStackKey = stackKey;
      updateFailing = false;
    } catch (error) {
      if (!updateFailing) ctx.reportError(error);
      updateFailing = true;
      return undefined;
    }

    const { output } = stack;
    foldExtent(output);

    if (process.env.NODE_ENV !== 'production' && output.revision !== checkedRevision) {
      checkedRevision = output.revision;
      // An invalid stack is checked whole again, so trimming or replacing the bad points clears it.
      const problemNow = findStackDataProblem(layers, output, dataProblem === undefined ? output.pendingChanges : undefined);
      if (problemNow !== undefined && dataProblem === undefined) reportProblem(problemNow);
      dataProblem = problemNow;
    }
    if (dataProblem !== undefined) return undefined;
    return { layers, stack, output };
  };

  /** The colour to fill a series' segments with, parsed only when its colour string changes. */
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
        reportProblem(
          `${describeSeries(series.id)}: its colour isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
        );
      }
    }
    colors.set(series.id, { source: series.color, color });
    return color;
  };

  /** Brings every layer's GPU copy of the stacked bounds up to date, then acknowledges the output. */
  const syncSegments = (state: StackState): void => {
    const { stack: current, output } = state;
    if (segmentsStack !== current) {
      releaseSegments();
      segmentsStack = current;
      segments = state.layers.map((series, layer) => ({
        rects: renderer.createRects({ label: describeSeries(series.id), lower: 2 * layer, upper: 2 * layer + 1 }),
        synced: false,
      }));
    }
    const changes = output.pendingChanges;
    const changed =
      changes.replaced ||
      changes.addedAtHead > 0 ||
      changes.addedAtTail > 0 ||
      changes.removedFromHead > 0 ||
      changes.removedFromTail > 0;
    if (!changed && segments.every((entry) => entry.synced)) return;
    for (const entry of segments) {
      try {
        // Every layer reads the one output store, so one set of changes serves them all.
        entry.rects.sync(output, entry.synced ? changes : undefined);
      } catch (error) {
        ctx.reportError(error);
      }
      entry.synced = true;
    }
    output.acknowledgeSync();
  };

  ctx.on('frame', () => {
    const state = refresh();
    if (state === undefined) {
      // No layers left: free their textures. An invalid stack keeps its rectangles for when it's fixed.
      if (stackStores.length === 0) releaseSegments();
      return;
    }
    syncSegments(state);
    const view = glRectView(ctx);
    if (view === undefined) return;
    // One bar per category, filling its band less the padding: every segment shares its edges.
    const half = (1 - options.categoryPadding) / 2;
    state.layers.forEach((series, layer) => {
      if (!series.visible) return;
      const entry = segments[layer];
      if (entry === undefined || entry.rects.failed) return;
      entry.rects.draw(view, { color: colorOf(series), xStart: -half, xEnd: half });
    });
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data') {
      if (signal.kind === 'removed') {
        colors.delete(signal.seriesId);
        countChecks.delete(signal.seriesId);
      }
      if (signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  // x: every category band, from half a unit before the first category to half a unit after the
  // last, over the stack's first and last category and, with an array of categories, every
  // category, so labels show on a chart without series. y: every stacked bound and 0, so `auto` y
  // shows every bar whole, totals included. Contributing y replaces the raw y extent of the series
  // this plugin stacks, which would show only their own values.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    let x: Extent | undefined;
    const { categories } = options;
    if (Array.isArray(categories) && categories.length > 0) x = { min: 0, max: categories.length - 1 };
    const state = refresh();
    const xExtent = state === undefined ? undefined : orderedXExtent(state.output);
    if (xExtent !== undefined) x = union(x, { min: xExtent[0], max: xExtent[1] });
    const y = state === undefined ? undefined : extent;
    if (x === undefined && y === undefined) return undefined;
    return {
      ...(x === undefined ? {} : { x: [x.min - 0.5, x.max + 0.5] as const }),
      ...(y === undefined ? {} : { y: [y.min, y.max] as const }),
    };
  });

  return {
    update(next) {
      const resolved = resolveStackedBarChartOptions(next, subject);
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
        previous.offset !== resolved.offset
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      releaseStack();
      renderer.dispose();
      stackStores = [];
      colors.clear();
      countChecks.clear();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const viewState = ctx.viewport.state;
      if (viewState.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = viewState.x.domain;
      const [bottom, top] = viewState.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const state = refresh();
      if (state === undefined || state.output.length === 0) return [];
      const { layers, stack: current, output } = state;
      const target = left + (pointer.x / width) * (right - left);

      // Index arithmetic, as in the bar chart: the nearest category, and no hits in the padding
      // between two categories' bars.
      const category = Math.round(target);
      const half = (1 - options.categoryPadding) / 2;
      if (!(Math.abs(target - category) <= half)) return [];
      // Every layer shares the stack's categories, so one lookup serves them all.
      const index = categoryPointIndex(output.x, output.length, category);
      if (index < 0) return [];

      const toPixelX = (value: number) => ((value - left) / (right - left)) * width;
      const toPixelY = (value: number) => height - ((value - bottom) / (top - bottom)) * height;
      const barLeft = toPixelX(category - half);
      const barRight = toPixelX(category + half);
      const dx = Math.max(barLeft - pointer.x, 0, pointer.x - barRight);

      const hits: HitTestResult[] = [];
      layers.forEach((series, layer) => {
        // A hidden series is out of the stack, so it gives no hit.
        if (!series.visible || segments[layer]?.rects.failed === true) return;
        const lower = current.lower(layer)[index];
        const upper = current.upper(layer)[index];
        const value = (series.store as ReadonlyColumnsStore).y[Y_COLUMN][index];
        // A non-finite value, which only production builds let through, leaves the stack a gap.
        if (!(Number.isFinite(lower) && Number.isFinite(upper) && Number.isFinite(value))) return;

        const upperY = toPixelY(upper);
        const lowerY = toPixelY(lower);
        const segmentTop = Math.min(upperY, lowerY);
        const segmentBottom = Math.max(upperY, lowerY);
        // 0 inside the segment, otherwise the distance to its nearest edge or corner.
        const dy = Math.max(segmentTop - pointer.y, 0, pointer.y - segmentBottom);
        hits.push({
          seriesId: series.id,
          index,
          values: { x: category, y: value, lower, upper },
          // The bar's centre on the segment's upper bound, kept inside the plot when it lies past
          // its edge, since the core drops hits positioned outside the plot area.
          position: { x: (barLeft + barRight) / 2, y: Math.min(Math.max(upperY, 0), height) },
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
 * The stacked bar chart: a chart-type plugin that stacks several series per category and draws
 * each series' part of every bar on the GPU, so each bar's height shows the category's total and
 * its segments the parts (FEAT-020). Cartesian only. Everything not about stacking behaves as in
 * `barChart`: categories and their labels, padding, the visible range, streaming and context loss.
 *
 * **Categories.** The chart puts the x axis in `index` scale mode: category `i` occupies the band
 * from `i - 0.5` to `i + 0.5`. Give the category labels with
 * {@link StackedBarChartOptions.categories}; `chartTicks` shows them on the x axis, thinned so they
 * never overlap, and `chartTooltip` in its header. With an `auto` x axis, the domain spans every
 * category band, and with an array of labels it does so even with no series.
 *
 * **Series are segments.** Each series the plugin draws gives one segment of every bar: every
 * series holding a columns store, or those listed in {@link StackedBarChartOptions.series}.
 * Segments stack in the chart's series order, the first series at the bottom. A series' `x` is
 * the category index of each value, and its first `y` column the value; other `y` columns and `y0`
 * are ignored. The series' name, colour and visibility are its segments', so the legend, the
 * tooltip and `setStyle` work on them as on any series.
 *
 * **Data.** Every series must have the same categories: the same number of values, with the same
 * x in the same order. Pass one `Float64Array` as every series' `x`; it's adopted by reference, so
 * it costs no copy. The indices must be whole numbers, strictly ascending; the series may skip
 * categories, all alike. With an array of categories, a series must have exactly one value per
 * category: otherwise it isn't drawn, and `ChartGLError('INVALID_DATA')` names it, when its data is
 * set or replaced, and when the categories change; the other series are stacked without it.
 * Appends and trims through the handle aren't checked against the categories, so streamed bars
 * can run ahead of their labels. Series of different lengths aren't stacked: the chart draws
 * nothing and reports `INVALID_DATA` naming the series, until they agree again. Development builds
 * also check every value: a series whose `x` isn't whole and strictly ascending or differs from
 * the first series', or whose `y` holds NaN or ±Infinity, stops the stack from being drawn and is
 * reported as `INVALID_DATA`, naming the series and the index, never values or labels. Production
 * builds skip these per-point checks. Don't mutate arrays after passing them in.
 *
 * **Stacking.** The stacked bounds are derived from the series by the stack transform, with the
 * {@link StackedBarChartOptions.offset} chosen, `'diverging'` unless set. Hiding a series, from the
 * legend or with `visible: false`, restacks the bars: the segments above it drop down to close the
 * gap, and the y axis, when `auto`, fits the new totals. That recomputes and uploads the stacked
 * bounds only, never the series' data.
 *
 * **Streaming.** Append, prepend or trim every series alike, in the same task, before the next
 * frame: the stack then updates only the new categories and uploads only their segments.
 * Changing a series' colour or name, or the padding, uploads nothing.
 *
 * **Drawing.** Each category has one bar, which fills its band less
 * {@link StackedBarChartOptions.categoryPadding}. Each segment is drawn between its lower and upper
 * stacked bounds in its series' colour, or the theme palette's. Only the bars of categories in the
 * visible x range are drawn, with one instanced draw call per series and texture segment. Bars are
 * at least one device pixel wide. After a lost WebGL context is restored, every bar is redrawn from
 * the stacked bounds. With an `auto` y axis, the y domain covers every stacked bound and 0. When
 * the plugin is disposed, its textures and the stacked bounds are released.
 *
 * **Hover.** `hitTest` maps the pointer to the nearest category by index arithmetic, O(1) when the
 * series have one value per category. It returns nothing when the pointer is in the padding
 * between two bars. Otherwise it returns, for each visible series in stacking order, its segment
 * at that category: the value's index, `{ x, y, lower, upper }` values where `x` is the category
 * index, `y` the series' own value, and `lower` and `upper` its stacked bounds, so `upper` is the
 * running total up to and including this series (the same keys as `stackedAreaChart`). Its
 * position is at the centre of the bar on the segment's upper bound, and its distance is 0 when
 * the pointer is inside the segment, otherwise the distance in pixels to it. A hidden series
 * gives no hit. The category's label is `handle.viewport.indexLabel('x', hit.values.x)`.
 * `legendItems` lists one item per series it draws, whose toggle shows or hides the series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link StackedBarChartOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'stackedBarChart'` unless
 *   {@link StackedBarChartOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without uploading series data again.
 *
 * @example
 * ```tsx
 * const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];
 * // One x array, shared by every series.
 * const x = Float64Array.from(quarters, (_, index) => index);
 *
 * <ChartGL
 *   plugins={[stackedBarChart({ categories: quarters }), chartTicks(), chartTooltip(), chartLegend()]}
 *   series={[
 *     { id: 'hardware', name: 'Hardware', data: { x, y: [12, 15, 9, 18] } },
 *     { id: 'software', name: 'Software', data: { x, y: [8, 9, 11, 10] } },
 *     { id: 'services', name: 'Services', data: { x, y: [5, 6, 6, 7] } },
 *   ]}
 * />
 * ```
 */
export function stackedBarChart<const TName extends string = 'stackedBarChart'>(
  options: StackedBarChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, StackedBarChartOptions<TName>> {
  return {
    name: options.name ?? ('stackedBarChart' as TName),
    type: 'stackedBarChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installStackedBarChart(ctx, installOptions),
  };
}
