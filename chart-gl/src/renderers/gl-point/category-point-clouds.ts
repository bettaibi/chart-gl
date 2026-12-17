// Category-coloured point clouds (FEAT-023, extracted for FEAT-026): the plugin glue shared by the
// point chart types that draw columns stores as discs coloured by category or by series colour,
// with hover, region queries, selection highlight and a per-category legend. `tsnePlot` and
// `pcaVisualization` both build on it; each keeps its own options, name and whatever it draws
// besides the points. Each series is a point cloud, a columns store with `x`, `y` and an optional
// `category` column, in any order, drawn as one disc per point through gl-point with the theme
// palette's colour per category. A category mask shared by every series hides categories from the
// legend without uploading data; a spatial grid per series (data/columns-point-index) answers hover
// and region queries, and a per-point selection mask in gl-point dims what a selection leaves out
// (FEAT-024). Internal: exported to chart types through renderers/gl-point, not from the package.
import type {
  HitTestResult,
  LegendItem,
  PlotPoint,
  PluginContext,
  PointSelection,
  Rgba,
  SelectionRegion,
  SelectionStyle,
  SeriesState,
  SeriesSync,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { extendColumnSummary, type ColumnSummary } from '../../data/column-extent.js';
import { ColumnsPointIndex, type RegionFilter } from '../../data/columns-point-index.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { ALL_GROUPS, hiddenCategoryTable, prepareRegion, visibleGroupMask } from '../../data/selection-region.js';
import { createGlPointRenderer, glPointView, type GlPoints } from './gl-point.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The default {@link CategoryPointCloudOptions.pointSize}, in CSS pixels. */
export const DEFAULT_POINT_SIZE = 3;
/** The smallest default {@link CategoryPointCloudOptions.hitRadius}, in CSS pixels. */
export const MIN_DEFAULT_HIT_RADIUS = 6;
/** Without labels, the legend lists categories 0 to the highest in the data, at most this many. */
const MAX_UNLABELED_CATEGORIES = 256;
/** A series with no selected point, shared so passing it again uploads nothing. */
const NONE_SELECTED = new Uint32Array(0);

/** The point options a chart type takes from its caller, before validation. */
export interface CategoryPointCloudInput {
  readonly categories?: readonly string[];
  readonly pointSize?: number;
  readonly hitRadius?: number;
}

/**
 * The point options in use: validated, with defaults applied. See the chart types' options for
 * what each one means.
 */
export interface CategoryPointCloudOptions {
  /** The category labels, in category order, or `undefined` to label categories by index. */
  readonly categories: readonly string[] | undefined;
  /** Every point's diameter in CSS pixels. */
  readonly pointSize: number;
  /** How far from a point, in CSS pixels, the pointer still hovers it. */
  readonly hitRadius: number;
}

/** The point clouds of one chart-type plugin: what its instance forwards to. */
export interface CategoryPointClouds {
  /** Applies new options: no data is uploaded. */
  setOptions(next: CategoryPointCloudOptions): void;
  /** The single nearest visible point within the hit radius, across every cloud. */
  hitTest(pointer: PlotPoint): readonly HitTestResult[];
  /** Per drawn series, the ascending indices of its visible points inside `region`. */
  hitTestRegion(region: SelectionRegion): PointSelection;
  /** Dims every point `selection` doesn't hold, from the next frame. */
  setSelection(selection: PointSelection | null, style: SelectionStyle): void;
  /** One item per category, then one per cloud without a category column. */
  legendItems(): readonly LegendItem[];
  /** Releases every point set, index, mask and program. */
  dispose(): void;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/** Whether `value` is an array of strings, read with a plain loop over what can be many labels. */
export function isStringArray(value: unknown): value is readonly string[] {
  if (!Array.isArray(value)) return false;
  // Never spread arguments over what can be many labels (Architecture §11).
  for (let index = 0; index < value.length; index++) if (typeof value[index] !== 'string') return false;
  return true;
}

/** Whether two string lists, such as `series` restrictions or category labels, are equal. */
export function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Validates the point options and applies the defaults: `pointSize` 3, and `hitRadius` the larger
 * of 6 and half the point size.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "tsnePlot"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options,
 *   never values or labels.
 */
export function resolveCategoryPointOptions(options: CategoryPointCloudInput, subject: string): CategoryPointCloudOptions {
  const { categories, pointSize = DEFAULT_POINT_SIZE, hitRadius } = options;
  if (categories !== undefined && !isStringArray(categories)) {
    throw invalidOption(subject, '"categories" must be an array of strings.');
  }
  if (typeof pointSize !== 'number' || !Number.isFinite(pointSize) || pointSize <= 0) {
    throw invalidOption(subject, '"pointSize" must be a finite number greater than 0.');
  }
  if (hitRadius !== undefined && !(typeof hitRadius === 'number' && Number.isFinite(hitRadius) && hitRadius >= 0)) {
    throw invalidOption(subject, '"hitRadius" must be a finite number of at least 0.');
  }
  return {
    categories,
    pointSize,
    hitRadius: hitRadius ?? Math.max(MIN_DEFAULT_HIT_RADIUS, pointSize / 2),
  };
}

/** What the clouds keep per point cloud they draw. */
interface CloudEntry {
  /** The GPU copy, coloured by category when the store has a category column. */
  points: GlPoints;
  /** Whether {@link CloudEntry.points} reads a category column. */
  categorized: boolean;
  /** The hover index, built at the first hover and kept current from then on. */
  readonly index: ColumnsPointIndex;
  /** The store whose index failed to build, so it isn't retried until the store changes. */
  indexFailure: { readonly store: ReadonlyColumnsStore; readonly revision: number } | undefined;
  /** The store last seen for the cloud. */
  store: ReadonlyColumnsStore | undefined;
  /** The highest category index seen in the store, or -1. Grows with appends; trims keep it. */
  highestCategory: number;
  /** The colour string last parsed, and the colour it gave. */
  colorSource: string | undefined;
  color: Rgba;
  /** Development builds: why the cloud's points were rejected, or `undefined` while they're valid. */
  problem: string | undefined;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

/** A summary of no values: extended by `changes`, it summarizes only the points they added. */
const NOTHING_SEEN: ColumnSummary = { extent: undefined, nonFinite: false };

/**
 * The highest category among the points that `changes` added, or among every point without
 * `changes` or after a replacement, or -1 when there are none. The rest were seen before.
 */
function highestAdded(category: Uint32Array, length: number, changes: ColumnsPendingChanges | undefined): number {
  return extendColumnSummary(NOTHING_SEEN, category, length, changes).extent?.max ?? -1;
}

/**
 * Draws every columns store among `ctx.drawnSeries()` as a category-coloured point cloud, from the
 * plugin's `frame` events, and answers its hover, region, selection and legend contracts. Requests
 * the GPU and the palette lookup texture at once, so it's called from a chart type's `install`.
 *
 * @param ctx - The chart-type plugin's context.
 * @param initialOptions - Validated options, from {@link resolveCategoryPointOptions}.
 * @param subject - Names the plugin in error messages, such as `plugin "tsnePlot"`.
 */
export function createCategoryPointClouds(
  ctx: PluginContext,
  initialOptions: CategoryPointCloudOptions,
  subject: string,
): CategoryPointClouds {
  let options = initialOptions;

  const gpu = ctx.requestGpu();
  const renderer = createGlPointRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  // Follows the theme's palette, through refreshTheme() and context restores (FEAT-008).
  const palette = ctx.requestPaletteLut();
  // One mask for every cloud: a legend toggle hides the category in every series.
  const mask = renderer.createCategoryMask();
  const entries = new Map<string, CloudEntry>();
  // The selection highlight chartSelect asked for (FEAT-024), applied to every cloud at each draw.
  let selection: PointSelection | null = null;
  let dimOpacity = ctx.theme.dimOpacity;

  const categoryLabel = (category: number): string => options.categories?.[category] ?? String(category);
  const categoryColor = (category: number): string => {
    const colors = ctx.theme.palette;
    return colors.length > 0 ? colors[category % colors.length] : '';
  };

  const reportInvalid = (series: SeriesState, problem: string): void => {
    ctx.reportError(
      new ChartGLError('INVALID_DATA', `${subject}: ${describeSeries(series.id)}: ${problem}; the series isn't drawn.`),
    );
  };

  /**
   * Development builds: checks that every category the cloud's new points hold has a label, when
   * labels are given, reporting a newly invalid cloud. Without `changes`, every point is checked.
   */
  const validate = (series: SeriesState, entry: CloudEntry, store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges) => {
    if (process.env.NODE_ENV !== 'production') {
      const labels = options.categories;
      const { category } = store;
      let problem: string | undefined;
      if (labels !== undefined && category !== undefined) {
        // A valid cloud checks only its new points; an invalid one is checked whole again, so
        // trimming or replacing the bad points clears it.
        const highest = highestAdded(category, store.length, entry.problem === undefined ? changes : undefined);
        if (highest >= labels.length) {
          problem = `a point's category index is beyond the ${labels.length} category labels`;
        }
      }
      if (problem !== undefined && entry.problem === undefined) reportInvalid(series, problem);
      entry.problem = problem;
    }
  };

  /** The colour to draw a cloud without categories in, parsed only when its colour string changes. */
  const colorOf = (series: SeriesState, entry: CloudEntry): Rgba => {
    if (entry.colorSource === series.color) return entry.color;
    entry.colorSource = series.color;
    const parsed = ctx.parseColor(series.color);
    if (parsed !== undefined) {
      entry.color = parsed;
    } else {
      // Not a colour the browser accepts: fall back to the theme palette's colour for its position.
      const { palette: colors } = ctx.theme;
      const position = Math.max(ctx.listSeries().indexOf(series), 0);
      entry.color = ctx.parseColor(colors[position % colors.length]) ?? [0, 0, 0, 1];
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

  /** Whether a cloud is drawn and hit-tested: known, valid, and with points that hold its data. */
  const isDrawn = (entry: CloudEntry | undefined): entry is CloudEntry =>
    entry !== undefined && entry.problem === undefined && !entry.points.failed;

  const createPoints = (series: SeriesState, categorized: boolean): GlPoints =>
    renderer.createPoints({
      label: describeSeries(series.id),
      colorColumn: categorized ? 'category' : undefined,
    });

  const releaseEntry = (seriesId: string): void => {
    const entry = entries.get(seriesId);
    if (entry === undefined) return;
    entry.points.dispose();
    entry.index.release();
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState): CloudEntry => {
    const entry: CloudEntry = {
      points: createPoints(series, false),
      categorized: false,
      index: new ColumnsPointIndex({ groupByCategory: true }),
      indexFailure: undefined,
      store: undefined,
      highestCategory: -1,
      colorSource: undefined,
      color: [0, 0, 0, 1],
      problem: undefined,
    };
    entries.set(series.id, entry);
    return entry;
  };

  /**
   * Brings the cloud's hover index up to date with its store. A store too large for the index is
   * reported once as `DATA_TOO_LARGE` and gives no hits until it changes.
   *
   * @returns Whether the index can answer for the store.
   */
  const syncIndex = (series: SeriesState, entry: CloudEntry, store: ReadonlyColumnsStore): boolean => {
    const failure = entry.indexFailure;
    if (failure !== undefined) {
      if (failure.store === store && failure.revision === store.revision) return false;
      entry.indexFailure = undefined;
    }
    try {
      entry.index.sync(store);
      return true;
    } catch (error) {
      entry.index.release();
      entry.indexFailure = { store, revision: store.revision };
      // A RangeError is an allocation the browser refused: the cloud is too large to index.
      ctx.reportError(
        error instanceof RangeError
          ? new ChartGLError(
              'DATA_TOO_LARGE',
              `${subject}: ${describeSeries(series.id)}: there isn't enough memory to index its points for hover; it gives no hits.`,
              { cause: error },
            )
          : error,
      );
      return false;
    }
  };

  /** Brings every drawn cloud's GPU copy up to date with this frame's changes. */
  const syncClouds = (drawn: readonly SeriesState[], syncs: readonly SeriesSync[]): void => {
    const syncById = syncs.length > 0 ? new Map(syncs.map((sync) => [sync.series.id, sync])) : undefined;
    const live = new Set<string>();
    let categoriesChanged = false;
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const known = entries.get(series.id);
      const entry = known ?? createEntry(series);
      if (known === undefined) categoriesChanged = true;
      const sync = syncById?.get(series.id);
      // Unchanged since the last frame: nothing to check or upload.
      if (entry.store === store && sync === undefined) continue;
      // The frame's changes describe the store it started with; any other store syncs whole.
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store && sync !== undefined && sync.store === store) {
        changes = (sync as { readonly changes: ColumnsPendingChanges }).changes;
      }
      entry.store = store;

      // A replacement added or dropped the category column: the points read other columns.
      const categorized = store.category !== undefined;
      if (categorized !== entry.categorized) {
        entry.points.dispose();
        entry.points = createPoints(series, categorized);
        entry.categorized = categorized;
        changes = undefined;
        categoriesChanged = true;
      }
      const highest =
        store.category === undefined
          ? -1
          : changes === undefined || changes.replaced
            ? highestAdded(store.category, store.length, undefined)
            : Math.max(entry.highestCategory, highestAdded(store.category, store.length, changes));
      if (highest !== entry.highestCategory) {
        entry.highestCategory = highest;
        categoriesChanged = true;
      }

      validate(series, entry, store, changes);
      try {
        entry.points.sync(store, changes);
      } catch (error) {
        ctx.reportError(error);
      }
      // Once hover has built the index, keep it current as data streams: O(k) per append. The first
      // build waits for the first hover, so setting a large cloud paints before it's indexed.
      if (entry.index.store !== undefined) syncIndex(series, entry, store);
    }
    // Clouds no longer drawn by this plugin: removed, reassigned, or no longer accepted.
    for (const seriesId of [...entries.keys()]) {
      if (!live.has(seriesId)) {
        releaseEntry(seriesId);
        categoriesChanged = true;
      }
    }
    if (categoriesChanged) ctx.notifyLegendItemsChanged();
  };

  /** Development builds: checks every cloud again, after the category labels changed. */
  const revalidateAll = (): void => {
    for (const series of ctx.drawnSeries()) {
      const entry = entries.get(series.id);
      if (entry?.store !== undefined && entry.store === series.store) validate(series, entry, entry.store);
    }
  };

  ctx.on('frame', (frame) => {
    const drawn = ctx.drawnSeries();
    syncClouds(drawn, frame.syncs);
    const view = glPointView(ctx);
    if (view === undefined) return;
    for (const series of drawn) {
      const entry = entries.get(series.id);
      if (!series.visible || !isDrawn(entry)) continue;
      // The same array as last frame costs nothing; a new one is uploaded as a 1-byte-per-point mask.
      entry.points.setSelection(selection === null ? null : (selection.get(series.id) ?? NONE_SELECTED));
      try {
        entry.points.draw(view, {
          color: colorOf(series, entry),
          size: options.pointSize,
          palette,
          categoryMask: mask,
          dimOpacity,
        });
      } catch (error) {
        ctx.reportError(error);
      }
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

  // The legend's category colours are the theme palette's.
  ctx.on('theme', () => ctx.notifyLegendItemsChanged());

  /** How many categories the legend lists: one per label, or 0 to the highest in the data. */
  const categoryCount = (): number => {
    if (options.categories !== undefined) return options.categories.length;
    let highest = -1;
    for (const series of ctx.drawnSeries()) {
      const entry = entries.get(series.id);
      if (entry !== undefined && entry.categorized && entry.highestCategory > highest) highest = entry.highestCategory;
    }
    return Math.min(highest + 1, MAX_UNLABELED_CATEGORIES);
  };

  /** The group mask of the visible categories, for skipping hidden categories' cells. */
  const visibleGroups = (): number => visibleGroupMask(mask.hiddenCategories());

  return {
    setOptions(next) {
      const previous = options;
      options = next;
      const sameCategories = sameList(previous.categories, next.categories);
      if (!sameCategories) {
        revalidateAll();
        ctx.notifyLegendItemsChanged();
      }
      if (!sameCategories || previous.pointSize !== next.pointSize) ctx.requestUpdate();
    },

    dispose() {
      // Releases every point set, the category mask and the program; the palette LUT is released
      // with the plugin's GPU access.
      for (const seriesId of [...entries.keys()]) releaseEntry(seriesId);
      renderer.dispose();
      palette.release();
    },

    hitTest(pointer) {
      const state = ctx.viewport.state;
      if (state.coordinateSystem !== 'cartesian') return [];
      const { width, height } = ctx.layout.plotArea;
      const [left, right] = state.x.domain;
      const [bottom, top] = state.y.domain;
      if (!(width > 0 && height > 0 && right > left && top > bottom)) return [];
      const scaleX = width / (right - left);
      const scaleY = height / (top - bottom);
      const x = left + pointer.x / scaleX;
      const y = bottom + (height - pointer.y) / scaleY;
      const hidden = mask.hiddenCategories().length > 0;
      const groups = hidden ? visibleGroups() : ALL_GROUPS;

      // The single nearest visible point across every cloud: each later cloud searches only as far
      // as the nearest found so far.
      let radius = options.hitRadius;
      let best: HitTestResult | undefined;
      for (const series of ctx.drawnSeries()) {
        const { store } = series;
        if (!series.visible || store.kind !== 'columns' || store.length === 0) continue;
        const entry = entries.get(series.id);
        if (!isDrawn(entry) || entry.store !== store) continue;
        // Never stale: brought up to date with every mutation since the last query.
        if (!syncIndex(series, entry, store)) continue;
        const { category } = store;
        const index = entry.index.nearest({
          x,
          y,
          scaleX,
          scaleY,
          radius,
          groups: category === undefined ? ALL_GROUPS : groups,
          accept: hidden && category !== undefined ? (at) => mask.isVisible(category[at]) : undefined,
        });
        if (index < 0) continue;
        const px = store.x[index];
        const py = store.y[0][index];
        const position = { x: (px - left) * scaleX, y: height - (py - bottom) * scaleY };
        // A point just outside the plot area isn't drawn there: no hit.
        if (!(position.x >= 0 && position.x <= width && position.y >= 0 && position.y <= height)) continue;
        const distance = Math.hypot(position.x - pointer.x, position.y - pointer.y);
        if (best !== undefined && distance >= best.distance) continue;
        if (category === undefined) {
          best = { seriesId: series.id, index, values: { x: px, y: py }, position, distance };
        } else {
          const pointCategory = category[index];
          best = {
            seriesId: series.id,
            index,
            values: { x: px, y: py, category: pointCategory },
            position,
            distance,
            label: categoryLabel(pointCategory),
            color: categoryColor(pointCategory),
          };
        }
        radius = distance;
      }
      return best === undefined ? [] : [best];
    },

    hitTestRegion(region) {
      const result = new Map<string, Uint32Array>();
      const prepared = prepareRegion(region);
      // Every hidden category's flag, by category: a lookup per point, cheaper than the mask's set.
      const hidden = hiddenCategoryTable(mask.hiddenCategories());
      const groups = hidden.length > 0 ? visibleGroups() : ALL_GROUPS;
      for (const series of ctx.drawnSeries()) {
        const { store } = series;
        if (store.kind !== 'columns') continue;
        const entry = entries.get(series.id);
        // Hidden series, undrawn clouds and those not synced since their store changed hold no
        // visible point.
        if (
          prepared === undefined ||
          !series.visible ||
          store.length === 0 ||
          !isDrawn(entry) ||
          entry.store !== store ||
          !syncIndex(series, entry, store)
        ) {
          result.set(series.id, NONE_SELECTED);
          continue;
        }
        const { category } = store;
        const filter: RegionFilter =
          category === undefined || hidden.length === 0
            ? {}
            : {
                groups,
                accept: (at) => {
                  const pointCategory = category[at];
                  return pointCategory >= hidden.length || hidden[pointCategory] === 0;
                },
              };
        result.set(series.id, entry.index.selectInRegion(prepared, filter));
      }
      return result;
    },

    setSelection(next, style) {
      selection = next;
      dimOpacity = style.dimOpacity;
      ctx.requestUpdate();
    },

    legendItems() {
      const items: LegendItem[] = [];
      const count = categoryCount();
      for (let category = 0; category < count; category++) {
        items.push({
          id: `category:${category}`,
          label: categoryLabel(category),
          color: categoryColor(category),
          visible: mask.isVisible(category),
          // A mask texture update on the next frame: no point data is uploaded.
          toggle: () => {
            mask.setVisible(category, !mask.isVisible(category));
            ctx.notifyLegendItemsChanged();
            ctx.requestUpdate();
          },
        });
      }
      // Clouds without a category column are listed by series.
      for (const series of ctx.drawnSeries()) {
        if (series.store.kind !== 'columns' || series.store.category !== undefined) continue;
        items.push({
          id: `series:${series.id}`,
          label: series.name,
          color: series.color,
          visible: series.visible,
          toggle: () => {
            const current = ctx.getSeries(series.id);
            if (current !== undefined) ctx.series(series.id).setStyle({ visible: !current.visible });
          },
        });
      }
      return items;
    },
  };
}
