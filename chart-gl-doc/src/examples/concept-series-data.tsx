'use client';

import { useRef } from 'react';

import { ChartGL, chartGrid, chartLegend, chartTicks, lineChart } from 'chart-gl';

import type { ChartGLHandle, DataChangeEvent, SeriesDefinition, XYPoint } from 'chart-gl';

const INITIAL = 200;
const BATCH = 50;

/** The signal's value at `x`, so points added at either end join the line smoothly. */
const signalAt = (x: number) => Math.sin(x / 25) * 4 + Math.sin(x / 6);

// Columns: typed arrays, adopted by reference. Never write to them after this.
const X = Float64Array.from({ length: INITIAL }, (_, index) => index);
const Y = Float32Array.from(X, signalAt);

// { x, y } objects: accepted for convenience, and copied once into typed columns.
const POINTS: XYPoint[] = Array.from({ length: INITIAL }, (_, index) => ({ x: index, y: 10 + Math.sin(index / 15) * 5 }));

const SERIES: SeriesDefinition[] = [
  { id: 'signal', name: 'Columns (typed arrays)', data: { x: X, y: Y } },
  { id: 'wave', name: '{ x, y } points', data: POINTS },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

/** A batch of `count` points at x = first, first + 1, …, in ascending x as every batch must be. */
function batchFrom(first: number, count: number) {
  const x = Float64Array.from({ length: count }, (_, index) => first + index);
  return { x, y: Float32Array.from(x, signalAt) };
}

export function ConceptSeriesData() {
  const chartRef = useRef<ChartGLHandle>(null);
  const logRef = useRef<HTMLOutputElement>(null);
  // The host keeps what it needs to know about its own data: the handle writes, it doesn't read.
  const extentRef = useRef({ firstX: 0, lastX: INITIAL - 1, length: INITIAL });

  const handleReady = (handle: ChartGLHandle) => {
    // Typed events: `datachange` says which series changed and how.
    handle.on('datachange', (event: DataChangeEvent) => {
      if (logRef.current !== null) {
        logRef.current.textContent = `${event.kind} on "${event.seriesId}" · ${extentRef.current.length} points`;
      }
    });
  };

  const handleAppendClick = () => {
    const extent = extentRef.current;
    const batch = batchFrom(extent.lastX + 1, BATCH);
    extent.lastX += BATCH;
    extent.length += BATCH;
    chartRef.current?.series('signal').append(batch);
  };

  const handlePrependClick = () => {
    const extent = extentRef.current;
    extent.firstX -= BATCH;
    extent.length += BATCH;
    chartRef.current?.series('signal').prepend(batchFrom(extent.firstX, BATCH));
  };

  const handleTrimHeadClick = () => {
    const extent = extentRef.current;
    if (extent.length <= BATCH) return;
    extent.length -= BATCH;
    extent.firstX += BATCH;
    chartRef.current?.series('signal').trimHead(BATCH);
  };

  const handleTrimTailClick = () => {
    const extent = extentRef.current;
    if (extent.length <= BATCH) return;
    extent.length -= BATCH;
    extent.lastX -= BATCH;
    chartRef.current?.series('signal').trimTail(BATCH);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="Two series: a signal given as typed arrays, and a wave given as points"
        plugins={[chartGrid(), lineChart(), chartTicks(), chartLegend({ position: 'top-left' })]}
        series={SERIES}
        onReady={handleReady}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handlePrependClick} className={BUTTON_CLASS}>
          Prepend {BATCH}
        </button>
        <button type="button" onClick={handleAppendClick} className={BUTTON_CLASS}>
          Append {BATCH}
        </button>
        <button type="button" onClick={handleTrimHeadClick} className={BUTTON_CLASS}>
          Trim {BATCH} from the head
        </button>
        <button type="button" onClick={handleTrimTailClick} className={BUTTON_CLASS}>
          Trim {BATCH} from the tail
        </button>
      </div>
      <p className="text-sm">
        Last change: <output ref={logRef} className="font-mono">none yet · {INITIAL} points</output>
      </p>
    </div>
  );
}
