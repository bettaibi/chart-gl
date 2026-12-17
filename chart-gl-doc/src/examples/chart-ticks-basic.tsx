'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartTicks, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 2_000;

// Module constants keep their identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index / 100);
const SERIES: SeriesDefinition[] = [
  { id: 'sine', name: 'sin(x)', data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x) * 40) } },
  { id: 'damped', name: 'Damped cosine', data: { x: X, y: Float32Array.from(X, (x) => Math.cos(x * 2) * Math.exp(-x / 10) * 40) } },
];

// A formatter's result is rendered as text, never as HTML.
const formatPercent = (value: number) => `${value}%`;

export function ChartTicksBasic() {
  const [isYAxisShown, setIsYAxisShown] = useState(true);
  const [isPercent, setIsPercent] = useState(false);
  const yAxisInputId = useId();
  const percentInputId = useId();

  const handleYAxisChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsYAxisShown(event.target.checked);
  };

  const handlePercentChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsPercent(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-64 w-full"
        accessibleName="A sine and a damped cosine with x and y axes"
        // Changing chartTicks' options calls its update: the axes redraw, nothing is reinstalled.
        plugins={[
          lineChart(),
          chartTicks({ showY: isYAxisShown, yTicks: 5, yFormat: isPercent ? formatPercent : undefined }),
        ]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={yAxisInputId} type="checkbox" checked={isYAxisShown} onChange={handleYAxisChange} />
          <label htmlFor={yAxisInputId}>Show the y axis</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={percentInputId} type="checkbox" checked={isPercent} onChange={handlePercentChange} />
          <label htmlFor={percentInputId}>Format y labels as percentages</label>
        </div>
      </div>
    </div>
  );
}
