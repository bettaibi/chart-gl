'use client';

import { useEffect, useRef, useState } from 'react';

import { ChartGL, chartLegend, chartPan, chartTooltip, chartZoom, tsnePlot } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const POINTS = 1_000_000;
const CLUSTERS = 10;
/** Points appended, and trimmed from the head, per animation frame while streaming. */
const STREAM_RATE = 2_000;
const LABELS = Array.from({ length: CLUSTERS }, (_, index) => `Cluster ${index + 1}`);

/**
 * `count` points of Gaussian clusters in random order: cluster `i` sits on a circle and has
 * category `i`. Typed arrays throughout: three allocations, whatever the size.
 */
function clusters(count: number) {
  const x = new Float64Array(count);
  const y = new Float32Array(count);
  const category = new Uint32Array(count);
  for (let index = 0; index < count; index++) {
    const cluster = Math.floor(Math.random() * CLUSTERS);
    const angle = (cluster / CLUSTERS) * 2 * Math.PI;
    // Box-Muller: a 2D standard normal offset from two uniform values, scaled per cluster.
    const radius = Math.sqrt(-2 * Math.log(1 - Math.random())) * (2 + (cluster % 4));
    const turn = 2 * Math.PI * Math.random();
    x[index] = Math.cos(angle) * 30 + Math.cos(turn) * radius;
    y[index] = Math.sin(angle) * 30 + Math.sin(turn) * radius;
    category[index] = cluster;
  }
  return { x, y, category };
}

// Built once, when the page loads this example. The chart adopts the typed arrays: never write to them.
const SERIES: SeriesDefinition[] = [{ id: 'embedding', name: 'Embedding', data: clusters(POINTS) }];

const PLUGINS = [
  tsnePlot({ categories: LABELS, pointSize: 2 }),
  chartTooltip({ xLabel: '', xFormat: () => 'Embedding' }),
  chartLegend(),
  chartZoom(),
  chartPan(),
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function TsnePlotMillion() {
  const chartRef = useRef<ChartGLHandle>(null);
  const [isStreaming, setIsStreaming] = useState(false);

  // Streaming: each frame appends new points and trims as many from the head, so the cloud keeps a
  // million points. Each append uploads only the new points; hover sees them at once.
  useEffect(() => {
    if (!isStreaming) return undefined;
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const handle = chartRef.current;
      if (handle === null) return;
      const series = handle.series('embedding');
      series.append(clusters(STREAM_RATE));
      series.trimHead(STREAM_RATE);
      handle.update();
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [isStreaming]);

  const handleStreamClick = () => {
    setIsStreaming((current) => !current);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-96 w-full"
        accessibleName="One million points in ten Gaussian clusters, one colour per cluster. Scroll to zoom, drag to pan, hover a point to read its cluster, and use the legend to show or hide each cluster."
        plugins={PLUGINS}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleStreamClick} className={BUTTON_CLASS} aria-pressed={isStreaming}>
          {isStreaming ? 'Stop streaming' : 'Stream new points'}
        </button>
        <span>
          {isStreaming
            ? `Replacing ${STREAM_RATE.toLocaleString('en')} points per frame.`
            : `${POINTS.toLocaleString('en')} points.`}
        </span>
      </div>
    </div>
  );
}
