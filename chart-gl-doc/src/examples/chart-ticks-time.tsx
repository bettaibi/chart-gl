'use client';

import { useRef } from 'react';

import { ChartGL, chartTicks, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition, ViewportOptions } from 'chart-gl';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Monday 5 January 2026, 00:00 UTC. */
const START = Date.UTC(2026, 0, 5);
/** One sample every 10 minutes for a week. */
const POINTS = (7 * DAY) / (10 * MINUTE);

// On a time axis, x values are milliseconds since the epoch.
const X = Float64Array.from({ length: POINTS }, (_, index) => START + index * 10 * MINUTE);
const SERIES: SeriesDefinition[] = [
  {
    id: 'temperature',
    name: 'Temperature',
    data: { x: X, y: Float32Array.from(X, (x) => 18 + 6 * Math.sin(((x - START) / DAY) * 2 * Math.PI - Math.PI / 2)) },
  },
];

// A module constant, so the viewport option never changes after mount.
const VIEWPORT: ViewportOptions = { x: { type: 'time' } };

interface ViewButton {
  label: string;
  domain: readonly [number, number] | undefined;
}

const VIEWS: ViewButton[] = [
  { label: 'Whole week', domain: undefined },
  { label: 'Wednesday', domain: [START + 2 * DAY, START + 3 * DAY] },
  { label: 'Two hours', domain: [START + 2 * DAY + 12 * HOUR, START + 2 * DAY + 14 * HOUR] },
];

export function ChartTicksTime() {
  const chartRef = useRef<ChartGLHandle>(null);

  const handleViewClick = (domain: ViewButton['domain']) => {
    const viewport = chartRef.current?.viewport;
    if (viewport === undefined) return;
    // `reset()` returns to the initial view: here, the whole week.
    if (domain === undefined) viewport.reset();
    else viewport.request({ x: domain });
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        padding={{ right: 30 }}
        accessibleName="A week of temperature readings on a time axis"
        plugins={[lineChart(), chartTicks()]}
        series={SERIES}
        viewport={VIEWPORT}
      />
      <div className="flex flex-wrap gap-2">
        {VIEWS.map((view) => (
          <button
            key={view.label}
            type="button"
            onClick={() => handleViewClick(view.domain)}
            className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {view.label}
          </button>
        ))}
      </div>
    </div>
  );
}
