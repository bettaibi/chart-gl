'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartPan, chartTooltip, chartZoom, designSpaceChart } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const CANDIDATES = 20_000;
const CLUSTERS = 6;

/** Colormaps offered below: any d3-scale-chromatic interpolator name works. */
const COLORMAPS = ['viridis', 'magma', 'plasma', 'cividis', 'turbo'];

/** mulberry32: a tiny seeded generator, so the page shows the same designs on every visit. */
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
 * Stand-in candidate designs: Gaussian clusters at precomputed 2D coordinates, with a synthetic
 * efficiency metric that varies smoothly across the space, and a mass. The library doesn't compute
 * coordinates: a real app passes the layout its own pipeline produced, such as a PCA or UMAP of the
 * design parameters.
 */
function candidates() {
  const random = seededRandom(25);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const centres = Array.from({ length: CLUSTERS }, (_, index) => {
    const angle = (index / CLUSTERS) * 2 * Math.PI;
    return [Math.cos(angle) * 25 + gaussian() * 4, Math.sin(angle) * 25 + gaussian() * 4];
  });
  const x = new Float64Array(CANDIDATES);
  const y = new Float32Array(CANDIDATES);
  const efficiency = new Float32Array(CANDIDATES);
  const mass = new Float32Array(CANDIDATES);
  for (let index = 0; index < CANDIDATES; index++) {
    const cluster = Math.floor(random() * CLUSTERS);
    const px = centres[cluster][0] + gaussian() * (3 + (cluster % 3) * 1.5);
    const py = centres[cluster][1] + gaussian() * (3 + (cluster % 3) * 1.5);
    x[index] = px;
    y[index] = py;
    // Better designs gather towards the upper right, with some noise.
    efficiency[index] = 0.55 + 0.3 * Math.tanh((px + py) / 30) + gaussian() * 0.04;
    mass[index] = 2 + cluster * 0.6 + random() * 3;
  }
  return { x, y, color: efficiency, size: mass };
}

// Typed arrays are adopted by reference: the chart keeps these very arrays, so never write to them
// afterwards. A module constant also keeps its identity across renders, so it's uploaded once.
const DATA = candidates();
const SERIES: SeriesDefinition[] = [{ id: 'candidates', name: 'Candidates', data: DATA }];

// Design IDs stay in the app, looked up by point index: nothing is stored per point in the chart.
const designId = (_seriesId: string, index: number) => `D-${String(index + 1).padStart(5, '0')}`;

// The tooltip's row value is the hit's `y`; show the two metrics the hit carries instead.
const formatMetrics = (_value: number, { hit }: TooltipValueFormatContext) =>
  `efficiency ${(hit.values.color ?? 0).toFixed(3)}, mass ${(hit.values.size ?? 0).toFixed(1)} kg`;

export function DesignSpaceChartMetric() {
  const [colormap, setColormap] = useState('viridis');
  const colormapId = useId();

  const handleColormapChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setColormap(event.target.value);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="20,000 candidate designs in six clusters, coloured by efficiency and sized by mass. Scroll to zoom, drag to pan, and hover a design to read its ID, efficiency and mass."
        // Changing the colormap calls the plugin's update: a small colour texture is rebuilt, and
        // no point data is uploaded again.
        plugins={[
          designSpaceChart({ colormap, sizeRange: [2, 8] }),
          chartTooltip({ xLabel: '', xFormat: () => 'Candidate design', valueFormat: formatMetrics, getPointLabel: designId }),
          chartLegend(),
          chartZoom(),
          chartPan(),
        ]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor={colormapId}>Colormap</label>
        <select
          id={colormapId}
          value={colormap}
          onChange={handleColormapChange}
          className="rounded-md border border-gray-300 bg-transparent px-2 py-1"
        >
          {COLORMAPS.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <span>Low efficiency takes the colormap's start, high efficiency its end.</span>
      </div>
    </div>
  );
}
