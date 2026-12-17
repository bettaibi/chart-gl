'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartRangeHandle, chartTicks, lineChart } from 'chart-gl';

import type { RangeHandleFixedRange, SeriesDefinition } from 'chart-gl';

const POINTS = 1001;

// Daily readings over 1000 days, with a recommended interval from day 100 to day 900.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = Float32Array.from(X, (x) => Math.cos(x / 90) + Math.sin(x / 17) * 0.25);
const SERIES: SeriesDefinition[] = [{ id: 'readings', name: 'Readings', data: { x: X, y: Y } }];

// Room above the plot for the fixed bars' labels, and below it for the handles' labels.
const PADDING = { top: 30, bottom: 28 };

function buildFixedRange(isVisible: boolean): RangeHandleFixedRange {
  return { min: 100, max: 900, dashArray: '5,5', regionColor: 'rgba(153, 153, 153, 0.12)', visible: isVisible };
}

export function ChartRangeHandleFixed() {
  const [isClamped, setIsClamped] = useState(true);
  const [isFixedVisible, setIsFixedVisible] = useState(true);
  const [isSingleBar, setIsSingleBar] = useState(false);
  const clampInputId = useId();
  const fixedInputId = useId();
  const singleInputId = useId();

  const handleClampChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsClamped(event.target.checked);
  };

  const handleFixedChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsFixedVisible(event.target.checked);
  };

  const handleSingleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsSingleBar(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Daily readings over 1000 days, with a dashed recommended interval from day 100 to day 900 and range handles inside it."
        padding={PADDING}
        plugins={[
          lineChart(),
          chartTicks(),
          chartRangeHandle({
            initialRange: { min: 300, max: 600 },
            fixedRange: buildFixedRange(isFixedVisible),
            clampToFixedRange: isClamped,
            singleBar: isSingleBar,
            minWidth: 20,
          }),
        ]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={clampInputId} type="checkbox" checked={isClamped} onChange={handleClampChange} />
          <label htmlFor={clampInputId}>Clamp to the fixed range</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={fixedInputId} type="checkbox" checked={isFixedVisible} onChange={handleFixedChange} />
          <label htmlFor={fixedInputId}>Show fixed bars</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={singleInputId} type="checkbox" checked={isSingleBar} onChange={handleSingleChange} />
          <label htmlFor={singleInputId}>Single bar</label>
        </div>
      </div>
    </div>
  );
}
