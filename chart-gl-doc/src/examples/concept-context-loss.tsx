'use client';

import { useRef, useState } from 'react';

import { ChartGL, chartGrid, chartTicks, lineChart } from 'chart-gl';

import type { ChartGLError, ChartGLHandle, FeaturePlugin, SeriesDefinition } from 'chart-gl';

interface ContextControlApi {
  /** Makes the browser drop the chart's WebGL context, as a driver reset would. */
  lose(): void;
  /** Gives the context back. Works only after a loss. */
  restore(): void;
}

/**
 * Simulates a context loss through the standard WEBGL_lose_context extension, for testing. A
 * plugin, because plugins are what reach the chart's GPU; its runtime API is what the host calls.
 */
function contextControl(): FeaturePlugin<'contextControl', ContextControlApi> {
  return {
    name: 'contextControl',
    type: 'contextControl',
    kind: 'interaction',
    supportedCoordinates: ['cartesian', 'polar'],
    install(ctx) {
      const extension = ctx.requestGpu().gl.getExtension('WEBGL_lose_context');
      return {
        api: {
          lose: () => extension?.loseContext(),
          restore: () => extension?.restoreContext(),
        },
      };
    },
  };
}

const POINTS = 200_000;
const APPEND = 50_000;

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = new Float32Array(POINTS);
for (let index = 1; index < POINTS; index++) Y[index] = Y[index - 1] + Math.random() - 0.5;
const SERIES: SeriesDefinition[] = [{ id: 'walk', name: 'Random walk', data: { x: X, y: Y } }];

// A module constant, so its literal types type the handle's plugin(name).
const PLUGINS = [chartGrid(), lineChart(), chartTicks(), contextControl()] as const;

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ConceptContextLoss() {
  const chartRef = useRef<ChartGLHandle<typeof PLUGINS>>(null);
  const streamRef = useRef({ nextX: POINTS, lastY: Y[POINTS - 1] });
  // These events are rare, so React state is fine for them.
  const [events, setEvents] = useState<string[]>([]);

  const log = (text: string) => {
    setEvents((current) => [...current, text]);
  };

  const handleReady = (handle: ChartGLHandle<typeof PLUGINS>) => {
    handle.on('contextlost', () => log('contextlost: GPU drawing paused'));
    handle.on('contextrestored', () => log('contextrestored: redrawn from the data stores'));
  };

  const handleError = (error: ChartGLError) => {
    log(`onError: ${error.code}`);
  };

  const handleLoseClick = () => {
    chartRef.current?.plugin('contextControl')?.lose();
  };

  const handleRestoreClick = () => {
    chartRef.current?.plugin('contextControl')?.restore();
  };

  // Appending while the context is lost works: the points are drawn once the context comes back.
  const handleAppendClick = () => {
    const chart = chartRef.current;
    if (chart === null) return;
    const stream = streamRef.current;
    const x = new Float64Array(APPEND);
    const y = new Float32Array(APPEND);
    for (let index = 0; index < APPEND; index++) {
      stream.lastY += Math.random() - 0.5;
      x[index] = stream.nextX++;
      y[index] = stream.lastY;
    }
    chart.series('walk').append({ x, y });
    chart.update();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-56 w-full"
        accessibleName="A random walk of 200,000 points, used to simulate a lost WebGL context"
        plugins={PLUGINS}
        series={SERIES}
        onReady={handleReady}
        onError={handleError}
        // Shown in place of the chart when the browser can't create a WebGL2 context at all.
        fallback={<p className="p-4 text-sm">This chart needs WebGL2, which this browser doesn&apos;t provide.</p>}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleLoseClick} className={BUTTON_CLASS}>
          Lose the context
        </button>
        <button type="button" onClick={handleAppendClick} className={BUTTON_CLASS}>
          Append {APPEND.toLocaleString('en')} points
        </button>
        <button type="button" onClick={handleRestoreClick} className={BUTTON_CLASS}>
          Restore the context
        </button>
      </div>
      <ol aria-live="polite" className="list-inside list-decimal text-sm">
        {events.map((event, index) => (
          <li key={index}>{event}</li>
        ))}
      </ol>
    </div>
  );
}
