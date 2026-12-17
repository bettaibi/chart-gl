'use client';

import { ChartGL, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 2_000;

// Typed arrays are adopted by reference: the chart keeps these very arrays, so never write to
// them afterwards. Module constants also keep their identity across renders, so the series prop
// never changes and the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index / 100);
const SERIES: SeriesDefinition[] = [
  { id: 'sine', name: 'sin(x)', data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x)) } },
  { id: 'damped', name: 'Damped cosine', data: { x: X, y: Float32Array.from(X, (x) => Math.cos(x * 2) * Math.exp(-x / 10)) } },
];

export function LineChartMinimal() {
  return (
    <ChartGL
      className="h-64 w-full"
      accessibleName="Line chart of a sine and a damped cosine"
      plugins={[lineChart()]}
      series={SERIES}
    />
  );
}
