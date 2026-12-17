'use client';

import { ChartGL, chartLegend, chartTicks, chartTooltip, stackedAreaChart } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const POINTS = 500;

/**
 * `POINTS` positive values that wander around `level`, from a fixed seed, so the page shows the
 * same data on every visit.
 */
function wander(seed: number, level: number): Float32Array {
  let state = seed;
  // mulberry32: a tiny seeded generator, good enough for demo data.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const values = new Float32Array(POINTS);
  let value = level;
  for (let index = 0; index < POINTS; index++) {
    value = Math.max(1, value + (random() - 0.5) * level * 0.2 + (level - value) * 0.05);
    values[index] = value;
  }
  return values;
}

// Every layer shares this one x array. Typed arrays are adopted by reference, so the three series
// hold the same array and it costs no copy. Never write to it afterwards.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);

// Layers stack in series order: the first series is at the bottom.
const SERIES: SeriesDefinition[] = [
  { id: 'web', name: 'Web', data: { x: X, y: wander(1, 40) } },
  { id: 'mobile', name: 'Mobile', data: { x: X, y: wander(2, 25) } },
  { id: 'api', name: 'API', data: { x: X, y: wander(3, 15) } },
];

// Each hit carries the layer's own value (`y`) and its stacked upper bound (`upper`): the running
// total up to and including that layer. The top row's running total is the whole stack's.
const formatValue = (value: number, { hit, defaultLabel }: TooltipValueFormatContext) => {
  const upper = hit.values.upper;
  return upper === undefined ? defaultLabel : `${defaultLabel} (running total ${upper.toLocaleString()})`;
};

export function StackedAreaChartMinimal() {
  return (
    <ChartGL
      className="h-72 w-full"
      accessibleName="Stacked area chart of requests from three channels over 500 steps. Hover to read each channel's value and the running total; use the legend to show or hide each channel."
      plugins={[stackedAreaChart(), chartTicks(), chartTooltip({ valueFormat: formatValue }), chartLegend()]}
      series={SERIES}
    />
  );
}
