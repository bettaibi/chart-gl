'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import { attentionHeatmap, ChartGL, chartTicks, chartTooltip, createMatrixStore } from 'chart-gl';

import type { AttentionHeatmapDomain, SeriesDefinition } from 'chart-gl';

const TOKENS = ['<s>', 'Attention', 'maps', 'show', 'which', 'tokens', 'each', 'token', 'reads', 'from', '.'];
const LAYERS = 4;
const HEADS = 4;
/** What each head attends to, by head index: the patterns real decoder heads often learn. */
const HEAD_PATTERNS = ['Previous token', 'First token', 'Same token', 'Recent tokens'];
const COLORMAPS = ['viridis', 'magma', 'blues', 'turbo'];
/** A fixed domain of 0 to 1 keeps colours comparable across heads; `auto` stretches each one. */
const DOMAINS: Readonly<Record<string, AttentionHeatmapDomain>> = { auto: 'auto', fixed: [0, 1] };

/** mulberry32: a tiny seeded generator, so each head shows the same weights on every visit. */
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
 * Stand-in weights for one head: random logits plus the head's pattern, sharper in later layers,
 * softmaxed over the keys each query may see (a causal mask, so later keys get 0). A real app
 * passes the weights its model produced: the library doesn't compute attention.
 */
function headWeights(layer: number, head: number, size: number): Float32Array {
  const random = seededRandom(1 + layer * HEADS + head);
  const sharpness = 1 + layer;
  const weights = new Float32Array(size * size);
  for (let query = 0; query < size; query++) {
    let total = 0;
    for (let key = 0; key <= query; key++) {
      let bonus = 0;
      if (head === 0 && key === query - 1) bonus = 3;
      if (head === 1 && key === 0) bonus = 3;
      if (head === 2 && key === query) bonus = 3;
      if (head === 3) bonus = Math.max(0, 3 - (query - key));
      weights[query * size + key] = Math.exp(random() * 1.5 + bonus * sharpness * 0.6);
      total += weights[query * size + key];
    }
    for (let key = 0; key <= query; key++) weights[query * size + key] /= total;
  }
  return weights;
}

const SELECT_CLASS = 'rounded-md border border-gray-300 bg-transparent px-2 py-1';

export function AttentionHeatmapHeads() {
  const [layer, setLayer] = useState(0);
  const [head, setHead] = useState(0);
  const [colormap, setColormap] = useState('viridis');
  const [domain, setDomain] = useState('fixed');
  const layerId = useId();
  const headId = useId();
  const colormapId = useId();
  const domainId = useId();

  // A new matrix store per head: passing it in `series` replaces the series' data, which uploads
  // that one texture again on the next frame. The chart and its WebGL context stay.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      {
        id: 'attention',
        name: `Layer ${layer + 1}, head ${head + 1}`,
        data: createMatrixStore({
          values: headWeights(layer, head, TOKENS.length),
          rows: TOKENS.length,
          columns: TOKENS.length,
          rowLabels: TOKENS,
          columnLabels: TOKENS,
        }),
      },
    ],
    [layer, head],
  );

  const handleLayerChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setLayer(Number(event.target.value));
  };
  const handleHeadChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setHead(Number(event.target.value));
  };
  const handleColormapChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setColormap(event.target.value);
  };
  const handleDomainChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setDomain(event.target.value);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="Attention weights of the selected layer and head. Choose a layer and a head below to switch matrices, and hover a cell to read the query token, the key token and the weight."
        // Changing the colormap or the domain calls the plugin's update: a small colour texture or
        // a uniform changes, and the matrix isn't uploaded again.
        plugins={[
          attentionHeatmap({ colormap, colorDomain: DOMAINS[domain] }),
          chartTicks(),
          chartTooltip({ xLabel: 'Key', valueFormat: (value) => value.toFixed(3) }),
        ]}
        series={series}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <div className="flex items-center gap-2">
          <label htmlFor={layerId}>Layer</label>
          <select id={layerId} value={layer} onChange={handleLayerChange} className={SELECT_CLASS}>
            {Array.from({ length: LAYERS }, (_, index) => (
              <option key={index} value={index}>
                {index + 1}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={headId}>Head</label>
          <select id={headId} value={head} onChange={handleHeadChange} className={SELECT_CLASS}>
            {HEAD_PATTERNS.map((pattern, index) => (
              <option key={pattern} value={index}>
                {index + 1}: {pattern}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={colormapId}>Colormap</label>
          <select id={colormapId} value={colormap} onChange={handleColormapChange} className={SELECT_CLASS}>
            {COLORMAPS.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={domainId}>Colour scale</label>
          <select id={domainId} value={domain} onChange={handleDomainChange} className={SELECT_CLASS}>
            <option value="fixed">Fixed, 0 to 1</option>
            <option value="auto">Auto, per head</option>
          </select>
        </div>
      </div>
    </div>
  );
}
