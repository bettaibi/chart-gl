'use client';

import { ChartGL, chartGrid, chartLegend, chartTicks, chartTooltip, stackedBarChart } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const QUARTERS = ['Q1 2025', 'Q2 2025', 'Q3 2025', 'Q4 2025', 'Q1 2026', 'Q2 2026', 'Q3 2026', 'Q4 2026'];

// Every series shares this x array: one category index per quarter. Typed arrays are adopted by
// reference, so sharing it costs no copy. Never write to it afterwards.
const X = Float64Array.from(QUARTERS, (_, index) => index);

// Segments stack in series order: the first series is at the bottom of every bar.
const SERIES: SeriesDefinition[] = [
  { id: 'hardware', name: 'Hardware', data: { x: X, y: Float32Array.from([42, 38, 45, 51, 47, 44, 52, 58]) } },
  { id: 'software', name: 'Software', data: { x: X, y: Float32Array.from([25, 28, 30, 33, 35, 39, 41, 46]) } },
  { id: 'services', name: 'Services', data: { x: X, y: Float32Array.from([12, 14, 13, 17, 18, 21, 22, 25]) } },
];

// Each hit carries the series' own value (`y`) and its stacked upper bound (`upper`): the running
// total up to and including that series. The top row's running total is the whole bar's.
const formatValue = (value: number, { hit, defaultLabel }: TooltipValueFormatContext) => {
  const upper = hit.values.upper;
  return upper === undefined ? defaultLabel : `${defaultLabel} (running total ${upper.toLocaleString()})`;
};

export function StackedBarChartMinimal() {
  return (
    <ChartGL
      className="h-80 w-full"
      accessibleName="Stacked bar chart of quarterly revenue from hardware, software and services over two years. Hover a quarter to read each part and the running total; use the legend to show or hide each part."
      plugins={[
        stackedBarChart({ categories: QUARTERS }),
        chartGrid({ showVertical: false }),
        chartTicks(),
        chartTooltip({ valueFormat: formatValue }),
        chartLegend(),
      ]}
      series={SERIES}
    />
  );
}
