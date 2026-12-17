'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartLegend, chartTicks, chartTooltip, stackedBarChart } from 'chart-gl';

import type { SeriesDefinition, StackOffset } from 'chart-gl';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const X = Float64Array.from(MONTHS, (_, index) => index);

// A year of monthly cash flows: income is always positive, costs always negative, and the
// adjustments swing between the two.
const SERIES: SeriesDefinition[] = [
  { id: 'income', name: 'Income', data: { x: X, y: Float32Array.from([30, 34, 37, 33, 29, 26, 24, 27, 31, 36, 38, 35]) } },
  { id: 'costs', name: 'Costs', data: { x: X, y: Float32Array.from([-22, -20, -19, -21, -24, -23, -18, -17, -20, -22, -25, -24]) } },
  { id: 'adjustments', name: 'Adjustments', data: { x: X, y: Float32Array.from([6, -4, 8, -7, 3, 9, -5, -9, 4, 7, -6, 2]) } },
];

const OFFSETS: readonly { readonly value: StackOffset; readonly label: string }[] = [
  { value: 'diverging', label: 'Diverging (default)' },
  { value: 'zero-based', label: 'Zero-based' },
];

export function StackedBarChartOffsets() {
  const [offset, setOffset] = useState<StackOffset>('diverging');
  const groupName = useId();

  const handleOffsetChange = (event: ChangeEvent<HTMLInputElement>) => {
    setOffset(event.target.value as StackOffset);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-80 w-full"
        accessibleName="Monthly income, costs and adjustments over a year, stacked per month. Costs are negative; adjustments change sign."
        // Changing the offset calls the plugin's update: the series are restacked from the data
        // already in the chart, and only the stacked bounds are uploaded again.
        plugins={[
          stackedBarChart({ categories: MONTHS, offset }),
          chartGrid({ showVertical: false, zeroLine: true }),
          chartTicks(),
          chartTooltip(),
          chartLegend(),
        ]}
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
