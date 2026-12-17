// The stacked area chart (FEAT-018): a chart-type plugin that stacks its series, one layer each,
// with the stack transform (FEAT-003) and fills each layer between its stacked lower and upper
// bounds through the gl-area renderer (FEAT-017). It follows the area chart for everything but the
// stacking: colours, fill opacity, hit tests by binary search, legend items and the GPU lifecycle.
// New code: time-chart has no stacked area chart.
//
// Layers are series: each drawn series is one layer, read from its first `y` column, and the
// series' name, colour and visibility are the layer's. Every layer shares the first layer's `x`.
// Hiding a layer restacks the others (FEAT-018 §20, decided by the user): the hidden layer is
// excluded from the stack, so only the derived bounds are recomputed and uploaded.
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
import { finiteColumnExtent, type Extent } from '../../data/column-extent.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { lowerBound } from '../../data/domain-search.js';
import { findOrderedDataProblem, orderedXExtent } from '../../data/ordered-series.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createGlAreaRenderer, glAreaView, type GlArea } from '../../renderers/gl-area/index.js';
import type { DerivedColumnsStore } from '../../transforms/derived-columns-store.js';
import { createStackTransform, type StackOffset, type StackTransform } from '../../transforms/stack-transform.js';
import {
  resolveStackedAreaChartOptions,
  sameRestriction,
  type ResolvedStackedAreaChartOptions,
  type StackedAreaChartOptions,
} from './stacked-area-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The y column each layer's values are read from: the series' first. */
const Y_COLUMN = 0;

/** One layer's GPU area, which fills between output columns `2i` (lower) and `2i + 1` (upper). */
interface LayerArea {
  readonly area: GlArea;
  /** Whether the area holds the stack's output, so later syncs can upload only the deltas. */
  synced: boolean;
}

/** The colour string last parsed for a series, and the colour it gave. */
interface LayerColor {
  source: string;
  color: Rgba;
}

/** What a frame or a hit test reads once the stack is up to date and valid. */
interface StackState {
  /** The layers, bottom first: the drawn series with a columns store, in series order. */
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

/** Layers whose point count differs from the first layer's: the stack transform would reject them. */
function findLengthProblem(layers: readonly SeriesState[]): string | undefined {
  const first = layers[0];
  const { length } = first.store as ReadonlyColumnsStore;
  for (const layer of layers) {
    const layerLength = (layer.store as ReadonlyColumnsStore).length;
    if (layerLength !== length) {
      return `${describeSeries(layer.id)} has ${layerLength} points, but ${describeSeries(first.id)} has ${length}. Stacked series must share one x sequence: append, prepend or trim every layer alike before the next frame. Nothing is drawn until they agree.`;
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
 * replacement or while the stack is invalid. The first layer's x must be non-decreasing, and every
 * other layer's x must equal it. Values may be non-finite: the stack leaves a gap (FEAT-003).
 */
function findStackDataProblem(
  layers: readonly SeriesState[],
  output: ReadonlyColumnsStore,
  changes: ColumnsPendingChanges | undefined,
): string | undefined {
  const first = layers[0];
  const firstStore = first.store as ReadonlyColumnsStore;
  const ordering = findOrderedDataProblem(firstStore, [], changes);
  if (ordering !== undefined) return `${describeSeries(first.id)}: ${ordering}; the stack isn't drawn.`;

  const { length } = output;
  const ranges: (readonly [number, number])[] =
    changes === undefined || changes.replaced
      ? [[0, length]]
      : [
          [0, changes.addedAtHead],
          [length - changes.addedAtTail, length],
        ];
  for (let layer = 1; layer < layers.length; layer++) {
    const { x } = layers[layer].store as ReadonlyColumnsStore;
    for (const [start, end] of ranges) {
      const index = firstMisalignment(x, firstStore.x, start, end);
      if (index >= 0) {
        return `${describeSeries(layers[layer].id)}: its column "x" differs from that of ${describeSeries(first.id)} at index ${index}. Stacked series must share one x sequence; the stack isn't drawn.`;
      }
    }
  }
  return undefined;
}

function installStackedAreaChart(
  ctx: PluginContext,
  initialOptions: StackedAreaChartOptions,
): ChartTypePluginInstance<undefined, StackedAreaChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedStackedAreaChartOptions = resolveStackedAreaChartOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const renderer = createGlAreaRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  const colors = new Map<string, LayerColor>();

  /** The stack over the current layers' stores, `undefined` until one can be built. */
  let stack: StackTransform | undefined;
  /** The stores the stack reads, in layer order: when they change, the stack is rebuilt. */
  let stackStores: readonly ReadonlyColumnsStore[] = [];
  /** The stack options last applied, as `offset|exclusions`, so unchanged ones aren't set again. */
  let appliedStackKey = '';
  /** The areas of the current stack, by layer index. */
  let areas: LayerArea[] = [];
  let areasStack: StackTransform | undefined;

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

  const releaseAreas = (): void => {
    for (const { area } of areas) area.dispose();
    areas = [];
    areasStack = undefined;
  };

  const releaseStack = (): void => {
    stack?.dispose();
    stack = undefined;
    appliedStackKey = '';
    releaseAreas();
    dataProblem = undefined;
    updateFailing = false;
    extent = undefined;
    extentRevision = -1;
    checkedRevision = -1;
  };

  /**
   * Folds the output's changes into the y extent. Runs after every update, before the frame
   * acknowledges the output, so the pending changes it reads cover everything since the last fold.
   * Like the area chart's extent, it grows with added points and doesn't shrink on a trim; a
   * restack (a layer hidden or shown, the offset changed) recomputes it.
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
   * Brings the stack up to date with the drawn series, their visibility and the options, and
   * returns it, or `undefined` when there's nothing valid to draw. Cheap when nothing changed, so
   * the extent provider, the frame and the hit test each call it.
   */
  const refresh = (): StackState | undefined => {
    const layers = ctx.drawnSeries().filter((series) => series.store.kind === 'columns');
    const stores = layers.map((series) => series.store as ReadonlyColumnsStore);
    if (!sameStores(stores, stackStores)) {
      // A layer was added, removed, reassigned or given a new store: stack from scratch.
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
        // Hiding or showing a layer restacks: the hidden layer is excluded, and the layers above
        // it drop down. Only the derived bounds change; the series' own data is never uploaded.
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

  /** The colour to fill a layer with, parsed only when its series' colour string changes. */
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
  const syncAreas = (state: StackState): void => {
    const { stack: current, output } = state;
    if (areasStack !== current) {
      releaseAreas();
      areasStack = current;
      areas = state.layers.map((series, layer) => ({
        area: renderer.createArea({ label: describeSeries(series.id), lower: 2 * layer, upper: 2 * layer + 1 }),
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
    if (!changed && areas.every((entry) => entry.synced)) return;
    for (const entry of areas) {
      try {
        // Every layer reads the one output store, so one set of changes serves them all.
        entry.area.sync(output, entry.synced ? changes : undefined);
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
      // No layers left: free their textures. An invalid stack keeps its areas for when it's fixed.
      if (stackStores.length === 0) releaseAreas();
      return;
    }
    syncAreas(state);
    const view = glAreaView(ctx);
    if (view === undefined) return;
    const opacity = options.fillOpacity ?? ctx.theme.fillOpacity;
    state.layers.forEach((series, layer) => {
      if (!series.visible) return;
      const entry = areas[layer];
      if (entry === undefined || entry.area.failed) return;
      entry.area.draw(view, { color: colorOf(series), opacity });
    });
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data') {
      if (signal.kind === 'removed') colors.delete(signal.seriesId);
      if (signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
    } else {
      ctx.notifyLegendItemsChanged();
    }
  });

  // x: the stack's first and last point, so `auto` x follows trims at either end. y: every
  // stacked bound and 0, so `auto` y shows the whole stack, totals included. Contributing y
  // replaces the raw y extent of the series this plugin stacks, which would show only the layers'
  // own values.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    const state = refresh();
    if (state === undefined) return undefined;
    const xExtent = orderedXExtent(state.output);
    if (xExtent === undefined && extent === undefined) return undefined;
    return {
      ...(xExtent === undefined ? {} : { x: xExtent }),
      ...(extent === undefined ? {} : { y: [extent.min, extent.max] as const }),
    };
  });

  return {
    update(next) {
      const resolved = resolveStackedAreaChartOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      if (!sameSeries) ctx.notifyLegendItemsChanged();
      if (!sameSeries || previous.fillOpacity !== resolved.fillOpacity || previous.offset !== resolved.offset) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      releaseStack();
      renderer.dispose();
      stackStores = [];
      colors.clear();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const viewState = ctx.viewport.state;
      if (viewState.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = viewState.x.domain;
      const [bottom, top] = viewState.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const state = refresh();
      // Below two points nothing is drawn, so nothing is hit.
      if (state === undefined || state.output.length < 2) return [];
      const { layers, stack: current, output } = state;
      const target = left + (pointer.x / width) * (right - left);

      // The nearest point in x, shared by every layer: the first at or after the pointer, or the
      // one before it.
      const { x, length } = output;
      const after = lowerBound(x, target);
      let index = after;
      if (after === length || (after > 0 && target - x[after - 1] <= x[after] - target)) index = after - 1;
      const positionX = ((x[index] - left) / (right - left)) * width;

      const hits: HitTestResult[] = [];
      layers.forEach((series, layer) => {
        if (!series.visible || areas[layer]?.area.failed === true) return;
        const lower = current.lower(layer)[index];
        const upper = current.upper(layer)[index];
        const position = { x: positionX, y: height - ((upper - bottom) / (top - bottom)) * height };
        // Outside the plot area, or a gap left by a non-finite value: no hit for this layer.
        if (!(position.x >= 0 && position.x <= width && position.y >= 0 && position.y <= height)) return;
        hits.push({
          seriesId: series.id,
          index,
          values: { x: x[index], y: (series.store as ReadonlyColumnsStore).y[Y_COLUMN][index], lower, upper },
          position,
          distance: Math.hypot(position.x - pointer.x, position.y - pointer.y),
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
 * The stacked area chart: a chart-type plugin that stacks several series sharing one x sequence
 * and fills each layer on the GPU, so the bands show each part and the top of the stack shows the
 * total (FEAT-018). Cartesian only. Everything not about stacking behaves as in `areaChart`.
 *
 * **Layers are series.** Each series the plugin draws is one layer: every series holding a columns
 * store, or those listed in {@link StackedAreaChartOptions.series}. Layers stack in the chart's
 * series order, the first series at the bottom. A layer's values are its series' first `y`
 * column; other `y` columns and `y0` are ignored. The series' name, colour and visibility are the
 * layer's, so the legend, the tooltip and `setStyle` work on layers as on any series.
 *
 * **Data.** Every layer must have the same points: the same number, with the same x values in
 * the same order. Pass one `Float64Array` as every series' `x`; it's adopted by reference, so it
 * costs no copy. The x must be non-decreasing. Layers of different lengths aren't stacked: the
 * chart draws nothing and reports `ChartGLError('INVALID_DATA')` naming the series, until they
 * agree again. Development builds also check that x is non-decreasing and that every layer's x
 * equals the first's, and report `INVALID_DATA` naming the series, never its values. A `NaN` or
 * ±Infinity value leaves a gap in its layer, and the layers above it stack as if it were 0.
 *
 * **Stacking.** The stacked bounds are derived from the series by the stack transform, with the
 * {@link StackedAreaChartOptions.offset} chosen, `'diverging'` unless set. Hiding a layer, from
 * the legend or with `visible: false`, restacks the layers: those above it drop down to close the
 * gap, and the y axis, when `auto`, fits the new total. That recomputes and uploads the stacked
 * bounds only, never the series' data.
 *
 * **Streaming.** Append, prepend or trim every layer alike, in the same task, before the next
 * frame: the stack then updates only the new points and uploads only them. Changing a layer's
 * colour or name, or the fill opacity, uploads nothing.
 *
 * **Drawing.** Each layer is filled between its lower and upper stacked bounds in its series'
 * colour, or the theme palette's, at {@link StackedAreaChartOptions.fillOpacity} or the theme's
 * `--chartgl-fill-opacity`. Only the points inside the visible x domain are drawn, plus one either
 * side. Fewer than two points draw nothing. After a lost WebGL context is restored, every layer is
 * redrawn from the stacked bounds. With an `auto` y axis, the y domain covers every stacked bound
 * and 0.
 *
 * **Hover.** `hitTest` returns, for each visible layer, the point nearest the pointer in x, found
 * by binary search, with its index and `{ x, y, lower, upper }` values: `y` is the layer's own
 * value, and `lower` and `upper` are its stacked bounds, so `upper` is the running total up to
 * and including this layer. Its position is on the layer's upper bound. A layer whose point lies
 * outside the plot area, or in a gap, gives no hit. `legendItems` lists one item per layer, whose
 * toggle shows or hides that layer's series.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. It does nothing until a chart installs it.
 *
 * @param options - See {@link StackedAreaChartOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'stackedAreaChart'` unless
 *   {@link StackedAreaChartOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without uploading series data again.
 *
 * @example
 * ```tsx
 * // One x array, shared by every layer.
 * <ChartGL
 *   plugins={[stackedAreaChart(), chartTooltip(), chartLegend()]}
 *   series={[
 *     { id: 'web', name: 'Web', data: { x: time, y: web } },
 *     { id: 'mobile', name: 'Mobile', data: { x: time, y: mobile } },
 *     { id: 'api', name: 'API', data: { x: time, y: api } },
 *   ]}
 * />
 *
 * // Streaming: every layer gets the same x, before the next frame.
 * handle.series('web').append({ x: newTime, y: newWeb });
 * handle.series('mobile').append({ x: newTime, y: newMobile });
 * handle.series('api').append({ x: newTime, y: newApi });
 * ```
 */
export function stackedAreaChart<const TName extends string = 'stackedAreaChart'>(
  options: StackedAreaChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, StackedAreaChartOptions<TName>> {
  return {
    name: options.name ?? ('stackedAreaChart' as TName),
    type: 'stackedAreaChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installStackedAreaChart(ctx, installOptions),
  };
}
