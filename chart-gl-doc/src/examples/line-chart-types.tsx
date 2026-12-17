'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, lineChart } from 'chart-gl';

import type { LineStyleOptions, SeriesDefinition } from 'chart-gl';

const POINTS = 24;

interface LineTypeRow {
  id: string;
  label: string;
  color: string;
  style: LineStyleOptions;
}

// One series per line type, each shifted down so they don't overlap. The colours are given
// explicitly so the key below can show them.
const ROWS: LineTypeRow[] = [
  { id: 'line', label: "'line'", color: '#4e79a7', style: { lineType: 'line' } },
  { id: 'step-0', label: "'step', stepLocation 0", color: '#f28e2c', style: { lineType: 'step', stepLocation: 0 } },
  { id: 'step-half', label: "'step', stepLocation 0.5", color: '#e15759', style: { lineType: 'step', stepLocation: 0.5 } },
  { id: 'step-1', label: "'step', stepLocation 1 (default)", color: '#76b7b2', style: { lineType: 'step', stepLocation: 1 } },
  { id: 'native-line', label: "'native-line'", color: '#59a14f', style: { lineType: 'native-line' } },
  { id: 'native-point', label: "'native-point'", color: '#b07aa1', style: { lineType: 'native-point' } },
];

const X = Float64Array.from({ length: POINTS }, (_, index) => index);

const SERIES: SeriesDefinition[] = ROWS.map((row, rowIndex) => ({
  id: row.id,
  name: row.label,
  color: row.color,
  data: { x: X, y: Float32Array.from(X, (x) => Math.sin(x * 1.7 + rowIndex) * 0.4 - rowIndex * 1.2) },
}));

// Per-series overrides, keyed by series id. A module constant keeps its identity across renders.
const SERIES_OPTIONS: Record<string, LineStyleOptions> = Object.fromEntries(ROWS.map((row) => [row.id, row.style]));

export function LineChartTypes() {
  const [lineWidth, setLineWidth] = useState(2);
  const widthInputId = useId();

  const handleLineWidthChange = (event: ChangeEvent<HTMLInputElement>) => {
    setLineWidth(Number(event.target.value));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-80 w-full"
        accessibleName="The four line types drawn from the same kind of data"
        accessibleDescription="From top to bottom: line, step with step location 0, 0.5 and 1, native line, and native points."
        // Changing lineWidth calls the plugin's update: nothing is uploaded again, the lines are
        // only redrawn.
        plugins={[lineChart({ lineWidth, seriesOptions: SERIES_OPTIONS })]}
        series={SERIES}
      />
      <div className="flex items-center gap-3 text-sm">
        <label htmlFor={widthInputId}>Line width</label>
        <input
          id={widthInputId}
          type="range"
          min={1}
          max={8}
          step={1}
          value={lineWidth}
          onChange={handleLineWidthChange}
        />
        <output htmlFor={widthInputId}>{lineWidth} px</output>
      </div>
      <ul className="grid gap-1 text-sm sm:grid-cols-2">
        {ROWS.map((row) => (
          <li key={row.id} className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: row.color }} />
            <code>{row.label}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}
