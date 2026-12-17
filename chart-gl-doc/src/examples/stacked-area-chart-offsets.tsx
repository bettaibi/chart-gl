'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartTicks, chartTooltip, stackedAreaChart } from 'chart-gl';

import type { SeriesDefinition, StackOffset } from 'chart-gl';

const WEEKS = 52;

// A year of weekly cash flows: income is always positive, costs always negative, and the
// adjustments swing between the two.
const X = Float64Array.from({ length: WEEKS }, (_, week) => week + 1);
const INCOME = Float32Array.from(X, (week) => 30 + 8 * Math.sin(week / 6));
const COSTS = Float32Array.from(X, (week) => -18 - 6 * Math.cos(week / 9));
const ADJUSTMENTS = Float32Array.from(X, (week) => 12 * Math.sin(week / 4));

const SERIES: SeriesDefinition[] = [
  { id: 'income', name: 'Income', data: { x: X, y: INCOME } },
  { id: 'costs', name: 'Costs', data: { x: X, y: COSTS } },
  { id: 'adjustments', name: 'Adjustments', data: { x: X, y: ADJUSTMENTS } },
];

const OFFSETS: readonly { readonly value: StackOffset; readonly label: string }[] = [
  { value: 'diverging', label: 'Diverging (default)' },
  { value: 'zero-based', label: 'Zero-based' },
];

export function StackedAreaChartOffsets() {
  const [offset, setOffset] = useState<StackOffset>('diverging');
  const groupName = useId();

  const handleOffsetChange = (event: ChangeEvent<HTMLInputElement>) => {
    setOffset(event.target.value as StackOffset);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Weekly income, costs and adjustments over a year, stacked. Costs are negative; adjustments change sign."
        // Changing the offset calls the plugin's update: the layers are restacked from the series
        // already in the chart, and only the stacked bounds are uploaded again.
        plugins={[stackedAreaChart({ offset }), chartTicks(), chartTooltip(), chartLegend()]}
        series={SERIES}
      />
      <fieldset className="flex flex-wrap items-center gap-4 text-sm">
        <legend className="mb-2 font-medium">Stack offset</legend>
        {OFFSETS.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={offset === option.value}
              onChange={handleOffsetChange}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
