'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartPan, chartTooltip, chartZoom, tsnePlot } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const CLASSES = ['airplane', 'automobile', 'bird', 'cat', 'deer', 'dog', 'frog', 'horse', 'ship', 'truck'];
const POINTS = 20_000;

/** mulberry32: a tiny seeded generator, so the page shows the same embedding on every visit. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Stand-in t-SNE output: one Gaussian cluster per class. The library doesn't compute t-SNE; a real
 * app passes the coordinates its own pipeline produced, such as scikit-learn's or openTSNE's.
 */
function embedding() {
  const random = seededRandom(7);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const centres = CLASSES.map((_, index) => {
    const angle = (index / CLASSES.length) * 2 * Math.PI;
    return [Math.cos(angle) * 30 + gaussian() * 6, Math.sin(angle) * 30 + gaussian() * 6];
  });
  const x = new Float64Array(POINTS);
  const y = new Float32Array(POINTS);
  const category = new Uint32Array(POINTS);
  for (let index = 0; index < POINTS; index++) {
    const cluster = Math.floor(random() * CLASSES.length);
    const spread = 3 + (cluster % 3);
    x[index] = centres[cluster][0] + gaussian() * spread;
    y[index] = centres[cluster][1] + gaussian() * spread;
    category[index] = cluster;
  }
  return { x, y, category };
}

// Typed arrays are adopted by reference: the chart keeps these very arrays, so never write to them
// afterwards. A module constant also keeps its identity across renders, so it's uploaded once.
const SERIES: SeriesDefinition[] = [{ id: 'test-set', name: 'Test set', data: embedding() }];

// A label per point, looked up by index: nothing is built per point. Labels are shown as text only.
const imageLabel = (_seriesId: string, index: number) => `test image #${index + 1}`;

// The tooltip's row value is the hit's `y`; show both embedding coordinates instead.
const formatCoordinates = (value: number, { hit }: TooltipValueFormatContext) =>
  `(${(hit.values.x ?? 0).toFixed(2)}, ${value.toFixed(2)})`;

export function TsnePlotClusters() {
  const [pointSize, setPointSize] = useState(3);
  const sizeInputId = useId();

  const handleSizeChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPointSize(Number(event.target.value));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="t-SNE embedding of 20,000 test images in ten classes, one colour per class. Scroll to zoom, drag to pan, hover a point to read its class and image, and use the legend to show or hide each class."
        // No chartTicks: embedding coordinates have no meaning, so a t-SNE plot shows no axis ticks.
        // Changing pointSize calls the plugin's update: nothing is uploaded again.
        plugins={[
          tsnePlot({ categories: CLASSES, pointSize }),
          chartTooltip({ xLabel: '', xFormat: () => 'Embedding', valueFormat: formatCoordinates, getPointLabel: imageLabel }),
          chartLegend(),
          chartZoom(),
          chartPan(),
        ]}
        series={SERIES}
      />
      <div className="flex items-center gap-3 text-sm">
        <label htmlFor={sizeInputId}>Point size</label>
        <input id={sizeInputId} type="range" min={1} max={12} step={1} value={pointSize} onChange={handleSizeChange} />
        <output htmlFor={sizeInputId} className="font-mono">
          {pointSize} px
        </output>
      </div>
    </div>
  );
}
