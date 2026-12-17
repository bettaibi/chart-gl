'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

/** How many x units the view shows: `follow` keeps this window on the newest points. */
const WINDOW = 2_000;
/** Points appended per tick. */
const BATCH = 25;
const TICK_MS = 40;
/** Points kept: older ones are trimmed from the head, a sliding window. */
const KEEP = 20_000;

// The series starts empty: every point arrives through the handle.
const SERIES: SeriesDefinition[] = [
  { id: 'signal', name: 'Signal', data: { x: new Float64Array(0), y: new Float32Array(0) } },
];

export function LineChartStreaming() {
  const chartRef = useRef<ChartGLHandle>(null);
  const streamRef = useRef({ nextX: 0, lastY: 0, length: 0 });
  const [isRunning, setIsRunning] = useState(true);

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = window.setInterval(() => {
      const chart = chartRef.current;
      if (chart === null) return;
      const stream = streamRef.current;
      const x = new Float64Array(BATCH);
      const y = new Float32Array(BATCH);
      for (let index = 0; index < BATCH; index++) {
        stream.lastY += (Math.random() - 0.5) * 2;
        x[index] = stream.nextX++;
        y[index] = stream.lastY;
      }
      // Streaming goes through the handle: no React state, so this component never re-renders.
      const series = chart.series('signal');
      series.append({ x, y });
      stream.length += BATCH;
      if (stream.length > KEEP) {
        series.trimHead(stream.length - KEEP);
        stream.length = KEEP;
      }
      chart.update();
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const handleToggleClick = () => {
    setIsRunning((running) => !running);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="A random walk streaming in live"
        plugins={[lineChart()]}
        series={SERIES}
        viewport={{ x: { mode: 'follow', domain: [0, WINDOW] } }}
      />
      <div>
        <button
          type="button"
          onClick={handleToggleClick}
          className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {isRunning ? 'Pause stream' : 'Resume stream'}
        </button>
      </div>
    </div>
  );
}
