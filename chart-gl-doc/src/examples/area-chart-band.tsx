'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { areaChart, ChartGL, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const HOURS = 24 * 14;

// Two weeks of hourly temperatures: a daily cycle around a slow drift. The band runs from each
// hour's minimum (`y0`) to its maximum (`y`); the line is the mean.
const X = Float64Array.from({ length: HOURS }, (_, hour) => hour);
const MEAN = Float32Array.from(X, (hour) => 12 + hour / 80 + 5 * Math.sin(((hour - 9) / 24) * 2 * Math.PI));
const SPREAD = Float32Array.from(X, (hour) => 1.5 + Math.abs(Math.sin(hour * 0.37) + Math.sin(hour * 0.11)));
const MAX = Float32Array.from(MEAN, (mean, hour) => mean + SPREAD[hour]);
const MIN = Float32Array.from(MEAN, (mean, hour) => mean - SPREAD[hour]);

const SERIES: SeriesDefinition[] = [
  { id: 'range', name: 'Min to max', color: '#4e79a7', data: { x: X, y: MAX, y0: MIN } },
  { id: 'mean', name: 'Mean', color: '#4e79a7', data: { x: X, y: MEAN } },
];

// Each chart type draws only its own series, so neither draws the other's. Module constants keep
// the `series` lists' identity across renders.
const BAND_SERIES = ['range'];
const LINE_SERIES = ['mean'];

export function AreaChartBand() {
  const [fillOpacity, setFillOpacity] = useState(0.25);
  const opacityInputId = useId();

  const handleOpacityChange = (event: ChangeEvent<HTMLInputElement>) => {
    setFillOpacity(Number(event.target.value));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Hourly temperature over two weeks: a band from the minimum to the maximum, with the mean as a line"
        // Changing fillOpacity calls the plugin's update: nothing is uploaded again, the band is
        // only redrawn.
        plugins={[
          areaChart({ series: BAND_SERIES, fillOpacity }),
          lineChart({ series: LINE_SERIES, lineWidth: 1.5 }),
          chartTicks(),
          chartTooltip(),
        ]}
        series={SERIES}
      />
      <div className="flex items-center gap-3 text-sm">
        <label htmlFor={opacityInputId}>Fill opacity</label>
        <input
          id={opacityInputId}
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={fillOpacity}
          onChange={handleOpacityChange}
        />
        <output htmlFor={opacityInputId} className="font-mono">
          {fillOpacity.toFixed(2)}
        </output>
      </div>
    </div>
  );
}
