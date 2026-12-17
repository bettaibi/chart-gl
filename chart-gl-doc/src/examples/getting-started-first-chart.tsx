'use client';

import { ChartGL, chartGrid, chartPan, chartTicks, chartTooltip, chartZoom, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 100_000;

// A random walk and a smoothed copy of it, generated in the browser. Typed arrays are adopted by
// reference: the chart keeps these very arrays, so never write to them afterwards.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const WALK = new Float32Array(POINTS);
const TREND = new Float32Array(POINTS);
for (let index = 1, value = 0, smooth = 0; index < POINTS; index++) {
  value += Math.random() - 0.5;
  smooth += (value - smooth) * 0.01;
  WALK[index] = value;
  TREND[index] = smooth;
}

// Defined once, outside the component, so the data is uploaded once.
const SERIES: SeriesDefinition[] = [
  { id: 'walk', name: 'Random walk', data: { x: X, y: WALK } },
  { id: 'trend', name: 'Trend', data: { x: X, y: TREND } },
];

export function GettingStartedFirstChart() {
  return (
    <ChartGL
      // The chart fills its host element: give it a height.
      style={{ height: 320 }}
      accessibleName="A random walk of 100,000 points and its trend"
      plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom(), chartPan(), chartTooltip()]}
      series={SERIES}
    />
  );
}
