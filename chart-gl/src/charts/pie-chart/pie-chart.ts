// The pie chart (FEAT-028): a polar chart-type plugin that draws one series' `{ label, value }`
// records as the slices of a pie or a donut. The layout is d3-shape's `pie`
// (transforms/pie-layout.ts) and the slices are SVG paths from the svg-arc renderer: arcs are
// low-cardinality marks, so the chart never asks for the GPU and holds no WebGL context (AD-007).
// Hover is geometry over a few slices (Architecture §12). Slice visibility is the plugin's own
// state: toggling a slice never touches the caller's records (FEAT-028 §11). New code: time-chart
// has no pie chart.
import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  HitTestResult,
  LegendItem,
  PlotPoint,
  PluginContext,
  SeriesState,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyRecordsStore, ValueRecord } from '../../data/records-store.js';
import { createSvgArcRenderer, type SvgArc } from '../../renderers/svg-arc/index.js';
import { layoutPie, pieSliceAt, type PieLayout } from '../../transforms/pie-layout.js';
import {
  resolvePieChartOptions,
  sameRestriction,
  type PieChartOptions,
  type ResolvedPieChartOptions,
} from './pie-chart-options.js';

// Replaced by bundlers in consumer builds (Architecture §11): production builds drop the
// development report of a record colour that isn't a colour.
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** A series the pie can draw: one holding a `{ label, value }` records store. */
type PieSeries = Omit<SeriesState, 'store'> & { readonly store: ReadonlyRecordsStore<ValueRecord> };

/** What the pie drew in its last frame, which `hitTest` reads so hover matches the picture. */
interface DrawnPie {
  readonly seriesId: string;
  readonly items: readonly ValueRecord[];
  readonly colors: readonly string[];
  readonly layout: PieLayout;
  /** The centre, in plot-area pixels. */
  readonly centerX: number;
  readonly centerY: number;
  readonly innerRadius: number;
  readonly outerRadius: number;
}

/** The colours and visibility keys of one store revision. */
interface SliceCache {
  readonly store: ReadonlyRecordsStore<ValueRecord>;
  readonly revision: number;
  /** The theme palette the colours were resolved against. */
  readonly palette: readonly string[];
  readonly keys: readonly string[];
  readonly colors: readonly string[];
}

/** Whether a store holds `{ label, value }` records: a records store whose items have `value`. */
function isValueRecords(series: SeriesState): series is PieSeries {
  const { store } = series;
  return store.kind === 'records' && (store.length === 0 || 'value' in store.items[0]);
}

/**
 * Each slice's visibility key: its label and how many slices before it share the label. A hidden
 * slice stays hidden when the records are replaced with new values, and two slices with one label
 * are toggled independently.
 */
function sliceKeys(items: readonly ValueRecord[]): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const occurrence = seen.get(item.label) ?? 0;
    seen.set(item.label, occurrence + 1);
    return `${occurrence}:${item.label}`;
  });
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function installPieChart(ctx: PluginContext, initialOptions: PieChartOptions): ChartTypePluginInstance<undefined, PieChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedPieChartOptions = resolvePieChartOptions(initialOptions, subject);

  const renderer = createSvgArcRenderer(ctx.svgGroup, { className: 'pie-slices' });
  /** The visibility keys of the slices the end user hid through the legend. */
  const hidden = new Set<string>();
  let cache: SliceCache | undefined;
  let drawn: DrawnPie | undefined;
  /** The extra series last reported, so the same misconfiguration is reported once. */
  let reportedExtra = '';

  /**
   * The series the pie draws: the first it's assigned that holds `{ label, value }` records. A pie
   * draws one series (FR 2); the others are reported once as `INVALID_DATA` and left undrawn.
   */
  const pieSeries = (): PieSeries | undefined => {
    const candidates = ctx.drawnSeries().filter(isValueRecords);
    const extra = candidates.slice(1).map((series) => JSON.stringify(series.id)).join(', ');
    if (extra !== reportedExtra) {
      reportedExtra = extra;
      if (extra !== '') {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: a pie chart draws one series. It draws ${describeSeries(candidates[0].id)} and ignores ${extra}. Restrict it with its series option, or remove the other series.`,
          ),
        );
      }
    }
    return candidates[0];
  };

  /**
   * The slices' keys and colours for the series' current records, recomputed only when the store,
   * its revision or the theme's palette changes. A record's own colour wins over the palette's
   * colour for its position, which repeats when there are more slices than colours (FEAT-008).
   */
  const slicesOf = (series: PieSeries): SliceCache => {
    const { store } = series;
    const { palette } = ctx.theme;
    if (cache !== undefined && cache.store === store && cache.revision === store.revision && cache.palette === palette) {
      return cache;
    }
    const replaced = cache === undefined || cache.store !== store || cache.revision !== store.revision;
    const { items } = store;
    const keys = sliceKeys(items);
    let invalidColor = -1;
    const colors = items.map((item, index) => {
      if (item.color !== undefined) {
        // Parsed once per revision, not per frame: parsing may make the browser compute styles.
        if (ctx.parseColor(item.color) !== undefined) return item.color;
        if (invalidColor < 0) invalidColor = index;
      }
      return palette.length > 0 ? palette[index % palette.length] : series.color;
    });
    if (replaced) {
      // Hidden slices whose records are gone are forgotten, so a later dataset starts fully shown.
      const present = new Set(keys);
      for (const key of hidden) if (!present.has(key)) hidden.delete(key);
      if (process.env.NODE_ENV !== 'production' && invalidColor >= 0) {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: ${describeSeries(series.id)}: the record at index ${invalidColor} has a "color" that isn't a CSS colour; the palette's colour is used instead.`,
          ),
        );
      }
    }
    cache = { store, revision: store.revision, palette, keys, colors };
    return cache;
  };

  ctx.on('frame', () => {
    const series = pieSeries();
    const { width, height } = ctx.layout.plotArea;
    if (series === undefined || !series.visible || !(width > 0 && height > 0)) {
      drawn = undefined;
      renderer.clear();
      return;
    }
    const { keys, colors } = slicesOf(series);
    const { items } = series.store;
    const layout = layoutPie(
      items.map((item) => item.value),
      (index) => !hidden.has(keys[index]),
      options.padAngle,
    );

    // The polar radius scale runs from the plot area's centre to the largest circle that fits in
    // it (FEAT-006 FR 3), so the pie is centred and fits the smaller dimension, and follows resizes.
    const scales = ctx.viewport.scales;
    const range = scales.coordinateSystem === 'polar' ? scales.radius.range() : [0, Math.min(width, height) / 2];
    const outerRadius = Math.abs(range[1] - range[0]);
    const innerRadius = outerRadius * options.innerRadius;
    const centerX = width / 2;
    const centerY = height / 2;
    drawn = { seriesId: series.id, items, colors, layout, centerX, centerY, innerRadius, outerRadius };

    const arcs: SvgArc[] = [];
    for (const slice of layout.slices) {
      if (!slice.drawn) continue;
      arcs.push({
        key: String(slice.index),
        startAngle: slice.startAngle,
        endAngle: slice.endAngle,
        padAngle: slice.padAngle,
        color: colors[slice.index],
      });
    }
    const { left, top } = ctx.layout.plotArea;
    renderer.draw(arcs, {
      centerX: left + centerX,
      centerY: top + centerY,
      innerRadius,
      outerRadius,
      cornerRadius: options.cornerRadius,
    });
  });

  // Records replaced, series added or removed, a series renamed, recoloured or hidden: the legend
  // lists slices again. Each of these schedules a frame, which re-lays out the pie (FR 9).
  ctx.on('data', () => ctx.notifyLegendItemsChanged());
  // Palette colours follow refreshTheme(); the chart has requested the frame that redraws them.
  ctx.on('theme', () => ctx.notifyLegendItemsChanged());

  return {
    update(next) {
      const resolved = resolvePieChartOptions(next, subject);
      const previous = options;
      options = resolved;
      if (!sameRestriction(previous.series, resolved.series)) ctx.notifyLegendItemsChanged();
      if (
        !sameRestriction(previous.series, resolved.series) ||
        previous.innerRadius !== resolved.innerRadius ||
        previous.padAngle !== resolved.padAngle ||
        previous.cornerRadius !== resolved.cornerRadius
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      renderer.dispose();
      hidden.clear();
      cache = undefined;
      drawn = undefined;
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const pie = drawn;
      if (pie === undefined || pie.layout.total <= 0) return [];
      // The geometry of the last frame, so hover always matches what's on screen.
      const dx = pointer.x - pie.centerX;
      const dy = pointer.y - pie.centerY;
      const distanceFromCentre = Math.hypot(dx, dy);
      // Outside the pie, or in the donut's hole: no hit (FR 7).
      if (!(distanceFromCentre <= pie.outerRadius) || distanceFromCentre < pie.innerRadius) return [];
      // Clockwise from 12 o'clock, as d3-shape measures angles; screen y grows downwards.
      const slice = pieSliceAt(pie.layout, Math.atan2(dx, -dy));
      if (slice === undefined) return [];

      const item = pie.items[slice.index];
      const middle = (slice.startAngle + slice.endAngle) / 2;
      const radius = (pie.innerRadius + pie.outerRadius) / 2;
      const position = { x: pie.centerX + Math.sin(middle) * radius, y: pie.centerY - Math.cos(middle) * radius };
      return [
        {
          seriesId: pie.seriesId,
          index: slice.index,
          // Multiplied before dividing, so 30 of 100 is exactly 30.
          values: { value: item.value, percent: (slice.value * 100) / pie.layout.total },
          position,
          distance: Math.hypot(pointer.x - position.x, pointer.y - position.y),
          // Rendered as text by consumers, never as HTML (Architecture §11).
          label: item.label,
          color: pie.colors[slice.index],
        },
      ];
    },

    legendItems(): readonly LegendItem[] {
      const series = pieSeries();
      if (series === undefined) return [];
      const { keys, colors } = slicesOf(series);
      // One item per record, those that draw no slice included (FEAT-028 §20, decided).
      return series.store.items.map((item, index) => {
        const key = keys[index];
        return {
          id: `slice:${index}`,
          label: item.label,
          color: colors[index],
          visible: series.visible && !hidden.has(key),
          toggle: () => {
            const current = ctx.getSeries(series.id);
            if (current === undefined) return;
            if (current.visible && !hidden.has(key)) {
              hidden.add(key);
            } else {
              // Showing a slice of a hidden series shows the series too, so the slice appears.
              hidden.delete(key);
              if (!current.visible) ctx.series(series.id).setStyle({ visible: true });
            }
            ctx.notifyLegendItemsChanged();
            ctx.requestUpdate();
          },
        };
      });
    },
  };
}

/**
 * The pie chart: a polar chart-type plugin that draws the shares of a whole as the slices of a pie,
 * or of a donut with {@link PieChartOptions.innerRadius}, from one series of `{ label, value }`
 * records (FEAT-028). It draws SVG only: it never asks for the GPU, so a chart whose plugins are
 * all SVG or HTML, such as `pieChart`, `chartTooltip` and `chartLegend`, creates no canvas and no
 * WebGL context, and doesn't count against the browser's limit on live contexts.
 *
 * **Data.** It draws the first series holding a records store of `{ label, value }` items, or the
 * first of those listed in {@link PieChartOptions.series}. Create the store with
 * `createRecordsStore`. Each item is a slice, in the records' order, clockwise from 12 o'clock; the
 * order is never sorted and the start never moves. A slice's angle is its value's share of the
 * total of the visible slices. A pie draws one series: other series it accepts are ignored, and
 * reported once through the chart's `error` event as `INVALID_DATA`.
 *
 * **Values that aren't shares.** A value of 0, a negative value, `NaN` or ±`Infinity` gives a
 * slice of no width: it's listed in the legend, never hit on hover, and counts as 0 in the total.
 * No error is reported. When every value is like that, every slice is hidden, or there are no
 * records, nothing is drawn, nothing is reported, and hovering shows nothing.
 *
 * **Placement.** The pie is centred in the plot area, and its radius is that of the largest circle
 * that fits in it: the polar radius scale's range. It refits when the chart is resized, and stays
 * circular. There's no zoom or pan.
 *
 * **Colour.** Slices take the theme's categorical palette (`--chartgl-palette`) by position,
 * repeating when there are more slices than colours, and follow it through `refreshTheme()`. A
 * record's own `color` wins; one that isn't a CSS colour falls back to the palette, which
 * development builds report as `INVALID_DATA`. Colours are set through CSSOM.
 *
 * **Hover.** `hitTest` finds the slice under the pointer by its angle and distance from the centre.
 * A hit has the record's `index`, `values` `{ value, percent }`, where `percent` is the slice's
 * share of the visible total from 0 to 100, the record's `label` and the slice's colour, and its
 * position is the middle of the slice. The pointer in a donut's hole or outside the pie hits
 * nothing. Hover goes by angle and distance only, so a gap from {@link PieChartOptions.padAngle}
 * or a corner rounded off by {@link PieChartOptions.cornerRadius} counts as part of its slice.
 * With `chartTooltip`, the row shows the label and the value; to show the percentage too, read it
 * in a `valueFormat`, as the example below does.
 *
 * **Legend.** `legendItems` lists one item per record, with its label and colour. Toggling an item
 * hides or shows its slice: the other slices re-lay out to fill the circle, and percentages are
 * recomputed over what's visible. Hiding a slice is the chart's own state and never changes your
 * records. A hidden slice stays hidden when the records are replaced, as long as a record with
 * the same label is there; slices are told apart by their label and, when labels repeat, by their
 * order among slices with that label. Hiding the whole series, with `setStyle({ visible: false })`,
 * shows every item as hidden; showing an item then shows the series again.
 *
 * **Replacing the records.** Pass a new records store in the `series` prop or call
 * `handle.series(id).replace(store)`; the slices are laid out again on the next frame. After
 * calling a store's own `replace(items)`, call `handle.update()`.
 *
 * **Polar only.** The chart becomes polar, so it takes no other chart-type plugin
 * (`COORDINATE_CONFLICT`), and Cartesian-only plugins such as `chartZoom`, `chartPan`,
 * `chartTicks`, `chartGrid` and `chartLabel` are rejected (`UNSUPPORTED_COORDINATES`): development
 * builds throw, production builds skip them and report the error. Slice labels aren't drawn on the
 * pie; they show in the legend and the tooltip, as text, never as HTML. Removing the plugin removes
 * every element it created. It does nothing until a chart installs it.
 *
 * @param options - See {@link PieChartOptions}. Invalid options throw `ChartGLError('INVALID_DATA')`
 *   when the plugin is installed or updated: development builds rethrow it, production builds
 *   report it.
 * @returns The plugin definition, named `'pieChart'` unless {@link PieChartOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * const shares = createRecordsStore([
 *   { label: 'A', value: 50 },
 *   { label: 'B', value: 30 },
 *   { label: 'C', value: 20, color: '#e4572e' },
 * ]);
 *
 * <ChartGL
 *   plugins={[
 *     pieChart({ innerRadius: 0.6 }),
 *     chartTooltip({ valueFormat: (value, { hit }) => `${value} (${Math.round(hit.values.percent)}%)` }),
 *     chartLegend(),
 *   ]}
 *   series={[{ id: 'shares', name: 'Shares', data: shares }]}
 * />
 * ```
 */
export function pieChart<const TName extends string = 'pieChart'>(
  options: PieChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, PieChartOptions<TName>> {
  return {
    name: options.name ?? ('pieChart' as TName),
    type: 'pieChart',
    kind: 'chart-type',
    supportedCoordinates: ['polar'],
    options,
    series: options.series,
    accepts: isValueRecords,
    install: (ctx, installOptions) => installPieChart(ctx, installOptions),
  };
}
