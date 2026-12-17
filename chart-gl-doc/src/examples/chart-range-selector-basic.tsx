'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartRangeSelector, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, SelectedRange, SeriesDefinition } from 'chart-gl';

const POINTS = 100_000;
const LOG_LENGTH = 5;

interface LogEntry {
  readonly id: number;
  readonly text: string;
}

// Two noisy sensor signals over the same x. Module constants keep their identity across renders,
// so the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const noise = (index: number, seed: number) => Math.sin(index * 12.9898 + seed * 78.233) * 0.4;
const SENSOR_A = Float32Array.from(X, (index) => Math.sin(index / 4000) * 3 + noise(index, 1));
const SENSOR_B = Float32Array.from(X, (index) => Math.cos(index / 6000) * 2 + 1 + noise(index, 2));
const SERIES: SeriesDefinition[] = [
  { id: 'sensor-a', name: 'Sensor A', data: { x: X, y: SENSOR_A } },
  { id: 'sensor-b', name: 'Sensor B', data: { x: X, y: SENSOR_B } },
];

// Plain drags pan, Ctrl/⌘ + wheel zooms, and Shift + drag selects a range. Changing an option
// calls the range selector's update: nothing is reinstalled and the selection is kept.
function buildPlugins(showStatistics: boolean, onRangeSelected: (range: SelectedRange) => void) {
  return [
    chartGrid(),
    lineChart(),
    chartTicks(),
    chartZoom(),
    chartPan(),
    chartRangeSelector({ showStatistics, onRangeSelected }),
  ] as const;
}

function describeRange({ xMin, xMax, yMin, yMax }: SelectedRange): string {
  return `x ${xMin.toFixed(2)} to ${xMax.toFixed(2)}, y ${yMin.toFixed(2)} to ${yMax.toFixed(2)}`;
}

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartRangeSelectorBasic() {
  const chartRef = useRef<ChartGLHandle<ReturnType<typeof buildPlugins>>>(null);
  const [isStatisticsShown, setIsStatisticsShown] = useState(true);
  const [log, setLog] = useState<readonly LogEntry[]>([]);
  const nextLogIdRef = useRef(0);
  const statisticsInputId = useId();

  // The page's own log of what onRangeSelected received, newest first.
  const handleRangeSelected = (range: SelectedRange) => {
    const entry = { id: nextLogIdRef.current++, text: describeRange(range) };
    setLog((previous) => [entry, ...previous].slice(0, LOG_LENGTH));
  };

  const handleStatisticsChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsStatisticsShown(event.target.checked);
  };

  // reset() clears the rectangle and the panel, without calling onRangeSelected.
  const handleResetClick = () => {
    chartRef.current?.plugin('chartRangeSelector')?.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-80 w-full"
        accessibleName="Two noisy sensor signals of 100,000 points each. Hold Shift and drag to select a range and see its statistics. Drag to pan; hold Ctrl or Command and scroll to zoom."
        plugins={buildPlugins(isStatisticsShown, handleRangeSelected)}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input
            id={statisticsInputId}
            type="checkbox"
            checked={isStatisticsShown}
            onChange={handleStatisticsChange}
          />
          <label htmlFor={statisticsInputId}>Show statistics</label>
        </div>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Clear selection
        </button>
      </div>
      <div className="text-sm" aria-live="polite">
        {log.length === 0 ? (
          <p>No range selected yet. Hold Shift and drag over the plot.</p>
        ) : (
          <ol className="list-decimal pl-5 font-mono">
            {log.map((entry) => (
              <li key={entry.id}>onRangeSelected: {entry.text}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
