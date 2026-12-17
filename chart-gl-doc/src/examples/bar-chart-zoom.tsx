'use client';

import { useRef } from 'react';

import { barChart, ChartGL, chartPan, chartTicks, chartTooltip, chartZoom } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const COUNT = 100_000;

// Category labels from a function: nothing is built per category, and only the labels in view are
// ever asked for. Indices outside the data have no label.
const runLabel = (index: number) => (index >= 0 && index < COUNT ? `Run ${index + 1}` : undefined);

/** One value per category: a slow wave with some noise on top, from a fixed seed. */
function values(): Float32Array {
  let state = 11;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const result = new Float32Array(COUNT);
  for (let index = 0; index < COUNT; index++) {
    result[index] = 50 + 30 * Math.sin(index / 4_000) + random() * 20;
  }
  return result;
}

const SERIES: SeriesDefinition[] = [
  { id: 'score', name: 'Score', data: { x: Float64Array.from({ length: COUNT }, (_, index) => index), y: values() } },
];

// Zoom and pan along the category axis only, so the bars keep their 0 baseline in view.
const PLUGINS = [
  barChart({ categories: runLabel }),
  chartTicks(),
  chartTooltip(),
  chartZoom({ y: false }),
  chartPan({ y: false }),
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function BarChartZoom() {
  const chartRef = useRef<ChartGLHandle>(null);

  const handleZoomClick = () => {
    const viewport = chartRef.current?.viewport;
    if (viewport === undefined || viewport.state.coordinateSystem !== 'cartesian') return;
    // 20 categories around the centre of the view: category i's band is [i - 0.5, i + 0.5].
    const [lower, upper] = viewport.state.x.domain;
    const centre = Math.round((lower + upper) / 2);
    viewport.request({ x: [centre - 10.5, centre + 9.5] });
  };

  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-72 w-full"
        accessibleName="Bar chart of scores for 100,000 runs. Scroll to zoom along the runs, drag to pan, and hover a bar to read its run and score."
        plugins={PLUGINS}
        series={SERIES}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={handleZoomClick} className={BUTTON_CLASS}>
          Zoom to 20 runs
        </button>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset
        </button>
      </div>
    </div>
  );
}
