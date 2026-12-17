'use client';

import { useRef } from 'react';

import { ChartGL, chartGrid, chartTicks, createColumnsStoreFromPoints, lineChart } from 'chart-gl';

import type { ChartGLHandle, FrameEvent, SeriesDefinition, XYPoint } from 'chart-gl';

const POINTS = 1_000_000;
const COLORS = ['#4e79a7', '#e15759', '#59a14f'];

/** A random walk as typed arrays: two allocations, whatever the size. */
function typedWalk() {
  const x = Float64Array.from({ length: POINTS }, (_, index) => index);
  const y = new Float32Array(POINTS);
  for (let index = 1; index < POINTS; index++) y[index] = y[index - 1] + Math.random() - 0.5;
  return { x, y };
}

const SERIES: SeriesDefinition[] = [{ id: 'walk', name: 'Random walk', color: COLORS[0], data: typedWalk() }];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function GuidePerformance() {
  const chartRef = useRef<ChartGLHandle>(null);
  const frameRef = useRef<HTMLOutputElement>(null);
  const timingRef = useRef<HTMLOutputElement>(null);
  const styleRef = useRef({ color: 0, isVisible: true });

  // The frame event carries each frame's main-thread time: written into the DOM, never into state.
  const handleReady = (handle: ChartGLHandle) => {
    handle.on('frame', (frame: FrameEvent) => {
      if (frameRef.current !== null) frameRef.current.textContent = `${frame.duration.toFixed(1)} ms`;
    });
  };

  // Visual-only changes: a uniform on the GPU, no data uploaded.
  const handleColorClick = () => {
    const style = styleRef.current;
    style.color = (style.color + 1) % COLORS.length;
    chartRef.current?.series('walk').setStyle({ color: COLORS[style.color] });
  };

  const handleVisibilityClick = () => {
    const style = styleRef.current;
    style.isVisible = !style.isVisible;
    chartRef.current?.series('walk').setStyle({ visible: style.isVisible });
  };

  // A data change: replacing a series uploads all of its points again.
  const handleReplaceClick = () => {
    chartRef.current?.series('walk').replace(typedWalk());
  };

  // The same million points built twice: as typed arrays, and as { x, y } objects copied into a store.
  const handleTimingClick = () => {
    let start = performance.now();
    typedWalk();
    const typedMs = performance.now() - start;

    start = performance.now();
    const points: XYPoint[] = [];
    for (let index = 0, y = 0; index < POINTS; index++, y += Math.random() - 0.5) points.push({ x: index, y });
    createColumnsStoreFromPoints(points);
    const objectsMs = performance.now() - start;

    if (timingRef.current !== null) {
      timingRef.current.textContent = `typed arrays ${typedMs.toFixed(0)} ms · { x, y } objects ${objectsMs.toFixed(0)} ms`;
    }
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="A random walk of one million points"
        plugins={[chartGrid(), lineChart(), chartTicks()]}
        series={SERIES}
        onReady={handleReady}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleColorClick} className={BUTTON_CLASS}>
          Change colour
        </button>
        <button type="button" onClick={handleVisibilityClick} className={BUTTON_CLASS}>
          Hide or show
        </button>
        <button type="button" onClick={handleReplaceClick} className={BUTTON_CLASS}>
          Replace the data
        </button>
        <button type="button" onClick={handleTimingClick} className={BUTTON_CLASS}>
          Time building 1M points both ways
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt>Last frame</dt>
        <dd>
          <output ref={frameRef} className="font-mono">
            –
          </output>
        </dd>
        <dt>Building the data</dt>
        <dd>
          <output ref={timingRef} className="font-mono">
            –
          </output>
        </dd>
      </dl>
    </div>
  );
}
