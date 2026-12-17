'use client';

import { areaChart, ChartGL, chartLegend, chartTicks, chartTooltip } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 1_000;

/**
 * A random walk of `POINTS` values that stays above 0, from a fixed seed, so the page shows the
 * same data on every visit.
 */
function randomWalk(seed: number, start: number): Float32Array {
  let state = seed;
  // mulberry32: a tiny seeded generator, good enough for demo data.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const values = new Float32Array(POINTS);
  let value = start;
  for (let index = 0; index < POINTS; index++) {
    value = Math.abs(value + (random() - 0.5) * 2);
    values[index] = value;
  }
  return values;
}

// Typed arrays are adopted by reference: the chart keeps these very arrays, so never write to
// them afterwards. Module constants also keep their identity across renders, so the data is
// uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  { id: 'east', name: 'East region', data: { x: X, y: randomWalk(1, 30) } },
  { id: 'west', name: 'West region', data: { x: X, y: randomWalk(2, 20) } },
  { id: 'north', name: 'North region', data: { x: X, y: randomWalk(3, 10) } },
];

export function AreaChartMinimal() {
  return (
    <ChartGL
      className="h-72 w-full"
      accessibleName="Area chart of three random walks over 1,000 steps. Hover to read the values; use the legend to show or hide each series."
      plugins={[areaChart(), chartTicks(), chartTooltip(), chartLegend()]}
      series={SERIES}
    />
  );
}
