'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartPan, chartTooltip, chartZoom, designSpaceChart } from 'chart-gl';

import type { DesignSpaceColorBy, SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const CANDIDATES = 20_000;
const FAMILIES = ['Lattice', 'Truss', 'Shell', 'Foam', 'Honeycomb', 'Solid'];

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
 * Stand-in candidate designs: one Gaussian cluster per design family at precomputed 2D
 * coordinates, each with the family's index as its category and a synthetic efficiency metric.
 */
function candidates() {
  const random = seededRandom(31);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const x = new Float64Array(CANDIDATES);
  const y = new Float32Array(CANDIDATES);
  const category = new Uint32Array(CANDIDATES);
  const efficiency = new Float32Array(CANDIDATES);
  for (let index = 0; index < CANDIDATES; index++) {
    const family = Math.floor(random() * FAMILIES.length);
    const angle = (family / FAMILIES.length) * 2 * Math.PI;
    const px = Math.cos(angle) * 25 + gaussian() * 5;
    const py = Math.sin(angle) * 25 + gaussian() * 5;
    x[index] = px;
    y[index] = py;
    category[index] = family;
    efficiency[index] = 0.55 + 0.3 * Math.tanh((px - py) / 30) + gaussian() * 0.04;
  }
  return { x, y, category, color: efficiency };
}

const SERIES: SeriesDefinition[] = [{ id: 'candidates', name: 'Candidates', data: candidates() }];

const MODES: readonly { readonly value: DesignSpaceColorBy; readonly label: string }[] = [
  { value: 'category', label: 'By family' },
  { value: 'metric', label: 'By efficiency' },
];

const designId = (_seriesId: string, index: number) => `D-${String(index + 1).padStart(5, '0')}`;

// The tooltip's row value is the hit's `y`; show the efficiency the hit carries instead.
const formatEfficiency = (_value: number, { hit }: TooltipValueFormatContext) =>
  `efficiency ${(hit.values.color ?? 0).toFixed(3)}`;

export function DesignSpaceChartCategory() {
  const [colorBy, setColorBy] = useState<DesignSpaceColorBy>('category');
  const groupId = useId();

  const handleColorByChange = (event: ChangeEvent<HTMLInputElement>) => {
    setColorBy(event.target.value as DesignSpaceColorBy);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="20,000 candidate designs in six design families. Colour shows the family or the efficiency, as chosen below. Scroll to zoom, drag to pan, hover a design to read it, and use the legend to show or hide each family."
        // Both colour columns are on the GPU: switching colorBy uploads no point data.
        plugins={[
          designSpaceChart({ colorBy, categories: FAMILIES }),
          chartTooltip({ xLabel: '', xFormat: () => 'Candidate design', valueFormat: formatEfficiency, getPointLabel: designId }),
          chartLegend(),
          chartZoom(),
          chartPan(),
        ]}
        series={SERIES}
      />
      <fieldset className="flex flex-wrap items-center gap-4 text-sm">
        <legend className="sr-only">Colour the designs</legend>
        {MODES.map((mode) => (
          <div key={mode.value} className="flex items-center gap-1.5">
            <input
              id={`${groupId}-${mode.value}`}
              type="radio"
              name={groupId}
              value={mode.value}
              checked={colorBy === mode.value}
              onChange={handleColorByChange}
            />
            <label htmlFor={`${groupId}-${mode.value}`}>{mode.label}</label>
          </div>
        ))}
      </fieldset>
    </div>
  );
}
