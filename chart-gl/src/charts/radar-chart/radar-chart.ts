// The radar chart (FEAT-029): a polar chart-type plugin that compares series across a shared set
// of dimensions. Each dimension is a spoke and each series a filled polygon through its values on
// the spokes, drawn in SVG by the svg-radial renderer with its own spokes, rings and labels, since
// Cartesian ticks and grid don't apply. It never asks for the GPU and holds no WebGL context
// (AD-007). Hover is geometry over a few vertices (Architecture §12). New code: time-chart has no
// radar chart.
//
// The radial scale is the viewport's radius scale (AD-005): the radar contributes the radius
// extent `[0, maximum]` and reads back the committed domain, so a host can read it, or fix it,
// through the viewport like any other axis.
import { scaleLinear, type ScaleLinear } from 'd3-scale';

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
import { createSvgRadialRenderer, type SvgRadialRingLabel } from '../../renderers/svg-radial/index.js';
import {
  matchRadarSeries,
  radarAngles,
  radarLabelKeys,
  radarMaximum,
  radarRingValues,
  type RadarSeriesValues,
} from '../../transforms/radar-layout.js';
import {
  resolveRadarChartOptions,
  sameRadarOptions,
  sameRestriction,
  type RadarChartOptions,
  type ResolvedRadarChartOptions,
} from './radar-chart-options.js';

/** A series the radar can draw: one holding a `{ label, value }` records store. */
type RadarSeries = Omit<SeriesState, 'store'> & { readonly store: ReadonlyRecordsStore<ValueRecord> };

/** One series matched to the dimensions. */
interface RadarEntry {
  readonly series: RadarSeries;
  readonly values: RadarSeriesValues;
}

/** The dimensions, from the first series, and every series the radar draws, hidden ones included. */
interface RadarModel {
  readonly labels: readonly string[];
  readonly entries: readonly RadarEntry[];
}

/** A visible series as the last frame drew it. */
interface DrawnEntry extends RadarEntry {
  /**
   * The records the frame matched, kept so hover reads the values drawn even when the store is
   * replaced before the next frame.
   */
  readonly items: readonly ValueRecord[];
  /** Per dimension, the vertex's distance from the centre as a fraction of the radius. */
  readonly fractions: readonly number[];
}

/** What the radar drew in its last frame, which `hitTest` reads so hover matches the picture. */
interface DrawnRadar {
  readonly labels: readonly string[];
  readonly angles: readonly number[];
  readonly entries: readonly DrawnEntry[];
  /** The centre, in plot-area pixels. */
  readonly centerX: number;
  readonly centerY: number;
  /** The outermost ring's radius, in pixels. */
  readonly radius: number;
}

/** Whether a store holds `{ label, value }` records: a records store whose items have `value`. */
function isValueRecords(series: SeriesState): series is RadarSeries {
  const { store } = series;
  return store.kind === 'records' && (store.length === 0 || 'value' in store.items[0]);
}

/** A ring's label without a formatter: the browser's locale number format, as the tooltip's. */
function defaultRingLabel(value: number): string {
  return value.toLocaleString();
}

function installRadarChart(
  ctx: PluginContext,
  initialOptions: RadarChartOptions,
): ChartTypePluginInstance<undefined, RadarChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedRadarChartOptions = resolveRadarChartOptions(initialOptions, subject);

  const renderer = createSvgRadialRenderer(ctx.svgGroup, { className: 'radar' });
  let drawn: DrawnRadar | undefined;
  /** Whether the ring label formatter threw at its last call: reported once per run of failures. */
  let formatFailing = false;

  /**
   * The dimensions and the series matched to them. The first series the radar draws gives the
   * dimensions, even while hidden, so hiding it doesn't move the spokes (FR 2). Recomputed when
   * asked: a radar has a few series of a few dimensions.
   */
  const model = (): RadarModel | undefined => {
    const all = ctx.drawnSeries().filter(isValueRecords);
    if (all.length === 0) return undefined;
    const labels = all[0].store.items.map((item) => item.label);
    const keys = radarLabelKeys(labels);
    return { labels, entries: all.map((series) => ({ series, values: matchRadarSeries(keys, series.store.items) })) };
  };

  // The radius extent: 0 to the maximum over the visible series, or the fixed maximum (FR 5).
  // With no dimensions there's nothing to scale, and the viewport keeps its domain.
  ctx.viewport.contributeExtent(() => {
    const radar = model();
    if (radar === undefined || radar.labels.length === 0) return undefined;
    const visible = radar.entries.filter((entry) => entry.series.visible).map((entry) => entry.values);
    return { radius: [0, radarMaximum(visible, options.max)] };
  });

  /**
   * The radial scale, from the radius domain to a fraction of the radius: a copy of the viewport's
   * d3 scale, clamped so values outside the domain stay between the centre and the outermost ring.
   * A domain that isn't finite and increasing falls back to `[0, 1]`.
   */
  const radialScale = (): ScaleLinear<number, number> => {
    const scales = ctx.viewport.scales;
    const scale = scales.coordinateSystem === 'polar' ? scales.radius.copy() : scaleLinear();
    const [lower, upper] = scale.domain().map(Number);
    if (!(Number.isFinite(lower) && Number.isFinite(upper) && upper > lower)) scale.domain([0, 1]);
    return scale.range([0, 1]).clamp(true);
  };

  /** The ring labels, through the formatter when there is one; the defaults while it throws. */
  const ringLabelsOf = (values: readonly number[], scale: ScaleLinear<number, number>): SvgRadialRingLabel[] => {
    if (!options.ringLabels) return [];
    const format = options.ringLabelFormat;
    let texts = values.map(defaultRingLabel);
    if (format !== undefined) {
      try {
        texts = values.map((value) => String(format(value)));
        formatFailing = false;
      } catch (error) {
        if (!formatFailing) {
          formatFailing = true;
          ctx.reportError(
            new ChartGLError('PLUGIN_FAILED', `${subject}: the ring label formatter threw; the default labels are shown.`, {
              cause: error,
            }),
          );
        }
      }
    }
    return values.map((value, index) => ({ value: scale(value), text: texts[index] }));
  };

  ctx.on('frame', () => {
    const radar = model();
    const { plotArea } = ctx.layout;
    const { theme } = ctx;
    // No series, or a first series without records: the dimensions aren't known, so nothing is drawn.
    if (radar === undefined || radar.labels.length === 0 || !(plotArea.width > 0 && plotArea.height > 0)) {
      drawn = undefined;
      renderer.clear();
      return;
    }
    const scale = radialScale();
    const [lower, upper] = scale.domain();
    const ringValues = radarRingValues(lower, upper, options.ringCount);
    const angles = radarAngles(radar.labels.length);
    const fillOpacity = options.fillOpacity ?? theme.fillOpacity;
    const entries: DrawnEntry[] = radar.entries
      .filter((entry) => entry.series.visible)
      .map((entry) => ({
        ...entry,
        items: entry.series.store.items,
        fractions: entry.values.values.map((value) => scale(value)),
      }));

    const layout = renderer.draw({
      bounds: plotArea,
      angles,
      labels: radar.labels,
      rings: ringValues.map((value) => scale(value)),
      ringShape: options.ringShape,
      ringLabels: ringLabelsOf(ringValues, scale),
      polygons: entries.map((entry) => ({
        key: entry.series.id,
        values: entry.fractions,
        color: entry.series.color,
        fillOpacity,
      })),
      style: {
        gridColor: theme.gridColor,
        textColor: theme.textColor,
        fontSize: theme.fontSize,
        fontFamily: theme.fontFamily,
      },
    });
    drawn =
      layout === undefined
        ? undefined
        : {
            labels: radar.labels,
            angles,
            entries,
            centerX: layout.centerX - plotArea.left,
            centerY: layout.centerY - plotArea.top,
            radius: layout.radius,
          };
  });

  // Records replaced, series added, removed, renamed, recoloured or hidden: the legend lists
  // series again. Each of these schedules a frame, which matches and rescales the series (FR 10).
  ctx.on('data', () => ctx.notifyLegendItemsChanged());
  // Palette colours follow refreshTheme(); the chart has requested the frame that redraws them.
  ctx.on('theme', () => ctx.notifyLegendItemsChanged());

  return {
    update(next) {
      const resolved = resolveRadarChartOptions(next, subject);
      const previous = options;
      options = resolved;
      if (!sameRestriction(previous.series, resolved.series)) ctx.notifyLegendItemsChanged();
      if (!sameRadarOptions(previous, resolved)) ctx.requestUpdate();
    },

    dispose() {
      renderer.dispose();
      drawn = undefined;
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const radar = drawn;
      if (radar === undefined || !(radar.radius > 0)) return [];
      const { hitRadius } = options;
      // The nearest hoverable vertex within the hit radius, from the last frame's geometry. On a
      // tie, the later series wins: its polygon is drawn on top.
      let best: HitTestResult | undefined;
      for (const entry of radar.entries) {
        const { series, items, values, fractions } = entry;
        for (let dimension = 0; dimension < radar.angles.length; dimension++) {
          // Missing, negative and non-finite values sit at the centre but aren't hoverable (§20).
          if (!values.hoverable[dimension]) continue;
          const angle = radar.angles[dimension];
          const distanceFromCentre = fractions[dimension] * radar.radius;
          const position = {
            x: radar.centerX + Math.sin(angle) * distanceFromCentre,
            y: radar.centerY - Math.cos(angle) * distanceFromCentre,
          };
          const distance = Math.hypot(pointer.x - position.x, pointer.y - position.y);
          if (!(distance <= hitRadius) || (best !== undefined && distance > best.distance)) continue;
          const index = values.recordIndices[dimension];
          best = {
            seriesId: series.id,
            index,
            values: { value: items[index].value, dimension },
            position,
            distance,
            // The series and the dimension, which the tooltip shows in place of the series' name.
            // Rendered as text by consumers, never as HTML (Architecture §11).
            label: `${series.name} · ${radar.labels[dimension]}`,
          };
        }
      }
      return best === undefined ? [] : [best];
    },

    legendItems(): readonly LegendItem[] {
      return ctx
        .drawnSeries()
        .filter(isValueRecords)
        .map((series) => ({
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
 * The radar chart: a polar chart-type plugin that compares several series across a shared set of
 * dimensions, such as model runs across evaluation metrics (FEAT-029). Each dimension is a spoke,
 * evenly spaced clockwise from 12 o'clock, and each series a closed polygon through its values on
 * the spokes, filled and outlined in the series colour. It draws SVG only: it never asks for the
 * GPU, so a chart whose plugins are all SVG or HTML, such as `radarChart`, `chartTooltip` and
 * `chartLegend`, creates no canvas and no WebGL context.
 *
 * **Data.** It draws every series holding a records store of `{ label, value }` items, or those
 * listed in {@link RadarChartOptions.series}: one record per dimension. Create the stores with
 * `createRecordsStore`. The first of those series gives the dimensions, their labels and their
 * order, even while it's hidden. Every other series is matched to them by label, whatever its own
 * order; when a label repeats, the n-th record with that label matches the n-th dimension with it.
 * Records whose label the first series doesn't have are ignored.
 *
 * **Values that can't be drawn.** A dimension a series has no record for, and a negative value,
 * `NaN` or ±`Infinity`, puts that series' vertex at the centre, as 0. That vertex is never hit on
 * hover. No error is reported. A value of 0 is a value: its vertex is at the centre and can be
 * hovered.
 *
 * **Radial scale.** One scale is shared by every dimension: it runs from 0 at the centre to the
 * largest value across the visible series on the outermost ring, so a vertex at the maximum lies on
 * it. When no visible value is above 0, the maximum is 1. {@link RadarChartOptions.max} fixes it.
 * The scale is the chart's polar radius axis: the radar contributes `[0, maximum]` to it, and reads
 * the domain back, so `handle.viewport.state.radius.domain` reports it. A `viewport` option or
 * request that fixes the radius domain overrides the radar's; values outside the domain are drawn
 * at the centre or on the outermost ring. Rings sit at d3's ticks of the scale, about
 * {@link RadarChartOptions.ringCount} of them, plus one on the maximum, and are labelled with
 * their values along the 12 o'clock spoke ({@link RadarChartOptions.ringLabels}).
 *
 * **Placement.** The radar is centred in the plot area. Its radius is the largest that keeps every
 * dimension label inside the plot area, up to half its smaller side, so it stays circular and
 * refits when the chart is resized. It never shrinks below a quarter of that: labels too long to
 * fit beside a radar that size overflow the plot area, and aren't shortened. There's no zoom or
 * pan, and with many dimensions labels may overlap.
 *
 * **Fewer than three dimensions.** Two dimensions draw each polygon as a line through the centre,
 * one dimension as a dot on the top spoke, and the rings as circles. Nothing is reported.
 *
 * **Colour.** Polygons take the series colour, which defaults to the theme's categorical palette
 * (`--chartgl-palette`) by series order; the fill is at {@link RadarChartOptions.fillOpacity}, or
 * the theme's `--chartgl-fill-opacity`. Spokes and rings take `--chartgl-grid-color`, labels
 * `--chartgl-text-color`, `--chartgl-font-family` and `--chartgl-font-size`. They follow
 * `refreshTheme()`. Colours are set through CSSOM.
 *
 * **Hover.** `hitTest` returns the vertex nearest the pointer within
 * {@link RadarChartOptions.hitRadius}, across every visible series; on a tie, the series drawn on
 * top. A hit has `index`, the record's position in that series' store, `values`
 * `{ value, dimension }`, the record's value and the dimension's position among the spokes, the
 * vertex's position, and the `label` "series name · dimension label", which `chartTooltip` shows
 * with the value and the series colour.
 *
 * **Legend.** `legendItems` lists one item per series, with its name and colour. Toggling an item
 * hides or shows the series, through its visibility: your records never change. Without a fixed
 * maximum, the scale then rescales to the visible series.
 *
 * **Replacing the records.** Pass a new records store in the `series` prop or call
 * `handle.series(id).replace(store)`; the radar is matched and drawn again on the next frame.
 * After calling a store's own `replace(items)`, call `handle.update()`.
 *
 * **Polar only.** The chart becomes polar, so it takes no other chart-type plugin
 * (`COORDINATE_CONFLICT`), and Cartesian-only plugins such as `chartZoom`, `chartPan`,
 * `chartTicks`, `chartGrid` and `chartLabel` are rejected (`UNSUPPORTED_COORDINATES`): development
 * builds throw, production builds skip them and report the error. Dimension labels, series names
 * and ring labels are drawn as text, never as HTML. Removing the plugin removes every element it
 * created. It does nothing until a chart installs it.
 *
 * @param options - See {@link RadarChartOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'radarChart'` unless {@link RadarChartOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * const metrics = (values: number[]) =>
 *   createRecordsStore(['Accuracy', 'Recall', 'Precision', 'Robustness', 'Speed'].map((label, index) => ({ label, value: values[index] })));
 *
 * <ChartGL
 *   plugins={[radarChart({ max: 1 }), chartTooltip(), chartLegend()]}
 *   series={[
 *     { id: 'run-a', name: 'Run A', data: metrics([0.91, 0.84, 0.88, 0.62, 0.75]) },
 *     { id: 'run-b', name: 'Run B', data: metrics([0.86, 0.9, 0.81, 0.79, 0.58]) },
 *   ]}
 * />
 * ```
 */
export function radarChart<const TName extends string = 'radarChart'>(
  options: RadarChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, RadarChartOptions<TName>> {
  return {
    name: options.name ?? ('radarChart' as TName),
    type: 'radarChart',
    kind: 'chart-type',
    supportedCoordinates: ['polar'],
    options,
    series: options.series,
    accepts: isValueRecords,
    install: (ctx, installOptions) => installRadarChart(ctx, installOptions),
  };
}
