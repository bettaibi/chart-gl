'use client';

import { ChartGL, chartGrid, chartLegend, chartTicks, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const STEPS = 300;

const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  { id: 'adam', name: 'Adam', data: { x: X, y: Float32Array.from(X, (step) => 0.2 + 1.8 * Math.exp(-step / 40)) } },
  { id: 'sgd', name: 'SGD with momentum', data: { x: X, y: Float32Array.from(X, (step) => 0.3 + 1.7 * Math.exp(-step / 80)) } },
  { id: 'rmsprop', name: 'RMSprop', data: { x: X, y: Float32Array.from(X, (step) => 0.25 + 1.75 * Math.exp(-step / 60)) } },
];

// The theme's custom properties colour the panel and the focus ring; `::part()` rules restyle its
// elements beyond the theme. Both are written here as Tailwind arbitrary properties and variants,
// which compile to ordinary CSS on the chart's host element:
//   .chart { --chartgl-legend-background: #0f172a; … }
//   .chart::part(legend) { border-radius: 0.5rem; padding: 0.375rem; }
//   .chart::part(legend-item) { border-radius: 0.375rem; }
//   .chart::part(legend-label) { font-weight: 600; }
const THEMED =
  'h-64 w-full ' +
  '[--chartgl-legend-background:#0f172a] [--chartgl-legend-border-color:#334155] ' +
  '[--chartgl-legend-text-color:#f1f5f9] [--chartgl-focus-ring-color:#f59e0b] ' +
  '[&::part(legend)]:rounded-lg [&::part(legend)]:p-1.5 ' +
  '[&::part(legend-item)]:rounded-md [&::part(legend-label)]:font-semibold';

export function ChartLegendTheming() {
  return (
    <ChartGL
      className={THEMED}
      accessibleName="Loss by step for three optimizers. Use the legend to show or hide each one."
      plugins={[chartGrid(), lineChart(), chartTicks(), chartLegend()]}
      series={SERIES}
    />
  );
}
