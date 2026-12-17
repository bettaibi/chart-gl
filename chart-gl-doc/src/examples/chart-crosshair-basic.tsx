'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import { ChartGL, chartCrosshair, chartGrid, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const STEPS = 400;

// Two training curves over the same steps. Module constants keep their identity across renders,
// so the data is uploaded once.
const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const noise = (step: number, seed: number) => Math.sin(step * 12.9898 + seed * 78.233) * 0.03;
const TRAIN = Float32Array.from(X, (step) => 2.2 * Math.exp(-step / 80) + 0.3 + noise(step, 1));
const VALIDATION = Float32Array.from(X, (step) => 2.3 * Math.exp(-step / 100) + 0.45 + noise(step, 2));

export function ChartCrosshairBasic() {
  const [hasMarkers, setHasMarkers] = useState(true);
  const [isValidationShown, setIsValidationShown] = useState(true);
  const markersInputId = useId();
  const validationInputId = useId();

  // Hiding a series is a style change: its line, its marker and its tooltip row go away together.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      { id: 'train', name: 'Training loss', data: { x: X, y: TRAIN } },
      { id: 'validation', name: 'Validation loss', visible: isValidationShown, data: { x: X, y: VALIDATION } },
    ],
    [isValidationShown],
  );

  const handleMarkersChange = (event: ChangeEvent<HTMLInputElement>) => {
    setHasMarkers(event.target.checked);
  };

  const handleValidationChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsValidationShown(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Training and validation loss over 400 steps. Hover to read the values."
        // Toggling the markers calls the crosshair's update: nothing is reinstalled. Hovering never
        // re-renders this component: the crosshair and the tooltip are drawn outside React.
        plugins={[
          chartGrid(),
          lineChart(),
          chartTicks(),
          chartCrosshair({ markers: hasMarkers }),
          chartTooltip({ xLabel: 'Step' }),
        ]}
        series={series}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={markersInputId} type="checkbox" checked={hasMarkers} onChange={handleMarkersChange} />
          <label htmlFor={markersInputId}>Markers</label>
        </div>
        <div className="flex items-center gap-2">
          <input
            id={validationInputId}
            type="checkbox"
            checked={isValidationShown}
            onChange={handleValidationChange}
          />
          <label htmlFor={validationInputId}>Show validation loss</label>
        </div>
      </div>
    </div>
  );
}
