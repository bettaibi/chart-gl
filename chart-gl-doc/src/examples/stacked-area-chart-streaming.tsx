'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, chartLegend, stackedAreaChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

/** How many x units the view shows: `follow` keeps this window on the newest points. */
const WINDOW = 2_000;
/** Points appended per tick, to every layer. */
const BATCH = 25;
const TICK_MS = 40;
/** Points kept: older ones are trimmed from the head of every layer, a sliding window. */
const KEEP = 20_000;
const LAYER_IDS = ['cpu', 'io', 'network'] as const;
/** The level each layer wanders around, in layer order. */
const BASE_LEVELS = [20, 10, 5];

// The layers start empty: every point arrives through the handle.
const SERIES: SeriesDefinition[] = [
  { id: 'cpu', name: 'CPU', data: { x: new Float64Array(0), y: new Float32Array(0) } },
  { id: 'io', name: 'Disk I/O', data: { x: new Float64Array(0), y: new Float32Array(0) } },
  { id: 'network', name: 'Network', data: { x: new Float64Array(0), y: new Float32Array(0) } },
];

export function StackedAreaChartStreaming() {
  const chartRef = useRef<ChartGLHandle>(null);
  const streamRef = useRef({ nextX: 0, levels: [...BASE_LEVELS], length: 0 });
  const [isRunning, setIsRunning] = useState(true);

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = window.setInterval(() => {
      const chart = chartRef.current;
      if (chart === null) return;
      const stream = streamRef.current;
      // One x batch, shared by every layer: stacked layers must have the same points.
      const x = new Float64Array(BATCH);
      for (let index = 0; index < BATCH; index++) x[index] = stream.nextX++;
      // Every layer gets its batch in this same task, before the next frame, so the stack only
      // computes and uploads the new points.
      LAYER_IDS.forEach((id, layer) => {
        const y = new Float32Array(BATCH);
        const base = BASE_LEVELS[layer];
        let level = stream.levels[layer];
        for (let index = 0; index < BATCH; index++) {
          level = Math.max(0, level + (Math.random() - 0.5) * base * 0.2 + (base - level) * 0.02);
          y[index] = level;
        }
        stream.levels[layer] = level;
        chart.series(id).append({ x, y });
      });
      stream.length += BATCH;
      if (stream.length > KEEP) {
        for (const id of LAYER_IDS) chart.series(id).trimHead(stream.length - KEEP);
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
        accessibleName="Three stacked load measurements streaming in live"
        plugins={[stackedAreaChart(), chartLegend()]}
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
