'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, chartGrid, chartTicks, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

/** The source sends a reading every SOURCE_MS milliseconds: faster than the screen refreshes. */
const SOURCE_MS = 4;
/** The width of the window `follow` keeps on screen, in x units (one per reading). */
const WINDOW = 5_000;
/** Readings kept in memory: older ones are trimmed from the head, a sliding window. */
const KEEP = 20_000;

// The series starts empty: every point arrives through the handle.
const SERIES: SeriesDefinition[] = [
  { id: 'sensor', name: 'Sensor', data: { x: new Float64Array(0), y: new Float32Array(0) } },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function GuideStreaming() {
  const chartRef = useRef<ChartGLHandle>(null);
  const [isRunning, setIsRunning] = useState(true);
  // Where the stream is, kept across pauses. A ref: changing it never renders.
  const streamRef = useRef({ nextX: 0, lastY: 0, length: 0 });
  const rendersRef = useRef(0);
  const renderCountRef = useRef<HTMLOutputElement>(null);
  const batchSizeRef = useRef<HTMLOutputElement>(null);

  // The render counter: runs after every render of this component that reaches the screen.
  useEffect(() => {
    rendersRef.current += 1;
    if (renderCountRef.current !== null) renderCountRef.current.textContent = String(rendersRef.current);
  });

  useEffect(() => {
    if (!isRunning) return undefined;
    // 1. The source: readings arrive one by one, and wait in a plain array.
    const stream = streamRef.current;
    const pending: number[] = [];
    const source = window.setInterval(() => {
      stream.lastY += Math.random() - 0.5;
      pending.push(stream.lastY);
    }, SOURCE_MS);

    // 2. Once per frame: everything that arrived becomes one batch, one append and one update().
    let frame = 0;
    const flush = () => {
      frame = window.requestAnimationFrame(flush);
      const chart = chartRef.current;
      if (chart === null || pending.length === 0) return;
      const count = pending.length;
      const x = new Float64Array(count);
      const y = Float32Array.from(pending);
      for (let index = 0; index < count; index++) x[index] = stream.nextX++;
      pending.length = 0;

      const series = chart.series('sensor');
      series.append({ x, y });
      stream.length += count;
      // 3. A sliding window: drop what scrolled out long ago, so memory stays bounded.
      if (stream.length > KEEP) {
        series.trimHead(stream.length - KEEP);
        stream.length = KEEP;
      }
      chart.update();
      if (batchSizeRef.current !== null) batchSizeRef.current.textContent = String(count);
    };
    frame = window.requestAnimationFrame(flush);

    return () => {
      window.clearInterval(source);
      window.cancelAnimationFrame(frame);
    };
  }, [isRunning]);

  const handleToggleClick = () => {
    setIsRunning((running) => !running);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="A sensor reading streaming in live"
        plugins={[chartGrid(), lineChart(), chartTicks()]}
        series={SERIES}
        // follow: the view keeps its width and moves with the newest point.
        viewport={{ x: { mode: 'follow', domain: [0, WINDOW] } }}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <button type="button" onClick={handleToggleClick} className={BUTTON_CLASS}>
          {isRunning ? 'Pause stream' : 'Resume stream'}
        </button>
        <p>
          Renders of this component: <output ref={renderCountRef} className="font-mono">1</output>
        </p>
        <p>
          Points in the last batch: <output ref={batchSizeRef} className="font-mono">0</output>
        </p>
      </div>
    </div>
  );
}
