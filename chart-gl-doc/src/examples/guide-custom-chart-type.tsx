'use client';

import { useRef } from 'react';

import {
  ChartGL,
  chartGrid,
  chartLegend,
  chartSelect,
  chartTicks,
  chartTooltip,
  createGlLineRenderer,
  glLineView,
} from 'chart-gl';

import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  ColumnsPendingChanges,
  GlLine,
  HitTestResult,
  LegendItem,
  PluginContext,
  PointSelection,
  ReadonlyColumnsStore,
  Rgba,
  SelectEvent,
  SelectionRegion,
  SeriesDefinition,
  SeriesState,
} from 'chart-gl';

// --- The chart type ---------------------------------------------------------------------------

/** The y columns a band series holds: its mean, then its low and high bounds. */
const MEAN = 0;
const LOW = 1;
const HIGH = 2;

/** The index of the first x at or after `target` in an ascending x column, by binary search: O(log n). */
function lowerBound(x: Float64Array, target: number): number {
  let low = 0;
  let high = x.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (x[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The index of the point nearest `target` in an ascending x column. */
function nearestIndex(x: Float64Array, target: number): number {
  const low = lowerBound(x, target);
  if (low === x.length) return low - 1;
  return low > 0 && target - x[low - 1] <= x[low] - target ? low - 1 : low;
}

/** The region's x range: a box's own, or a lasso's bounding box. */
function xRangeOf(region: SelectionRegion): [number, number] {
  if (region.shape === 'box') return [region.xMin, region.xMax];
  let min = Infinity;
  let max = -Infinity;
  for (const point of region.points) {
    min = Math.min(min, point.x);
    max = Math.max(max, point.x);
  }
  return [min, max];
}

/** Whether (x, y) is inside the region: within a box, or inside a lasso by the even-odd rule. */
function contains(region: SelectionRegion, x: number, y: number): boolean {
  if (region.shape === 'box') return y >= region.yMin && y <= region.yMax && x >= region.xMin && x <= region.xMax;
  const { points } = region;
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const a = points[index];
    const b = points[previous];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** What the chart type keeps per series: one GPU line per column, and the parsed colour. */
interface BandLines {
  readonly lines: readonly [GlLine, GlLine, GlLine];
  colorSource: string;
  color: Rgba;
}

function installBandChart(ctx: PluginContext): ChartTypePluginInstance {
  // The same building block lineChart draws with: it uploads stores incrementally and rebuilds
  // itself after a lost WebGL context.
  const renderer = createGlLineRenderer(ctx.requestGpu(), { onError: (error) => ctx.reportError(error) });
  const bands = new Map<string, BandLines>();

  const isBand = (series: SeriesState): series is SeriesState & { store: ReadonlyColumnsStore } =>
    series.store.kind === 'columns' && series.store.y.length === 3;

  const release = (seriesId: string) => {
    bands.get(seriesId)?.lines.forEach((line) => line.dispose());
    bands.delete(seriesId);
  };

  ctx.on('frame', (frame) => {
    const drawn = ctx.drawnSeries().filter(isBand);
    for (const series of drawn) {
      let band = bands.get(series.id);
      const sync = frame.syncs.find((entry) => entry.series.id === series.id);
      const changes = sync?.store === series.store ? (sync.changes as ColumnsPendingChanges) : undefined;
      if (band === undefined) {
        const label = `series ${JSON.stringify(series.id)}`;
        band = {
          lines: [
            renderer.createLine({ label, yColumn: MEAN }),
            renderer.createLine({ label, yColumn: LOW }),
            renderer.createLine({ label, yColumn: HIGH }),
          ],
          colorSource: '',
          color: [0, 0, 0, 1],
        };
        bands.set(series.id, band);
        // A new line uploads the whole store.
        band.lines.forEach((line) => line.sync(series.store));
      } else if (sync !== undefined) {
        // Appends, prepends and trims upload only what changed.
        band.lines.forEach((line) => line.sync(series.store, changes));
      }
      // Parse the colour only when it changes, not every frame.
      if (band.colorSource !== series.color) {
        band.colorSource = series.color;
        band.color = ctx.parseColor(series.color) ?? [0, 0, 0, 1];
      }
    }

    const view = glLineView(ctx);
    if (view === undefined) return;
    for (const series of drawn) {
      const band = bands.get(series.id);
      if (!series.visible || band === undefined) continue;
      const [red, green, blue] = band.color;
      const faint: Rgba = [red, green, blue, 0.45];
      band.lines[LOW].draw(view, { color: faint, lineWidth: 1, lineType: 'line', stepLocation: 1 });
      band.lines[HIGH].draw(view, { color: faint, lineWidth: 1, lineType: 'line', stepLocation: 1 });
      band.lines[MEAN].draw(view, { color: band.color, lineWidth: 2, lineType: 'line', stepLocation: 1 });
    }
  });

  ctx.on('data', (signal) => {
    if (signal.type === 'data' && signal.kind === 'removed') release(signal.seriesId);
    // Added, removed, renamed, recoloured, shown or hidden: the legend must hear about it.
    if (signal.type === 'style' || signal.kind === 'added' || signal.kind === 'removed') ctx.notifyLegendItemsChanged();
  });

  return {
    dispose() {
      renderer.dispose();
    },

    // What the tooltip shows: the nearest point of each visible series, with its mean as `y`.
    hitTest(pointer): readonly HitTestResult[] {
      const state = ctx.viewport.state;
      const { width, height } = ctx.layout.plotArea;
      if (state.coordinateSystem !== 'cartesian' || width === 0 || height === 0) return [];
      const [left, right] = state.x.domain;
      const [bottom, top] = state.y.domain;
      const target = left + (pointer.x / width) * (right - left);
      const hits: HitTestResult[] = [];
      for (const series of ctx.drawnSeries().filter(isBand)) {
        if (!series.visible || series.store.length === 0) continue;
        const { x, y } = series.store;
        const index = nearestIndex(x, target);
        const mean = y[MEAN][index];
        const position = {
          x: ((x[index] - left) / (right - left)) * width,
          y: height - ((mean - bottom) / (top - bottom)) * height,
        };
        hits.push({
          seriesId: series.id,
          index,
          values: { x: x[index], y: mean, low: y[LOW][index], high: y[HIGH][index] },
          position,
          distance: Math.hypot(position.x - pointer.x, position.y - pointer.y),
        });
      }
      return hits;
    },

    // What chartSelect selects: the mean points inside the region, per visible series. Optional:
    // without it, chartSelect leaves this chart type out. Binary search narrows the scan to the
    // region's x range, so a narrow box over a million points visits only the points under it.
    hitTestRegion(region): PointSelection {
      const [xMin, xMax] = xRangeOf(region);
      const selection = new Map<string, Uint32Array>();
      for (const series of ctx.drawnSeries().filter(isBand)) {
        if (!series.visible) continue;
        const { x, y } = series.store;
        const inside: number[] = [];
        for (let index = lowerBound(x, xMin); index < x.length && x[index] <= xMax; index++) {
          const mean = y[MEAN][index];
          if (Number.isFinite(mean) && contains(region, x[index], mean)) inside.push(index);
        }
        // Ascending and without repeats, as the contract asks.
        selection.set(series.id, Uint32Array.from(inside));
      }
      return selection;
    },

    // What the legend lists: one toggle per series.
    legendItems(): readonly LegendItem[] {
      return ctx
        .drawnSeries()
        .filter(isBand)
        .map((series) => ({
          id: series.id,
          label: series.name,
          color: series.color,
          visible: series.visible,
          toggle: () => ctx.series(series.id).setStyle({ visible: !series.visible }),
        }));
    },
  };
}

/** A mean line with a faint low and high line either side, from a store with three y columns. */
function bandChart(): ChartTypePlugin<'bandChart'> {
  return {
    name: 'bandChart',
    type: 'bandChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    accepts: (series) => series.store.kind === 'columns' && series.store.y.length === 3,
    install: installBandChart,
  };
}

// --- Using it ---------------------------------------------------------------------------------

const STEPS = 1_000;

/** A run's mean loss with a spread around it: three y columns sharing one x column. */
function run(rate: number, noise: number) {
  const x = Float64Array.from({ length: STEPS }, (_, index) => index);
  const mean = Float32Array.from(x, (step) => 0.2 + 2 * Math.exp(-step / rate) + (Math.random() - 0.5) * noise);
  const spread = Float32Array.from(x, (step) => 0.05 + 0.4 * Math.exp(-step / (rate * 2)));
  return {
    x,
    y: [mean, Float32Array.from(mean, (value, index) => value - spread[index]), Float32Array.from(mean, (value, index) => value + spread[index])],
  };
}

const SERIES: SeriesDefinition[] = [
  { id: 'adam', name: 'Adam', data: run(120, 0.03) },
  { id: 'sgd', name: 'SGD', data: run(300, 0.03) },
];

/** One line per series: how many of its points the selection holds. */
function describeSelection(selection: PointSelection): string {
  const parts = SERIES.map((series) => `${series.name}: ${selection.get(series.id)?.length ?? 0} points`);
  return parts.join(' · ');
}

export function GuideCustomChartType() {
  const selectionRef = useRef<HTMLOutputElement>(null);

  // chartSelect's onSelect: written straight into the DOM, not into React state.
  const handleSelect = ({ selection }: SelectEvent) => {
    if (selectionRef.current !== null) selectionRef.current.textContent = describeSelection(selection);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Mean loss of two optimizers over 1,000 steps, with their spread. Hold Alt or Option and drag to select points."
        plugins={[
          chartGrid(),
          bandChart(),
          chartTicks(),
          // Built-in plugins, unchanged: they read the hitTest and legendItems contracts.
          chartTooltip({
            valueFormat: (value, { hit }) => `${value.toFixed(3)} (${hit.values.low.toFixed(3)}–${hit.values.high.toFixed(3)})`,
          }),
          chartLegend(),
          // Reads the optional hitTestRegion contract, on Alt (Option) + drag.
          chartSelect(),
        ]}
        series={SERIES}
        onSelect={handleSelect}
      />
      <p className="text-sm">
        Selected: <output ref={selectionRef} className="font-mono">nothing yet. Hold Alt (Option) and drag.</output>
      </p>
    </div>
  );
}
