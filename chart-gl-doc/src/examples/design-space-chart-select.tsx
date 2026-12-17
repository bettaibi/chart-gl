'use client';

import { useState } from 'react';

import { ChartGL, chartSelect, designSpaceChart } from 'chart-gl';

import type { SelectEvent, SeriesDefinition } from 'chart-gl';

const CANDIDATES = 20_000;
const CLUSTERS = 6;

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

/** Stand-in candidate designs: Gaussian clusters with a synthetic efficiency metric. */
function candidates() {
  const random = seededRandom(43);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const x = new Float64Array(CANDIDATES);
  const y = new Float32Array(CANDIDATES);
  const efficiency = new Float32Array(CANDIDATES);
  for (let index = 0; index < CANDIDATES; index++) {
    const cluster = Math.floor(random() * CLUSTERS);
    const angle = (cluster / CLUSTERS) * 2 * Math.PI;
    const px = Math.cos(angle) * 25 + gaussian() * 4;
    const py = Math.sin(angle) * 25 + gaussian() * 4;
    x[index] = px;
    y[index] = py;
    efficiency[index] = 0.55 + 0.3 * Math.tanh((px + py) / 30) + gaussian() * 0.04;
  }
  return { x, y, color: efficiency };
}

const DATA = candidates();
const SERIES: SeriesDefinition[] = [{ id: 'candidates', name: 'Candidates', data: DATA }];

const designId = (index: number) => `D-${String(index + 1).padStart(5, '0')}`;

/** The selected designs' count, mean efficiency and best design: looked up by index in the app's own arrays. */
function summarize(indices: Uint32Array): string {
  let total = 0;
  let best = indices[0];
  for (const index of indices) {
    total += DATA.color[index];
    if (DATA.color[index] > DATA.color[best]) best = index;
  }
  const mean = total / indices.length;
  return `${indices.length.toLocaleString('en')} designs selected, mean efficiency ${mean.toFixed(3)}. Best: ${designId(best)} at ${DATA.color[best].toFixed(3)}.`;
}

export function DesignSpaceChartSelect() {
  const [summary, setSummary] = useState('No designs selected.');

  const handleSelect = ({ selection }: SelectEvent) => {
    const indices = selection.get('candidates');
    setSummary(indices === undefined || indices.length === 0 ? 'No designs selected.' : summarize(indices));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="20,000 candidate designs in six clusters, coloured by efficiency. Hold Alt or Option and drag to draw a box around designs to select them; press Escape or click the plot to clear the selection."
        plugins={[designSpaceChart(), chartSelect({ shape: 'box' })]}
        series={SERIES}
        onSelect={handleSelect}
      />
      <p aria-live="polite" className="text-sm">
        {summary}
      </p>
    </div>
  );
}
