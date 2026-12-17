'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const POINTS = 1_000_000;

// A million-point random walk. Module constants keep their identity across renders, so the data
// is uploaded once; the arrays are adopted by reference, so they're never written to afterwards.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = new Float32Array(POINTS);
for (let index = 1, value = 0; index < POINTS; index++) {
  value += Math.random() - 0.5;
  Y[index] = value;
}
const SERIES: SeriesDefinition[] = [{ id: 'walk', name: 'Random walk', data: { x: X, y: Y } }];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartZoomBasic() {
  const chartRef = useRef<ChartGLHandle>(null);
  const [isWheelOn, setIsWheelOn] = useState(true);
  const [isTouchOn, setIsTouchOn] = useState(true);
  const [isYOn, setIsYOn] = useState(true);
  const wheelInputId = useId();
  const touchInputId = useId();
  const yInputId = useId();

  const handleWheelChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsWheelOn(event.target.checked);
  };

  const handleTouchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsTouchOn(event.target.checked);
  };

  const handleYChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsYOn(event.target.checked);
  };

  // The plugin draws no reset button: the host calls the handle's viewport.reset(), which
  // restores the initial view and its auto-fit.
  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-72 w-full"
        accessibleName="A random walk of one million points. Hold Ctrl or Command and scroll, or pinch, to zoom."
        // Changing an option calls the plugin's update: nothing is reinstalled.
        plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom({ wheel: isWheelOn, touch: isTouchOn, y: isYOn })]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={wheelInputId} type="checkbox" checked={isWheelOn} onChange={handleWheelChange} />
          <label htmlFor={wheelInputId}>Wheel and trackpad zoom</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={touchInputId} type="checkbox" checked={isTouchOn} onChange={handleTouchChange} />
          <label htmlFor={touchInputId}>Touch pinch zoom</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={yInputId} type="checkbox" checked={isYOn} onChange={handleYChange} />
          <label htmlFor={yInputId}>Zoom y</label>
        </div>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset zoom
        </button>
      </div>
    </div>
  );
}
