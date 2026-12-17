'use client';

import { ChartGL, chartGrid, chartLabel, chartTicks, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const STEPS = 5_000;

// A made-up training loss: fast decay, then a slow tail, with some wobble.
const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  {
    id: 'loss',
    name: 'Training loss',
    data: {
      x: X,
      y: Float32Array.from(X, (step) => 0.3 + 2.2 * Math.exp(-step / 600) + 0.04 * Math.sin(step / 35) * Math.cos(step / 230)),
    },
  },
];

// Room for the titles below and left of the tick labels: the plugins don't grow the padding.
const PADDING = { bottom: 45, left: 60 };

export function ChartLabelBasic() {
  return (
    <ChartGL
      className="h-64 w-full"
      padding={PADDING}
      accessibleName="Training loss by step"
      plugins={[chartGrid(), lineChart(), chartTicks(), chartLabel({ xTitle: 'Step', yTitle: 'Loss' })]}
      series={SERIES}
    />
  );
}
