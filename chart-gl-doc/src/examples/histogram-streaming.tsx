'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, chartTicks, chartTooltip, histogram } from 'chart-gl';

import type { ChartGLHandle, Hit, SeriesDefinition } from 'chart-gl';

/** Response times appended per tick. */
const BATCH = 500;
const TICK_MS = 100;
/** Values kept: older ones are trimmed from the head, a sliding window. */
const KEEP = 200_000;

// Fixed bins: a count over an explicit domain. Appends and trims then only change counts, in
// O(k) for k values, and the bin edges never move. Response times above 1,000 ms aren't counted.
const PLUGINS = [
  histogram({ count: 50, domain: [0, 1_000] }),
  chartTicks(),
  chartTooltip({
    xLabel: 'Response time (ms)',
    getPointLabel: (_seriesId: string, _bin: number, hit: Hit) => `${hit.values.x0} to ${hit.values.x1} ms`,
  }),
];

// The series starts empty: every value arrives through the handle.
const SERIES: SeriesDefinition[] = [
  { id: 'latency', name: 'Requests', data: { x: new Float64Array(0), y: new Float32Array(0) } },
];

/** One response time in milliseconds: log-normal, so most are fast and a few are slow. */
function responseTime(): number {
  const normal = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  return Math.exp(5.2 + 0.45 * normal);
}

export function HistogramStreaming() {
  const chartRef = useRef<ChartGLHandle>(null);
  const streamRef = useRef({ nextX: 0, length: 0 });
  const [isRunning, setIsRunning] = useState(true);

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = window.setInterval(() => {
      const chart = chartRef.current;
      if (chart === null) return;
      const stream = streamRef.current;
      // x is each request's sequence number: the histogram ignores it, but trimming the head
      // drops the oldest requests.
      const x = new Float64Array(BATCH);
      const y = new Float32Array(BATCH);
      for (let index = 0; index < BATCH; index++) {
        x[index] = stream.nextX++;
        y[index] = responseTime();
      }
      chart.series('latency').append({ x, y });
      stream.length += BATCH;
      if (stream.length > KEEP) {
        chart.series('latency').trimHead(stream.length - KEEP);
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
        accessibleName="Histogram of request response times from 0 to 1,000 milliseconds, updating live as requests arrive"
        plugins={PLUGINS}
        series={SERIES}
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
