'use client';

import { barChart, ChartGL, chartTicks, chartTooltip } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const STORE_COUNT = 16;

// Generated category labels. Category i's label is at index i.
const STORES = Array.from({ length: STORE_COUNT }, (_, index) => `Store ${index + 1}`);

/** `count` values from 20 to 100, from a fixed seed, so the page shows the same data on every visit. */
function sales(seed: number, count: number): Float32Array {
  let state = seed;
  // mulberry32: a tiny seeded generator, good enough for demo data.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return Float32Array.from({ length: count }, () => Math.round(20 + random() * 80));
}

// x is each value's category index: 0, 1, 2, … One value per category.
const SERIES: SeriesDefinition[] = [
  { id: 'sales', name: 'Sales', data: { x: Float64Array.from(STORES, (_, index) => index), y: sales(7, STORE_COUNT) } },
];

export function BarChartMinimal() {
  return (
    <ChartGL
      className="h-72 w-full"
      accessibleName="Bar chart of sales in 16 stores. Hover a bar to read the store's sales."
      plugins={[barChart({ categories: STORES }), chartTicks(), chartTooltip()]}
      series={SERIES}
    />
  );
}
