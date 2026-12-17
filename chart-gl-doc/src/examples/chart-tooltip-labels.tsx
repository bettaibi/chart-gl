'use client';

import { ChartGL, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { LineStyleOptions, SeriesDefinition } from 'chart-gl';

const DESIGNS = 300;

// Every candidate design has an ID. They live in one array, looked up by point index: the chart
// never needs an object per point, so the same pattern works at millions of points.
const DESIGN_IDS = Array.from({ length: DESIGNS }, (_, index) => `design-${(1_000 + index * 7).toString(36).toUpperCase()}`);

const X = Float64Array.from({ length: DESIGNS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  {
    id: 'affinity',
    name: 'Binding affinity',
    data: { x: X, y: Float32Array.from(X, (index) => 6 + 2 * Math.sin(index / 17) + Math.sin(index * 3.7) * 0.8) },
  },
  {
    id: 'stability',
    name: 'Stability',
    data: { x: X, y: Float32Array.from(X, (index) => 4 + 1.5 * Math.cos(index / 23) + Math.cos(index * 5.1) * 0.6) },
  },
];

// Each design is a point, not a line.
const SERIES_OPTIONS: Record<string, LineStyleOptions> = {
  affinity: { lineType: 'native-point' },
  stability: { lineType: 'native-point' },
};

// Called with the hit's series id and point index; the result is shown as text next to the name.
const getDesignId = (_seriesId: string, index: number) => DESIGN_IDS[index];

export function ChartTooltipLabels() {
  return (
    <ChartGL
      className="h-64 w-full"
      accessibleName="Binding affinity and stability of 300 candidate designs. Hover to read a design's ID."
      plugins={[
        lineChart({ seriesOptions: SERIES_OPTIONS }),
        chartTicks(),
        chartTooltip({ xLabel: 'Design', getPointLabel: getDesignId }),
      ]}
      series={SERIES}
    />
  );
}
