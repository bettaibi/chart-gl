'use client';

import { useEffect, useId, useRef, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition, ViewportChangeEvent } from 'chart-gl';

/** The width of the window `follow` keeps on the newest points, in x units. */
const WINDOW = 500;
const BATCH = 5;
const TICK_MS = 50;
/** Points kept; older ones are trimmed from the head. */
const KEEP = 50_000;

const SERIES: SeriesDefinition[] = [
  { id: 'signal', name: 'Signal', data: { x: new Float64Array(0), y: new Float32Array(0) } },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

/** One line describing the committed view, such as `x: follow [1520, 2020]`. */
function describeView(state: ViewportChangeEvent): string {
  if (state.coordinateSystem !== 'cartesian') return state.coordinateSystem;
  const [lower, upper] = state.x.domain;
  return `x: ${state.x.mode} [${Math.round(lower)}, ${Math.round(upper)}] · y: ${state.y.mode}`;
}

export function ConceptViewport() {
  const chartRef = useRef<ChartGLHandle>(null);
  const viewRef = useRef<HTMLOutputElement>(null);
  const streamRef = useRef({ nextX: 0, lastY: 0, length: 0 });
  const limitInputId = useId();

  // A live stream, appended through the handle (see the Streaming data guide).
  useEffect(() => {
    const timer = window.setInterval(() => {
      const chart = chartRef.current;
      if (chart === null) return;
      const stream = streamRef.current;
      const x = new Float64Array(BATCH);
      const y = new Float32Array(BATCH);
      for (let index = 0; index < BATCH; index++) {
        stream.lastY += Math.random() - 0.5;
        x[index] = stream.nextX++;
        y[index] = stream.lastY;
      }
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
  }, []);

  // Called at most once per frame: written straight into the DOM, not into React state.
  const handleViewportChange = (state: ViewportChangeEvent) => {
    if (viewRef.current !== null) viewRef.current.textContent = describeView(state);
  };

  const handleFollowClick = () => {
    chartRef.current?.viewport.setMode({ x: 'follow' });
  };

  const handleAutoClick = () => {
    chartRef.current?.viewport.setMode({ x: 'auto', y: 'auto' });
  };

  const handleFixedClick = () => {
    // A request alone keeps a `follow` axis following with the new extent: ask for `fixed` too.
    chartRef.current?.viewport.request({ x: [0, 200], modes: { x: 'fixed' } });
  };

  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  const handleLimitChange = (event: ChangeEvent<HTMLInputElement>) => {
    // `undefined` hands the constraint back to its default.
    chartRef.current?.viewport.setConstraints({ x: { minExtent: event.target.checked ? 100 : undefined } });
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="A live random walk. Hold Ctrl or Command and scroll, or pinch, to zoom; drag to pan."
        plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom(), chartPan()]}
        series={SERIES}
        // The initial view, which reset() returns to: x follows the newest points with a fixed width.
        viewport={{ x: { mode: 'follow', domain: [0, WINDOW] } }}
        onViewportChange={handleViewportChange}
      />
      <p className="text-sm">
        View: <output ref={viewRef} className="font-mono">x: follow [0, {WINDOW}] · y: auto</output>
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleFollowClick} className={BUTTON_CLASS}>
          Follow
        </button>
        <button type="button" onClick={handleAutoClick} className={BUTTON_CLASS}>
          Fit all (auto)
        </button>
        <button type="button" onClick={handleFixedClick} className={BUTTON_CLASS}>
          Fix x at 0–200
        </button>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset
        </button>
        <div className="flex items-center gap-2">
          <input id={limitInputId} type="checkbox" onChange={handleLimitChange} />
          <label htmlFor={limitInputId}>Never show fewer than 100 x units</label>
        </div>
      </div>
    </div>
  );
}
