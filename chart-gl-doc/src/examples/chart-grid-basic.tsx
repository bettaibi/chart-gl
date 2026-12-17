'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartTicks, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const POINTS = 2_000;

// Module constants keep their identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index / 100);
const SERIES: SeriesDefinition[] = [
  { id: 'sine', name: 'sin(x)', data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x) * 3 + 1) } },
];

const DASHES = [
  { value: '2,2', label: '2,2 (default)' },
  { value: '6,3', label: '6,3' },
  { value: '', label: 'Solid' },
];

export function ChartGridBasic() {
  const [hasZeroLine, setHasZeroLine] = useState(true);
  const [dashArray, setDashArray] = useState('2,2');
  const zeroLineInputId = useId();
  const dashSelectId = useId();

  const handleZeroLineChange = (event: ChangeEvent<HTMLInputElement>) => {
    setHasZeroLine(event.target.checked);
  };

  const handleDashChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setDashArray(event.target.value);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-64 w-full"
        accessibleName="A sine wave over a dashed grid with a zero line"
        // chartGrid comes first so its SVG sits beneath other plugins' SVG. Changing its options
        // calls its update: the grid redraws, nothing is reinstalled.
        plugins={[chartGrid({ zeroLine: hasZeroLine, dashArray }), lineChart(), chartTicks()]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={zeroLineInputId} type="checkbox" checked={hasZeroLine} onChange={handleZeroLineChange} />
          <label htmlFor={zeroLineInputId}>Zero line</label>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={dashSelectId}>Dash pattern</label>
          <select
            id={dashSelectId}
            value={dashArray}
            onChange={handleDashChange}
            className="rounded-md border border-gray-300 bg-transparent px-2 py-1 dark:border-gray-700"
          >
            {DASHES.map((dash) => (
              <option key={dash.label} value={dash.value}>
                {dash.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
