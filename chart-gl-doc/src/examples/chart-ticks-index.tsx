'use client';

import { useRef, useState } from 'react';

import { ChartGL, chartTicks } from 'chart-gl';

import type {
  ChartGLHandle,
  ChartTypePlugin,
  ChartTypePluginInstance,
  PluginContext,
  ReadonlyColumnsStore,
  SeriesDefinition,
} from 'chart-gl';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface CategoryBarsOptions {
  /** The label of category `i` is at `i`. */
  labels: readonly string[];
}

/**
 * A minimal chart-type plugin, for this example only: it draws one bar per category, in SVG, and
 * supplies the category labels that `chartTicks` shows. It answers no hit tests and lists no
 * legend items.
 */
function categoryBars(options: CategoryBarsOptions): ChartTypePlugin<'categoryBars', undefined, CategoryBarsOptions> {
  return {
    name: 'categoryBars',
    type: 'categoryBars',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    accepts: (series) => series.store.kind === 'columns',
    install: (ctx, installOptions) => installCategoryBars(ctx, installOptions),
  };
}

function installCategoryBars(
  ctx: PluginContext,
  options: CategoryBarsOptions,
): ChartTypePluginInstance<undefined, CategoryBarsOptions> {
  // Category i sits at x = i on an index axis, and chartTicks reads its label from here.
  ctx.viewport.setScaleType('x', 'index');
  ctx.viewport.setIndexLabels('x', options.labels);

  const path = ctx.svgGroup.ownerDocument.createElementNS(SVG_NS, 'path');
  ctx.svgGroup.append(path);

  const storeOf = (): ReadonlyColumnsStore | undefined => {
    const store = ctx.drawnSeries()[0]?.store;
    return store?.kind === 'columns' ? store : undefined;
  };

  // Bars run from 0 to each value; each category gets a slot from i - 0.5 to i + 0.5.
  ctx.viewport.contributeExtent(() => {
    const store = storeOf();
    if (store === undefined || store.length === 0) return undefined;
    let max = 0;
    for (let index = 0; index < store.length; index++) max = Math.max(max, store.y[0][index]);
    return { x: [-0.5, store.length - 0.5], y: [0, max] };
  });

  ctx.on('frame', () => {
    const store = storeOf();
    const scales = ctx.viewport.scales;
    if (store === undefined || scales.coordinateSystem !== 'cartesian') {
      path.removeAttribute('d');
      return;
    }
    const { left, width } = ctx.layout.plotArea;
    const [lower, upper] = scales.x.domain().map(Number);
    const first = Math.max(0, Math.ceil(lower - 0.5));
    const last = Math.min(store.length - 1, Math.floor(upper + 0.5));
    const clampX = (x: number) => Math.min(left + width, Math.max(left, x));
    const base = scales.y(0);
    // One path for every visible bar: a single node, however many categories there are.
    let d = '';
    for (let index = first; index <= last; index++) {
      const x0 = clampX(scales.x(index - 0.4));
      const x1 = clampX(scales.x(index + 0.4));
      d += `M${x0},${base}V${scales.y(store.y[0][index])}H${x1}V${base}Z`;
    }
    path.setAttribute('d', d);
    path.setAttribute('fill', ctx.theme.palette[0]);
  });

  return {
    update(next) {
      ctx.viewport.setIndexLabels('x', next.labels);
      ctx.requestUpdate();
    },
    hitTest: () => [],
    legendItems: () => [],
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SYLLABLES = ['the', 'ing', 'tion', 'al', 're', 'de', 'ver', 'ence', 'and', 'pro', 'con', 'ment', 'is', 'at'];
const TOKEN_COUNT = 4_096;
const TOKENS = Array.from(
  { length: TOKEN_COUNT },
  (_, index) => `${SYLLABLES[index % SYLLABLES.length]}${SYLLABLES[(index * 5 + 3) % SYLLABLES.length]}`,
);

function categorySeries(id: string, count: number, valueAt: (index: number) => number): SeriesDefinition {
  const x = Float64Array.from({ length: count }, (_, index) => index);
  return { id, name: id, data: { x, y: Float32Array.from(x, valueAt) } };
}

interface Dataset {
  label: string;
  labels: readonly string[];
  series: SeriesDefinition[];
}

// Module constants keep their identity across renders, so switching datasets is the only change.
const DATASETS: Record<'months' | 'tokens', Dataset> = {
  months: {
    label: '12 months',
    labels: MONTHS,
    series: [categorySeries('months', MONTHS.length, (index) => 20 + 15 * Math.sin(index / 2))],
  },
  tokens: {
    label: '4,096 tokens',
    labels: TOKENS,
    series: [categorySeries('tokens', TOKEN_COUNT, (index) => 1 + Math.abs(Math.sin(index * 0.37) * Math.cos(index * 0.011)))],
  },
};

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 aria-pressed:bg-blue-900';

export function ChartTicksIndex() {
  const chartRef = useRef<ChartGLHandle>(null);
  const [datasetKey, setDatasetKey] = useState<keyof typeof DATASETS>('months');
  const dataset = DATASETS[datasetKey];

  const handleDatasetClick = (key: keyof typeof DATASETS) => {
    setDatasetKey(key);
    chartRef.current?.viewport.reset();
  };

  /** Zooms the x axis around its centre: by half with a `factor` of 0.5, by double with 2. */
  const zoom = (factor: number) => {
    const viewport = chartRef.current?.viewport;
    if (viewport === undefined || viewport.state.coordinateSystem !== 'cartesian') return;
    const [lower, upper] = viewport.state.x.domain;
    const centre = (lower + upper) / 2;
    const half = Math.max(2, ((upper - lower) * factor) / 2);
    viewport.request({ x: [centre - half, centre + half] });
  };

  const handleZoomInClick = () => {
    zoom(0.5);
  };

  const handleZoomOutClick = () => {
    zoom(2);
  };

  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName={`Bar chart over ${dataset.label}, with category labels on the x axis`}
        plugins={[categoryBars({ labels: dataset.labels }), chartTicks()]}
        series={dataset.series}
      />
      <div className="flex flex-wrap gap-2">
        {(Object.keys(DATASETS) as (keyof typeof DATASETS)[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === datasetKey}
            onClick={() => handleDatasetClick(key)}
            className={BUTTON_CLASS}
          >
            {DATASETS[key].label}
          </button>
        ))}
        <button type="button" onClick={handleZoomInClick} className={BUTTON_CLASS}>
          Zoom in
        </button>
        <button type="button" onClick={handleZoomOutClick} className={BUTTON_CLASS}>
          Zoom out
        </button>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset
        </button>
      </div>
    </div>
  );
}
