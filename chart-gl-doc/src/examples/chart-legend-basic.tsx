'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartLegend, chartTicks, lineChart } from 'chart-gl';

import type { LegendPosition, SeriesDefinition } from 'chart-gl';

const STEPS = 500;

// Four curves over the same steps. Module constants keep their identity across renders, so the
// data is uploaded once, and showing or hiding a series never uploads it again.
const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const noise = (step: number, seed: number) => Math.sin(step * 12.9898 + seed * 78.233) * 0.02;
const TRAIN = Float32Array.from(X, (step) => 2.4 * Math.exp(-step / 90) + 0.25 + noise(step, 1));
const VALIDATION = Float32Array.from(X, (step) => 2.5 * Math.exp(-step / 110) + 0.38 + noise(step, 2));
const TEST = Float32Array.from(X, (step) => 2.45 * Math.exp(-step / 100) + 0.42 + noise(step, 3));
const BASELINE = Float32Array.from(X, (step) => 1.1 - step / 1_000 + noise(step, 4));

const POSITIONS: LegendPosition[] = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];

export function ChartLegendBasic() {
  const [position, setPosition] = useState<LegendPosition>('top-right');
  const [isCollapsible, setIsCollapsible] = useState(false);
  const [isBaselineAdded, setIsBaselineAdded] = useState(true);
  const positionId = useId();
  const collapsibleId = useId();
  const baselineId = useId();

  // Adding or removing a series adds or removes its legend item on the next frame.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      { id: 'train', name: 'Training loss', data: { x: X, y: TRAIN } },
      { id: 'validation', name: 'Validation loss', data: { x: X, y: VALIDATION } },
      { id: 'test', name: 'Test loss', data: { x: X, y: TEST } },
      ...(isBaselineAdded ? [{ id: 'baseline', name: 'Baseline', data: { x: X, y: BASELINE } }] : []),
    ],
    [isBaselineAdded],
  );

  const handlePositionChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setPosition(event.target.value as LegendPosition);
  };

  const handleCollapsibleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsCollapsible(event.target.checked);
  };

  const handleBaselineChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsBaselineAdded(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Training, validation and test loss and a baseline over 500 steps. Use the legend to show or hide each series."
        // New options on every render are applied by the legend's `update`: it isn't reinstalled.
        plugins={[chartGrid(), lineChart(), chartTicks(), chartLegend({ position, collapsible: isCollapsible })]}
        series={series}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <div className="flex items-center gap-2">
          <label htmlFor={positionId}>Position</label>
          <select
            id={positionId}
            className="rounded border border-gray-300 bg-transparent px-2 py-1 dark:border-gray-600"
            value={position}
            onChange={handlePositionChange}
          >
            {POSITIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <input id={collapsibleId} type="checkbox" checked={isCollapsible} onChange={handleCollapsibleChange} />
          <label htmlFor={collapsibleId}>Collapsible</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={baselineId} type="checkbox" checked={isBaselineAdded} onChange={handleBaselineChange} />
          <label htmlFor={baselineId}>Include the baseline series</label>
        </div>
      </div>
    </div>
  );
}
