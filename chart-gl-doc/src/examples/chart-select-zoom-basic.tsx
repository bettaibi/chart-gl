'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartSelectZoom, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, GestureCondition, SeriesDefinition, ViewportChangeEvent } from 'chart-gl';

const POINTS = 200_000;

// A slow wave with fast ripples and noise, so zooming in keeps revealing detail. Module constants
// keep their identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = Float32Array.from(
  X,
  (index) => Math.sin(index / 20_000) * 4 + Math.sin(index / 300) * 0.8 + Math.sin(index * 12.9898) * 0.3,
);
const SERIES: SeriesDefinition[] = [{ id: 'signal', name: 'Signal', data: { x: X, y: Y } }];

// The gesture, spelled out rather than left to the default: Ctrl (Windows, Linux) or ⌘ (macOS) +
// primary-button drag, with a mouse or a pen. chartPan takes plain drags, so the two never collide.
const SELECT_GESTURE: readonly GestureCondition[] = [
  { buttons: [0], modifiers: ['ctrl'], pointerTypes: ['mouse', 'pen'] },
  { buttons: [0], modifiers: ['meta'], pointerTypes: ['mouse', 'pen'] },
];

function formatDomain([lower, upper]: readonly [number, number]): string {
  return `${lower.toFixed(1)} – ${upper.toFixed(1)}`;
}

function describeView(state: ViewportChangeEvent): string {
  if (state.coordinateSystem !== 'cartesian') return '';
  return `x ${formatDomain(state.x.domain)} (${state.x.mode}) · y ${formatDomain(state.y.domain)} (${state.y.mode})`;
}

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartSelectZoomBasic() {
  const chartRef = useRef<ChartGLHandle>(null);
  const viewRef = useRef<HTMLOutputElement>(null);
  const [isXOn, setIsXOn] = useState(true);
  const [isYOn, setIsYOn] = useState(true);
  const xInputId = useId();
  const yInputId = useId();

  const handleXChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsXOn(event.target.checked);
  };

  const handleYChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsYOn(event.target.checked);
  };

  // Called at most once per frame: written straight into the DOM, not into React state.
  const handleViewportChange = (state: ViewportChangeEvent) => {
    if (viewRef.current !== null) viewRef.current.textContent = describeView(state);
  };

  // The host's own reset button: back to the initial view, both axes fitting the data again.
  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-80 w-full"
        accessibleName="A wave of 200,000 points. Hold Ctrl or Command and drag a rectangle to zoom to it; drag to pan; hold Ctrl or Command and scroll to zoom."
        // Changing an option calls the plugin's update: nothing is reinstalled.
        plugins={[
          chartGrid(),
          lineChart(),
          chartTicks(),
          chartZoom(),
          chartPan(),
          chartSelectZoom({ gesture: SELECT_GESTURE, x: isXOn, y: isYOn }),
        ]}
        series={SERIES}
        onViewportChange={handleViewportChange}
      />
      <p className="text-sm">
        View: <output ref={viewRef} className="font-mono">x and y fit the data (auto)</output>
      </p>
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={xInputId} type="checkbox" checked={isXOn} onChange={handleXChange} />
          <label htmlFor={xInputId}>Zoom x</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={yInputId} type="checkbox" checked={isYOn} onChange={handleYChange} />
          <label htmlFor={yInputId}>Zoom y</label>
        </div>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset view
        </button>
      </div>
    </div>
  );
}
