'use client';

import { useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartLegend, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const POINTS = 300;

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
// No series sets a colour, so each takes the theme palette's colour for its position.
const SERIES: SeriesDefinition[] = [
  { id: 'cpu', name: 'CPU', data: { x: X, y: Float32Array.from(X, (x) => 50 + 30 * Math.sin(x / 30)) } },
  { id: 'memory', name: 'Memory', data: { x: X, y: Float32Array.from(X, (x) => 40 + 20 * Math.cos(x / 45)) } },
  { id: 'disk', name: 'Disk', data: { x: X, y: Float32Array.from(X, (x) => 20 + 10 * Math.sin(x / 12)) } },
];

type HostTheme = 'light' | 'dark';

// The host app's two themes, as plain CSS on the element around the chart. Written here as
// Tailwind arbitrary properties; the light one compiles to:
//   .light { background: #ffffff; color: #1f2937; --chartgl-grid-color: #e5e7eb;
//            --chartgl-palette: #2563eb, #db2777, #16a34a; … }
const THEME_CLASSES: Record<HostTheme, string> = {
  light:
    'bg-white text-gray-800 [--chartgl-grid-color:#e5e7eb] [--chartgl-palette:#2563eb,#db2777,#16a34a] ' +
    '[--chartgl-overlay-background:#ffffff] [--chartgl-overlay-text-color:#1f2937] [--chartgl-overlay-border-color:#d1d5db]',
  dark:
    'bg-slate-900 text-slate-200 [--chartgl-grid-color:#334155] [--chartgl-palette:#60a5fa,#f472b6,#4ade80] ' +
    '[--chartgl-overlay-background:#1e293b] [--chartgl-overlay-text-color:#f1f5f9] [--chartgl-overlay-border-color:#475569]',
};

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ConceptTheming() {
  const [theme, setTheme] = useState<HostTheme>('light');
  const [refreshesAutomatically, setRefreshesAutomatically] = useState(true);
  const chartRef = useRef<ChartGLHandle>(null);
  const autoInputId = useId();

  // The chart doesn't watch CSS: once the new class is in the DOM, ask it to read the theme again.
  useLayoutEffect(() => {
    if (refreshesAutomatically) chartRef.current?.refreshTheme();
    // Only a theme switch refreshes: turning the checkbox on doesn't.
  }, [theme]);

  const handleThemeClick = () => {
    setTheme((current) => (current === 'light' ? 'dark' : 'light'));
  };

  const handleAutoChange = (event: ChangeEvent<HTMLInputElement>) => {
    setRefreshesAutomatically(event.target.checked);
  };

  const handleRefreshClick = () => {
    chartRef.current?.refreshTheme();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <div className={`rounded-md p-3 ${THEME_CLASSES[theme]}`}>
        <ChartGL
          ref={chartRef}
          className="h-64 w-full"
          accessibleName="CPU, memory and disk use over 300 seconds, in the host app's theme"
          plugins={[chartGrid(), lineChart({ lineWidth: 2 }), chartTicks(), chartTooltip(), chartLegend()]}
          series={SERIES}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <button type="button" onClick={handleThemeClick} className={BUTTON_CLASS}>
          {theme === 'light' ? 'Switch the host to dark' : 'Switch the host to light'}
        </button>
        <div className="flex items-center gap-2">
          <input id={autoInputId} type="checkbox" checked={refreshesAutomatically} onChange={handleAutoChange} />
          <label htmlFor={autoInputId}>Call refreshTheme() after switching</label>
        </div>
        <button type="button" onClick={handleRefreshClick} className={BUTTON_CLASS}>
          refreshTheme()
        </button>
      </div>
    </div>
  );
}
