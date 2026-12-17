'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartLegend, chartTicks, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 120;

// Noisy samples and the curve they were drawn from.
const X = Float64Array.from({ length: POINTS }, (_, index) => index / 10);
const SERIES: SeriesDefinition[] = [
  {
    id: 'samples',
    name: 'Samples',
    color: '#f28e2c',
    data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x) + (Math.random() - 0.5) * 0.4) },
  },
  { id: 'curve', name: 'sin(x)', color: '#4e79a7', data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x)) } },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ConceptPlugins() {
  const [isCurveOnTop, setIsCurveOnTop] = useState(true);
  const [curveWidth, setCurveWidth] = useState(4);
  const widthInputId = useId();

  // Two plugins of the same type need distinct names. Each is restricted to one series.
  const samples = lineChart({ name: 'samples', series: ['samples'], lineType: 'native-point', lineWidth: 7 });
  const curve = lineChart({ name: 'curve', series: ['curve'], lineWidth: curveWidth });

  const handleOrderClick = () => {
    setIsCurveOnTop((onTop) => !onTop);
  };

  const handleWidthChange = (event: ChangeEvent<HTMLInputElement>) => {
    setCurveWidth(Number(event.target.value));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Noisy samples of a sine curve, drawn by two line chart plugins"
        // Array order is draw order: the later of the two chart types draws on top. Reordering
        // moves the plugins; changing the width calls the curve plugin's update. Neither reinstalls.
        plugins={[chartGrid(), ...(isCurveOnTop ? [samples, curve] : [curve, samples]), chartTicks(), chartLegend()]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <button type="button" onClick={handleOrderClick} className={BUTTON_CLASS}>
          {isCurveOnTop ? 'Draw the curve beneath the samples' : 'Draw the curve on top of the samples'}
        </button>
        <div className="flex items-center gap-3">
          <label htmlFor={widthInputId}>Curve width</label>
          <input
            id={widthInputId}
            type="range"
            min={1}
            max={10}
            step={1}
            value={curveWidth}
            onChange={handleWidthChange}
          />
          <output htmlFor={widthInputId}>{curveWidth} px</output>
        </div>
      </div>
    </div>
  );
}
