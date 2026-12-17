'use client';

import { ChartGL, chartPan, chartTicks, chartTooltip, chartZoom, histogram } from 'chart-gl';

import type { Hit, SeriesDefinition } from 'chart-gl';

const COUNT = 1_000_000;

/** `count` normally distributed values (mean 0, standard deviation 1), from a fixed seed. */
function gaussian(seed: number, count: number): Float32Array {
  let state = seed;
  // mulberry32: a tiny seeded generator, good enough for demo data.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const values = new Float32Array(count);
  for (let index = 0; index < count; index++) {
    // Box-Muller: two uniform values give one normal value.
    values[index] = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  }
  return values;
}

// The values are the series' y column. The histogram ignores x, so it holds each value's index.
const VALUES = gaussian(42, COUNT);
const SERIES: SeriesDefinition[] = [
  { id: 'samples', name: 'Samples', data: { x: Float64Array.from({ length: COUNT }, (_, index) => index), y: VALUES } },
];

// Each tooltip row shows the bin's count; the label next to the series' name shows its range.
const binRange = (_seriesId: string, _bin: number, hit: Hit) =>
  `${hit.values.x0.toLocaleString()} to ${hit.values.x1.toLocaleString()}`;

// Default bins: Sturges' rule and a nice domain, as d3-array's bin() does. Zoom and pan along x
// only, so the bars keep their 0 baseline in view; neither re-bins.
const PLUGINS = [
  histogram(),
  chartTicks(),
  chartTooltip({ xLabel: 'Value', getPointLabel: binRange }),
  chartZoom({ y: false }),
  chartPan({ y: false }),
];

export function HistogramMinimal() {
  return (
    <ChartGL
      className="h-72 w-full"
      accessibleName="Histogram of one million normally distributed values, a bell shape centred on 0. Hover a bar to read its range and count; scroll to zoom and drag to pan along the values."
      plugins={PLUGINS}
      series={SERIES}
    />
  );
}
