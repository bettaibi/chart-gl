'use client';

import { ChartGL, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { SeriesDefinition, ViewportOptions } from 'chart-gl';

const MINUTE = 60_000;
/** Monday 5 January 2026, 08:00 UTC. */
const START = Date.UTC(2026, 0, 5, 8);
/** One sample a minute for eight hours. */
const POINTS = 8 * 60;

// On a time axis, x values are milliseconds since the epoch.
const X = Float64Array.from({ length: POINTS }, (_, index) => START + index * MINUTE);
const latency = (base: number, spread: number, seed: number) =>
  Float32Array.from(X, (_, index) => base + spread * (1 + Math.sin(index / 25 + seed)) + Math.abs(Math.sin(index * 7.3 + seed)) * spread);

const SERIES: SeriesDefinition[] = [
  { id: 'p50', name: 'p50', data: { x: X, y: latency(12, 1.5, 0) } },
  { id: 'p95', name: 'p95', data: { x: X, y: latency(28, 4, 1) } },
  { id: 'p99', name: 'p99', data: { x: X, y: latency(55, 9, 2) } },
];

// A module constant, so the viewport option never changes after mount.
const VIEWPORT: ViewportOptions = { x: { type: 'time' } };

// What a formatter returns is shown as text, never parsed as HTML.
const formatMilliseconds = (value: number) => `${value.toFixed(2)} ms`;

export function ChartTooltipFormat() {
  return (
    <ChartGL
      className="h-64 w-full"
      padding={{ right: 30 }}
      accessibleName="p50, p95 and p99 request latency over eight hours. Hover to read the values."
      // On a time axis the header shows the hovered date and time. Only the values are formatted here.
      plugins={[lineChart(), chartTicks(), chartTooltip({ xLabel: 'Time', valueFormat: formatMilliseconds })]}
      series={SERIES}
      viewport={VIEWPORT}
    />
  );
}
