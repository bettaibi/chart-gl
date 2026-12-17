// The design-space chart (FEAT-025): a chart-type plugin for candidate designs at coordinates computed
// elsewhere (AD-013). Each series is a point cloud, a columns store with `x`, `y` and optional `color`
// (a metric), `size` (a second metric) and `category` columns, in any order, drawn as one disc per
// point through gl-point. Colour comes from the metric through a colormap lookup texture, from the
// category through the theme palette, or from the series colour; size from the size metric mapped
// onto a pixel range. Domains, colormap, colour mode, sizes and visibility are uniforms and lookup
// textures, so changing them never re-uploads data (Architecture §10). Hover and region queries
// (FEAT-024) go through a spatial grid per series (data/columns-point-index), as the t-SNE plot's
// do; the region and category-filter helpers are shared with it through data/selection-region.
// Composes the exported renderer, never another chart type (Architecture §7). New code: time-chart
// has no scatter chart.
import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  Domain,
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
import { extendColumnSummary, mergeExtents, type ColumnSummary, type Extent } from '../../data/column-extent.js';
import { ColumnsPointIndex, type RegionFilter } from '../../data/columns-point-index.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { ALL_GROUPS, hiddenCategoryTable, prepareRegion, visibleGroupMask } from '../../data/selection-region.js';
import {
  createGlPointRenderer,
  glPointView,
  type GlPointColorColumn,
  type GlPoints,
} from '../../renderers/gl-point/index.js';
import {
  resolveDesignSpaceChartOptions,
  sameDomain,
  sameList,
  type DesignSpaceChartOptions,
  type DesignSpaceDomain,
  type ResolvedDesignSpaceChartOptions,
} from './design-space-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** Without labels, the legend lists categories 0 to the highest in the data, at most this many. */
const MAX_UNLABELED_CATEGORIES = 256;
/** A series with no selected point, shared so passing it again uploads nothing. */
const NONE_SELECTED = new Uint32Array(0);
/** A summary of no values: extended by a frame's changes, it summarizes only the points they added. */
const NOTHING_SEEN: ColumnSummary = { extent: undefined, nonFinite: false };
/** The domain passed while no visible series is scaled by a metric: nothing reads it. */
const UNUSED_DOMAIN: Domain = [0, 1];

/** How one series' points are coloured, once `colorBy` is applied to its columns. */
type SeriesColorMode = 'metric' | 'category' | 'series';

/** What the plugin keeps per point cloud it draws. */
interface CloudEntry {
  /** The GPU copy, holding every colour column and the size column the store has. */
  points: GlPoints;
  /** The columns {@link CloudEntry.points} reads. A store with other columns gets new points. */
  hasColor: boolean;
  hasCategory: boolean;
  hasSize: boolean;
  /** The hover index, built at the first hover or region query and kept current from then on. */
  readonly index: ColumnsPointIndex;
  /** The store whose index failed to build, so it isn't retried until the store changes. */
  indexFailure: { readonly store: ReadonlyColumnsStore; readonly revision: number } | undefined;
  /** The store last seen for the cloud. */
  store: ReadonlyColumnsStore | undefined;
  /** The `color` and `size` columns' finite extents, grown by appends; `undefined` without the column. */
  colorSummary: ColumnSummary | undefined;
  sizeSummary: ColumnSummary | undefined;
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

/**
 * The highest category among the points that `changes` added, or among every point without
 * `changes` or after a replacement, or -1 when there are none.
 */
function highestAdded(category: Uint32Array, length: number, changes: ColumnsPendingChanges | undefined): number {
  return extendColumnSummary(NOTHING_SEEN, category, length, changes).extent?.max ?? -1;
}

/** The domain a metric is drawn over: the fixed one, the data's extent, or a placeholder without data. */
function drawnDomain(option: DesignSpaceDomain, extent: Extent | undefined): Domain {
  if (option !== 'auto') return option;
  return extent === undefined ? UNUSED_DOMAIN : [extent.min, extent.max];
}

function installDesignSpaceChart(
  ctx: PluginContext,
  initialOptions: DesignSpaceChartOptions,
): ChartTypePluginInstance<undefined, DesignSpaceChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedDesignSpaceChartOptions = resolveDesignSpaceChartOptions(initialOptions, subject);

  const gpu = ctx.requestGpu();
  const renderer = createGlPointRenderer(gpu, { onError: (error) => ctx.reportError(error) });
  // Both follow the theme, through refreshTheme() and context restores (FEAT-008).
  const palette = ctx.requestPaletteLut();
  const colormap = ctx.requestColormapLut(options.colormap);
  // One mask for every cloud: a legend toggle hides the category in every series.
  const mask = renderer.createCategoryMask();
  const entries = new Map<string, CloudEntry>();
  // The selection highlight chartSelect asked for (FEAT-024), applied to every cloud at each draw.
  let selection: PointSelection | null = null;
  let dimOpacity = ctx.theme.dimOpacity;

  /** How a cloud is coloured: `colorBy` applied to the columns its points hold. */
  const modeOf = (entry: CloudEntry): SeriesColorMode => {
    switch (options.colorBy) {
      case 'metric':
        return entry.hasColor ? 'metric' : 'series';
      case 'category':
        return entry.hasCategory ? 'category' : 'series';
      case 'series':
        return 'series';
      default:
        return entry.hasColor ? 'metric' : entry.hasCategory ? 'category' : 'series';
    }
  };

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
   * labels are given and the cloud is coloured by category, reporting a newly invalid cloud.
   * Without `changes`, every point is checked.
   */
  const validate = (series: SeriesState, entry: CloudEntry, store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges) => {
    if (process.env.NODE_ENV !== 'production') {
      const labels = options.categories;
      const { category } = store;
      let problem: string | undefined;
      if (labels !== undefined && category !== undefined && modeOf(entry) === 'category') {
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

  /** The colour to draw a cloud in by series, parsed only when its colour string changes. */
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

  /** Points holding every colour column the store has, so switching the colour mode uploads nothing. */
  const createPoints = (series: SeriesState, entry: Pick<CloudEntry, 'hasColor' | 'hasCategory' | 'hasSize'>): GlPoints => {
    const colorColumns: GlPointColorColumn[] = [];
    if (entry.hasColor) colorColumns.push('color');
    if (entry.hasCategory) colorColumns.push('category');
    return renderer.createPoints({ label: describeSeries(series.id), colorColumns, sizeColumn: entry.hasSize });
  };

  const releaseEntry = (seriesId: string): void => {
    const entry = entries.get(seriesId);
    if (entry === undefined) return;
    entry.points.dispose();
    entry.index.release();
    entries.delete(seriesId);
  };

  const createEntry = (series: SeriesState): CloudEntry => {
    // Points without metric columns until the first sync reads the store's columns.
    const entry: CloudEntry = {
      points: createPoints(series, { hasColor: false, hasCategory: false, hasSize: false }),
      hasColor: false,
      hasCategory: false,
      hasSize: false,
      index: new ColumnsPointIndex({ groupByCategory: true }),
      indexFailure: undefined,
      store: undefined,
      colorSummary: undefined,
      sizeSummary: undefined,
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

  /** Brings every drawn cloud's GPU copy and metric summaries up to date with this frame's changes. */
  const syncClouds = (drawn: readonly SeriesState[], syncs: readonly SeriesSync[]): void => {
    const syncById = syncs.length > 0 ? new Map(syncs.map((sync) => [sync.series.id, sync])) : undefined;
    const live = new Set<string>();
    let legendChanged = false;
    for (const series of drawn) {
      const { store } = series;
      if (store.kind !== 'columns') continue;
      live.add(series.id);
      const known = entries.get(series.id);
      const entry = known ?? createEntry(series);
      if (known === undefined) legendChanged = true;
      const sync = syncById?.get(series.id);
      // Unchanged since the last frame: nothing to check or upload.
      if (entry.store === store && sync === undefined) continue;
      // The frame's changes describe the store it started with; any other store syncs whole.
      let changes: ColumnsPendingChanges | undefined;
      if (entry.store === store && sync !== undefined && sync.store === store) {
        changes = (sync as { readonly changes: ColumnsPendingChanges }).changes;
      }
      entry.store = store;

      // A replacement added or dropped a column: the points read other columns.
      const hasColor = store.color !== undefined;
      const hasCategory = store.category !== undefined;
      const hasSize = store.size !== undefined;
      if (hasColor !== entry.hasColor || hasCategory !== entry.hasCategory || hasSize !== entry.hasSize) {
        entry.hasColor = hasColor;
        entry.hasCategory = hasCategory;
        entry.hasSize = hasSize;
        entry.points.dispose();
        entry.points = createPoints(series, entry);
        changes = undefined;
        legendChanged = true;
      }

      // The metrics' extents grow with the new points only: O(k) per append (FR 12).
      entry.colorSummary =
        store.color === undefined
          ? undefined
          : extendColumnSummary(changes === undefined ? undefined : entry.colorSummary, store.color, store.length, changes);
      entry.sizeSummary =
        store.size === undefined
          ? undefined
          : extendColumnSummary(changes === undefined ? undefined : entry.sizeSummary, store.size, store.length, changes);
      const highest =
        store.category === undefined
          ? -1
          : changes === undefined || changes.replaced
            ? highestAdded(store.category, store.length, undefined)
            : Math.max(entry.highestCategory, highestAdded(store.category, store.length, changes));
      if (highest !== entry.highestCategory) {
        entry.highestCategory = highest;
        legendChanged = true;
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
        legendChanged = true;
      }
    }
    if (legendChanged) ctx.notifyLegendItemsChanged();
  };

  /** Development builds: checks every cloud again, after the labels or the colour mode changed. */
  const revalidateAll = (): void => {
    for (const series of ctx.drawnSeries()) {
      const entry = entries.get(series.id);
      if (entry?.store !== undefined && entry.store === series.store) validate(series, entry, entry.store);
    }
  };

  /**
   * The colour and size domains of this frame: fixed, or the extents of the visible clouds that the
   * metric colours or sizes. A domain change is a uniform: nothing is uploaded (FR 8, FR 12).
   */
  const currentDomains = (): { readonly color: Domain; readonly size: Domain } => {
    let colorExtent: Extent | undefined;
    let sizeExtent: Extent | undefined;
    const autoColor = options.colorDomain === 'auto';
    const autoSize = options.sizeDomain === 'auto';
    if (autoColor || autoSize) {
      for (const series of ctx.drawnSeries()) {
        const entry = entries.get(series.id);
        if (!series.visible || !isDrawn(entry) || entry.store !== series.store) continue;
        if (autoColor && modeOf(entry) === 'metric') colorExtent = mergeExtents(colorExtent, entry.colorSummary?.extent);
        if (autoSize && entry.hasSize) sizeExtent = mergeExtents(sizeExtent, entry.sizeSummary?.extent);
      }
    }
    return { color: drawnDomain(options.colorDomain, colorExtent), size: drawnDomain(options.sizeDomain, sizeExtent) };
  };

  ctx.on('frame', (frame) => {
    const drawn = ctx.drawnSeries();
    syncClouds(drawn, frame.syncs);
    const view = glPointView(ctx);
    if (view === undefined) return;
    const domains = currentDomains();
    for (const series of drawn) {
      const entry = entries.get(series.id);
      if (!series.visible || !isDrawn(entry)) continue;
      const mode = modeOf(entry);
      // The same array as last frame costs nothing; a new one is uploaded as a 1-byte-per-point mask.
      entry.points.setSelection(selection === null ? null : (selection.get(series.id) ?? NONE_SELECTED));
      try {
        entry.points.draw(view, {
          color: colorOf(series, entry),
          colorBy: mode === 'metric' ? 'color' : mode === 'category' ? 'category' : null,
          size: options.pointSize,
          palette,
          categoryMask: mask,
          colormap,
          colorDomain: domains.color,
          sizeDomain: domains.size,
          sizeRange: options.sizeRange,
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

  /** Whether any drawn cloud is coloured by category: the legend then lists categories. */
  const anyByCategory = (): boolean => {
    for (const series of ctx.drawnSeries()) {
      const entry = entries.get(series.id);
      if (entry !== undefined && modeOf(entry) === 'category') return true;
    }
    return false;
  };

  /** How many categories the legend lists: one per label, or 0 to the highest in the data. */
  const categoryCount = (): number => {
    if (!anyByCategory()) return 0;
    if (options.categories !== undefined) return options.categories.length;
    let highest = -1;
    for (const series of ctx.drawnSeries()) {
      const entry = entries.get(series.id);
      if (entry !== undefined && modeOf(entry) === 'category' && entry.highestCategory > highest) {
        highest = entry.highestCategory;
      }
    }
    return Math.min(highest + 1, MAX_UNLABELED_CATEGORIES);
  };

  /**
   * Which of a cloud's points are hoverable and selectable, besides their coordinates: drawn points
   * only. A hidden category's points aren't, nor are those whose metric colours or sizes them but
   * isn't finite. `undefined` when every point with finite coordinates is.
   */
  const pointFilter = (entry: CloudEntry, store: ReadonlyColumnsStore, hidden: Uint8Array): RegionFilter => {
    const mode = modeOf(entry);
    const category = mode === 'category' && hidden.length > 0 ? store.category : undefined;
    const color = mode === 'metric' && entry.colorSummary?.nonFinite === true ? store.color : undefined;
    const size = entry.hasSize && entry.sizeSummary?.nonFinite === true ? store.size : undefined;
    if (category === undefined && color === undefined && size === undefined) return {};
    return {
      groups: category === undefined ? ALL_GROUPS : visibleGroupMask(mask.hiddenCategories()),
      accept: (at) => {
        if (category !== undefined) {
          const pointCategory = category[at];
          if (pointCategory < hidden.length && hidden[pointCategory] !== 0) return false;
        }
        if (color !== undefined && !Number.isFinite(color[at])) return false;
        return size === undefined || Number.isFinite(size[at]);
      },
    };
  };

  /** The CSS colour the colormap gives `value` over `domain`, as the shader computes it. */
  const metricColor = (value: number, domain: Domain): string => {
    const [start, end] = domain;
    const t = end !== start ? (value - start) / (end - start) : 0.5;
    return colormap.colormap.interpolate(t);
  };

  return {
    update(next) {
      const resolved = resolveDesignSpaceChartOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameList(previous.series, resolved.series);
      const sameCategories = sameList(previous.categories, resolved.categories);
      const sameColorBy = previous.colorBy === resolved.colorBy;
      // The colormap's texture is rebuilt only when the resolved colormap differs: no data upload.
      if (previous.colormap !== resolved.colormap) colormap.setColormap(resolved.colormap);
      if (!sameCategories || !sameColorBy) revalidateAll();
      if (!sameSeries || !sameCategories || !sameColorBy) ctx.notifyLegendItemsChanged();
      if (
        !sameSeries ||
        !sameCategories ||
        !sameColorBy ||
        previous.colormap !== resolved.colormap ||
        !sameDomain(previous.colorDomain, resolved.colorDomain) ||
        !sameDomain(previous.sizeDomain, resolved.sizeDomain) ||
        previous.pointSize !== resolved.pointSize ||
        previous.sizeRange[0] !== resolved.sizeRange[0] ||
        previous.sizeRange[1] !== resolved.sizeRange[1]
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      // Releases every point set, the category mask and the program; the lookup textures are
      // released here and, failing that, with the plugin's GPU access.
      for (const seriesId of [...entries.keys()]) releaseEntry(seriesId);
      renderer.dispose();
      palette.release();
      colormap.release();
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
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
      const hidden = hiddenCategoryTable(mask.hiddenCategories());

      // The single nearest visible point across every cloud: each later cloud searches only as far
      // as the nearest found so far.
      let radius = options.hitRadius;
      let best: HitTestResult | undefined;
      let bestMode: SeriesColorMode = 'series';
      for (const series of ctx.drawnSeries()) {
        const { store } = series;
        if (!series.visible || store.kind !== 'columns' || store.length === 0) continue;
        const entry = entries.get(series.id);
        if (!isDrawn(entry) || entry.store !== store) continue;
        // Never stale: brought up to date with every mutation since the last query.
        if (!syncIndex(series, entry, store)) continue;
        const filter = pointFilter(entry, store, hidden);
        const index = entry.index.nearest({ x, y, scaleX, scaleY, radius, groups: filter.groups, accept: filter.accept });
        if (index < 0) continue;
        const px = store.x[index];
        const py = store.y[0][index];
        const position = { x: (px - left) * scaleX, y: height - (py - bottom) * scaleY };
        // A point just outside the plot area isn't drawn there: no hit.
        if (!(position.x >= 0 && position.x <= width && position.y >= 0 && position.y <= height)) continue;
        const distance = Math.hypot(position.x - pointer.x, position.y - pointer.y);
        if (best !== undefined && distance >= best.distance) continue;
        // The metrics travel with the hit, so a tooltip can show them (FR 9).
        const values: Record<string, number> = { x: px, y: py };
        if (store.color !== undefined) values.color = store.color[index];
        if (store.size !== undefined) values.size = store.size[index];
        if (store.category !== undefined) values.category = store.category[index];
        best = { seriesId: series.id, index, values, position, distance };
        bestMode = modeOf(entry);
        radius = distance;
      }
      if (best === undefined) return [];
      // The hit's own colour is the colour it's drawn in; a category also names it.
      if (bestMode === 'category') {
        const category = best.values.category;
        return [{ ...best, label: categoryLabel(category), color: categoryColor(category) }];
      }
      if (bestMode === 'metric') return [{ ...best, color: metricColor(best.values.color, currentDomains().color) }];
      return [best];
    },

    hitTestRegion(region: SelectionRegion): PointSelection {
      const result = new Map<string, Uint32Array>();
      const prepared = prepareRegion(region);
      const hidden = hiddenCategoryTable(mask.hiddenCategories());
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
        result.set(series.id, entry.index.selectInRegion(prepared, pointFilter(entry, store, hidden)));
      }
      return result;
    },

    setSelection(next: PointSelection | null, style: SelectionStyle): void {
      selection = next;
      dimOpacity = style.dimOpacity;
      ctx.requestUpdate();
    },

    legendItems(): readonly LegendItem[] {
      const items: LegendItem[] = [];
      const count = categoryCount();
      for (let category = 0; category < count; category++) {
        items.push({
          id: `category:${category}`,
          label: categoryLabel(category),
          color: categoryColor(category),
          visible: mask.isVisible(category),
          // A mask texture update on the next frame: no point data is uploaded (FR 11).
          toggle: () => {
            mask.setVisible(category, !mask.isVisible(category));
            ctx.notifyLegendItemsChanged();
            ctx.requestUpdate();
          },
        });
      }
      // Clouds coloured by metric or by series are listed by series.
      for (const series of ctx.drawnSeries()) {
        if (series.store.kind !== 'columns') continue;
        const entry = entries.get(series.id);
        if (entry !== undefined && modeOf(entry) === 'category') continue;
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

/**
 * The design-space chart: a chart-type plugin that plots candidate designs as a scatter of 2D
 * coordinates, each point coloured by a metric through a colormap or by category, and sized by a
 * second metric, at up to 10 million points (FEAT-025). Cartesian only.
 *
 * **The library doesn't compute the coordinates.** Project, embed or lay out your designs yourself,
 * in Python, a worker or a server, and pass the resulting coordinates: the plugin draws them
 * (AD-013).
 *
 * **Data.** Each series is a point cloud holding a columns store, and the plugin draws every such
 * series, or those listed in {@link DesignSpaceChartOptions.series}: `x` and the first `y` column
 * are each point's coordinates, in any order. Three columns are optional: `color`, a metric per
 * point that picks its colour from the colormap; `size`, a metric per point that sets its diameter;
 * and `category`, an integer category index per point, such as a design family. Every column has one
 * value per point: a column of another length is rejected when the series is set, as
 * `ChartGLError('INVALID_DATA')` naming the series. Typed arrays are adopted by reference, so don't
 * mutate them after passing them in. Per-point metadata, such as design ids or parameter values,
 * stays in your app: look it up by point index.
 *
 * **Colour.** {@link DesignSpaceChartOptions.colorBy} picks what colours the points; by default,
 * each series by its `color` metric when it has one, otherwise by its `category`, otherwise in its
 * series colour. By metric, a point's `color` value is mapped linearly from
 * {@link DesignSpaceChartOptions.colorDomain} onto {@link DesignSpaceChartOptions.colormap}: the
 * domain's minimum takes the colormap's low end, its maximum the high end, and values beyond take
 * the nearer end. The `auto` domain spans the finite `color` values of the visible series coloured
 * by metric, and grows as points are appended. By category, category `i` takes the theme palette's
 * colour `i`, repeating from the start beyond the palette. Every colour column a series has is held
 * on the GPU, so changing the colour mode, the colormap, the domain, a series' colour or its
 * visibility, or the theme uploads no point data.
 *
 * **Size.** A series with a `size` column draws each point with a diameter mapped linearly from
 * {@link DesignSpaceChartOptions.sizeDomain} onto {@link DesignSpaceChartOptions.sizeRange}; values
 * beyond the domain take the end sizes. A series without one draws every point
 * {@link DesignSpaceChartOptions.pointSize} CSS pixels across. Changing either uploads nothing.
 *
 * **Missing values.** A point whose `x` or `y` is `NaN` or ±Infinity isn't drawn and can't be
 * hovered or selected. Neither is a point whose `color` value isn't finite while its series is
 * coloured by metric, nor one whose `size` value isn't finite: such values are left out of `auto`
 * domains, and nothing is reported. When every finite value of a metric is the same, its points
 * take the colormap's middle colour, or the size halfway through the range.
 *
 * **Drawing.** Every point is a filled disc. Points are drawn in series order, and within a series
 * in store order, so later points cover earlier ones. Appending or trimming points uploads only the
 * changed points, so streaming stays O(k) per append. After a lost WebGL context is restored, every
 * point is redrawn from the series' data, with the same colours, sizes, hidden categories and
 * selection. With `auto` axes, the axis domains span every drawn point. Zoom and pan come from
 * `chartZoom` and `chartPan`.
 *
 * **Hover.** `hitTest` returns the single nearest visible point within
 * {@link DesignSpaceChartOptions.hitRadius} of the pointer, across every series, found through a
 * spatial grid built when a series is first hovered or selected in and kept current with every
 * change after: its series, index, position, distance in pixels, and its `x` and `y` values plus
 * `color`, `size` and `category` when the series has those columns, so a tooltip can show the
 * metrics. A hit carries the colour it's drawn in, and, coloured by category, its category's label.
 * Design ids aren't stored in the chart: `chartTooltip`'s `getPointLabel` looks them up by series id
 * and point index. At 10 million points the grid's first build takes a second or two on the main
 * thread.
 *
 * **Selection.** The chart implements the region-query contract (FEAT-024), so `chartSelect`
 * selects its candidates with a box or a lasso: `hitTestRegion` returns, per series, the ascending
 * indices of the visible points inside the region, read through the same grid as hover. Hidden
 * series and hidden categories give none. `setSelection` dims every point a selection doesn't hold,
 * through a 1-byte-per-point mask texture uploaded only when the selection changes.
 *
 * **Legend.** `legendItems` lists one item per series coloured by metric or by series colour; its
 * toggle hides the series. While a series is coloured by category, it lists one item per category
 * instead: one per label, or, without labels, one for each index from 0 to the highest in the data,
 * at most 256. Toggling one hides that category's points in every series coloured by category, on
 * the GPU, without uploading data. There's no colour bar for the metric.
 *
 * The plugin needs WebGL2: it asks for the GPU when installed, so a chart without WebGL2 reports
 * `WEBGL2_UNAVAILABLE` and doesn't install it. A cloud larger than the GPU can hold is reported as
 * `ChartGLError('DATA_TOO_LARGE')` naming the series, and isn't drawn. It does nothing until a
 * chart installs it.
 *
 * @param options - See {@link DesignSpaceChartOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'designSpaceChart'` unless
 *   {@link DesignSpaceChartOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without uploading data again.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     designSpaceChart({ colormap: 'magma', sizeRange: [2, 8] }),
 *     chartTooltip({ getPointLabel: (seriesId, index) => designIds[index] }),
 *     chartZoom(),
 *     chartPan(),
 *     chartSelect(),
 *   ]}
 *   series={[{ id: 'candidates', name: 'Candidates', data: { x, y, color: efficiency, size: mass } }]}
 * />
 * ```
 */
export function designSpaceChart<const TName extends string = 'designSpaceChart'>(
  options: DesignSpaceChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, DesignSpaceChartOptions<TName>> {
  return {
    name: options.name ?? ('designSpaceChart' as TName),
    type: 'designSpaceChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installDesignSpaceChart(ctx, installOptions),
  };
}
