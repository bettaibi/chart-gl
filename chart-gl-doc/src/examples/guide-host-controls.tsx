'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartTicks, chartTooltip, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const POINTS = 50_000;

/** A random walk of POINTS points. */
function walk(drift: number) {
  const y = new Float32Array(POINTS);
  for (let index = 1; index < POINTS; index++) y[index] = y[index - 1] + Math.random() - 0.5 + drift;
  return y;
}

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  { id: 'eu', name: 'Europe', data: { x: X, y: walk(0.002) } },
  { id: 'us', name: 'Americas', data: { x: X, y: walk(0) } },
  { id: 'apac', name: 'Asia-Pacific', data: { x: X, y: walk(-0.002) } },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:bg-gray-400';

export function GuideHostControls() {
  const chartRef = useRef<ChartGLHandle>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  // The picker owns visibility here: it's the only control that changes it, so its state is true.
  const [visible, setVisible] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(SERIES.map((series) => [series.id, true])),
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);

  // Fullscreen is a browser feature the host app opts into; some browsers, such as Safari on
  // iPhone, don't offer it for elements.
  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled);
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === frameRef.current);
      // The chart's ResizeObserver sees the new size too; resize() measures at once.
      chartRef.current?.resize();
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // 1. Reset zoom: back to the initial view, here every axis fitting the data.
  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  // 2. Series picker: visibility is a style change, so nothing is uploaded again.
  const handleSeriesChange = (event: ChangeEvent<HTMLInputElement>) => {
    const { value: id, checked } = event.target;
    chartRef.current?.series(id).setStyle({ visible: checked });
    setVisible((current) => ({ ...current, [id]: checked }));
  };

  // 3. Fullscreen: the host element grows with its container.
  const handleFullscreenClick = () => {
    if (document.fullscreenElement === frameRef.current) {
      void document.exitFullscreen();
    } else {
      void frameRef.current?.requestFullscreen();
    }
  };

  return (
    <div ref={frameRef} className="flex w-full flex-col gap-4 bg-white p-2 dark:bg-gray-950">
      <ChartGL
        ref={chartRef}
        className={isFullscreen ? 'min-h-0 w-full flex-1' : 'h-72 w-full'}
        accessibleName="Sales by region. Drag to pan; hold Ctrl or Command and scroll, or pinch, to zoom."
        plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom(), chartPan(), chartTooltip()]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset zoom
        </button>
        <fieldset className="flex flex-wrap items-center gap-4">
          <legend className="sr-only">Series</legend>
          {SERIES.map((series) => (
            <label key={series.id} className="flex items-center gap-2">
              <input type="checkbox" value={series.id} checked={visible[series.id]} onChange={handleSeriesChange} />
              {series.name}
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={handleFullscreenClick}
          disabled={!canFullscreen}
          className={BUTTON_CLASS}
        >
          {isFullscreen ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>
    </div>
  );
}
