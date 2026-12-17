'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartTicks, chartTooltip, chartZoom, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const STEPS = 500;

// Three training curves over the same steps. Module constants keep their identity across renders,
// so the data is uploaded once.
const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const noise = (step: number, seed: number) => Math.sin(step * 12.9898 + seed * 78.233) * 0.02;
const TRAIN = Float32Array.from(X, (step) => 2.4 * Math.exp(-step / 90) + 0.25 + noise(step, 1));
const VALIDATION = Float32Array.from(X, (step) => 2.5 * Math.exp(-step / 110) + 0.38 + noise(step, 2));
const BASELINE = Float32Array.from(X, (step) => 1.1 - step / 1_000 + noise(step, 3));

export function ChartTooltipBasic() {
  const [isValidationShown, setIsValidationShown] = useState(true);
  const validationInputId = useId();

  // Hiding a series is a style change: no data is uploaded again, and its row leaves the tooltip.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      { id: 'train', name: 'Training loss', data: { x: X, y: TRAIN } },
      { id: 'validation', name: 'Validation loss', visible: isValidationShown, data: { x: X, y: VALIDATION } },
      { id: 'baseline', name: 'Baseline', data: { x: X, y: BASELINE } },
    ],
    [isValidationShown],
  );

  const handleValidationChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsValidationShown(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Training loss, validation loss and a baseline over 500 steps. Hover to read the values."
        // Hovering never re-renders this component: the tooltip is drawn by the chart, outside React.
        plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom(), chartPan(), chartTooltip()]}
        series={series}
      />
      <div className="flex items-center gap-2 text-sm">
        <input
          id={validationInputId}
          type="checkbox"
          checked={isValidationShown}
          onChange={handleValidationChange}
        />
        <label htmlFor={validationInputId}>Show validation loss</label>
      </div>
    </div>
  );
}
