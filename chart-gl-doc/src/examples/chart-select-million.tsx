'use client';

import { useState } from 'react';

import { ChartGL, chartLegend, chartPan, chartSelect, chartZoom, tsnePlot } from 'chart-gl';

import type { SelectEvent, SeriesDefinition } from 'chart-gl';

const POINTS = 1_000_000;
const CLUSTERS = 10;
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

// Plain drags pan, Ctrl/⌘ + wheel zooms, and Alt (Option) + drag selects: each gesture has its own modifier.
const PLUGINS = [tsnePlot({ categories: LABELS, pointSize: 2 }), chartLegend(), chartZoom(), chartPan(), chartSelect()];

export function ChartSelectMillion() {
  // The event carries indices, not points: keep only what the page shows.
  const [selectedCount, setSelectedCount] = useState<number | null>(null);

  const handleSelect = ({ selection }: SelectEvent) => {
    const indices = selection.get('embedding');
    setSelectedCount(indices === undefined || indices.length === 0 ? null : indices.length);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="One million points in ten Gaussian clusters, one colour per cluster. Hold Alt or Option and drag to select the points in a box; press Escape or click the plot to clear the selection. Drag to pan and scroll with Ctrl or Command to zoom."
        plugins={PLUGINS}
        series={SERIES}
        onSelect={handleSelect}
      />
      <p className="text-sm" aria-live="polite">
        {selectedCount === null
          ? 'No points selected. Hold Alt (Option on a Mac) and drag over the plot.'
          : `${selectedCount.toLocaleString('en')} of ${POINTS.toLocaleString('en')} points selected.`}
      </p>
    </div>
  );
}
