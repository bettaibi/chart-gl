'use client';

import { barChart, ChartGL, chartGrid, chartLegend, chartTicks, chartTooltip } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Every series shares this x array: one category index per month. Typed arrays are adopted by
// reference, so sharing it costs no copy. Never write to it afterwards.
const X = Float64Array.from(MONTHS, (_, index) => index);

const REVENUE = Float32Array.from([42, 45, 51, 48, 55, 61, 58, 63, 57, 66, 72, 80]);
const COSTS = Float32Array.from([47, 44, 46, 50, 49, 52, 60, 55, 59, 58, 61, 64]);
// Profit is negative in the months where costs beat revenue: those bars extend below zero.
const PROFIT = REVENUE.map((revenue, index) => revenue - COSTS[index]);

// Bars of one month are grouped side by side, in series order.
const SERIES: SeriesDefinition[] = [
  { id: 'revenue', name: 'Revenue', data: { x: X, y: REVENUE } },
  { id: 'costs', name: 'Costs', data: { x: X, y: COSTS } },
  { id: 'profit', name: 'Profit', data: { x: X, y: PROFIT } },
];

export function BarChartGrouped() {
  return (
    <ChartGL
      className="h-80 w-full"
      accessibleName="Grouped bar chart of monthly revenue, costs and profit over a year. Hover a month to read its three values; use the legend to show or hide each series."
      plugins={[
        barChart({ categories: MONTHS }),
        chartGrid({ showVertical: false, zeroLine: true }),
        chartTicks(),
        chartTooltip(),
        chartLegend(),
      ]}
      series={SERIES}
    />
  );
}
