'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, chartGrid, chartTicks, lineChart } from 'chart-gl';

import type { ChartGLHandle } from 'chart-gl';

const POINTS = 500;

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = Float32Array.from(X, (x) => Math.sin(x / 40) * 10 + Math.sin(x / 7) * 2);

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ConceptReactHandle() {
  const [, setRerenders] = useState(0);
  const [lineWidth, setLineWidth] = useState(1);
  const chartRef = useRef<ChartGLHandle>(null);
  const rendersRef = useRef<HTMLOutputElement>(null);
  const readyRef = useRef<HTMLOutputElement>(null);
  const framesRef = useRef<HTMLOutputElement>(null);
  const countsRef = useRef({ renders: 0, ready: 0, frames: 0, nextX: POINTS });

  // Runs after every render of this component that reaches the DOM, and counts them.
  useEffect(() => {
    const counts = countsRef.current;
    counts.renders += 1;
    if (rendersRef.current !== null) rendersRef.current.textContent = String(counts.renders);
    if (readyRef.current !== null) readyRef.current.textContent = String(counts.ready);
  });

  // Called once per chart created: a parent re-render never creates another.
  const handleReady = (handle: ChartGLHandle) => {
    countsRef.current.ready += 1;
    // Typed events through the handle. This listener is released with the chart.
    handle.on('frame', () => {
      countsRef.current.frames += 1;
      if (framesRef.current !== null) framesRef.current.textContent = String(countsRef.current.frames);
    });
  };

  const handleRerenderClick = () => {
    setRerenders((count) => count + 1);
  };

  const handleWidthClick = () => {
    setLineWidth((width) => (width === 1 ? 3 : 1));
  };

  // High-frequency work goes through the handle: no React state, no re-render.
  const handleAppendClick = () => {
    const chart = chartRef.current;
    if (chart === null) return;
    const counts = countsRef.current;
    const x = Float64Array.from({ length: 100 }, (_, index) => counts.nextX + index);
    const y = Float32Array.from(x, (value) => Math.sin(value / 40) * 10 + Math.sin(value / 7) * 2);
    counts.nextX += 100;
    chart.series('wave').append({ x, y });
    chart.update();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-60 w-full"
        accessibleName="A wave, used to show which changes reach the chart"
        // Written inline on purpose: a new array, new plugin objects and a new data object on every
        // render. They're compared by content, so an unchanged render does no chart work at all.
        plugins={[chartGrid(), lineChart({ lineWidth }), chartTicks()]}
        series={[{ id: 'wave', name: 'Wave', data: { x: X, y: Y } }]}
        onReady={handleReady}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleRerenderClick} className={BUTTON_CLASS}>
          Re-render the parent
        </button>
        <button type="button" onClick={handleWidthClick} className={BUTTON_CLASS}>
          Change lineWidth (a prop)
        </button>
        <button type="button" onClick={handleAppendClick} className={BUTTON_CLASS}>
          Append 100 points (the handle)
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt>Renders of this component</dt>
        <dd>
          <output ref={rendersRef} className="font-mono">
            0
          </output>
        </dd>
        <dt>Charts created (onReady calls)</dt>
        <dd>
          <output ref={readyRef} className="font-mono">
            0
          </output>
        </dd>
        <dt>Frames drawn</dt>
        <dd>
          <output ref={framesRef} className="font-mono">
            0
          </output>
        </dd>
      </dl>
    </div>
  );
}
