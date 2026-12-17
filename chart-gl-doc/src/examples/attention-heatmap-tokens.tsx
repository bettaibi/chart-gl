'use client';

import { useMemo } from 'react';

import { attentionHeatmap, ChartGL, chartPan, chartTicks, chartTooltip, chartZoom, createMatrixStore } from 'chart-gl';

import type { SeriesDefinition } from 'chart-gl';

const TOKENS = ['The', 'quick', 'brown', 'fox', 'jumps', 'over', 'the', 'lazy', 'dog', 'while', 'the', 'cat', 'sleeps', '.'];

/** mulberry32: a tiny seeded generator, so the page shows the same weights on every visit. */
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
 * A stand-in for one attention head of a decoder: random logits with a pull towards the previous
 * token, softmaxed over the keys each query may see. Keys after the query are masked by the causal
 * pattern, so their weight is 0. The library doesn't compute attention: a real app passes the
 * weights its model produced.
 */
function causalAttention(size: number): Float32Array {
  const random = seededRandom(27);
  const weights = new Float32Array(size * size);
  for (let query = 0; query < size; query++) {
    let total = 0;
    for (let key = 0; key <= query; key++) {
      const logit = random() * 2 + (key === query - 1 ? 3 : 0) + (key === 0 ? 1.5 : 0);
      weights[query * size + key] = Math.exp(logit);
      total += weights[query * size + key];
    }
    for (let key = 0; key <= query; key++) weights[query * size + key] /= total;
  }
  return weights;
}

// Row r holds query token r's weights over every key token. Computed once, as a module constant.
const WEIGHTS = causalAttention(TOKENS.length);

const PLUGINS = [
  attentionHeatmap(),
  chartTicks(),
  chartTooltip({ xLabel: 'Key', valueFormat: (value) => value.toFixed(3) }),
  chartZoom(),
  chartPan(),
];

export function AttentionHeatmapTokens() {
  // A store belongs to one series of one chart, so each mounted chart gets its own. It adopts the
  // Float32Array by reference, without copying, and is uploaded once.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      {
        id: 'attention',
        name: 'Layer 1, head 1',
        data: createMatrixStore({
          values: WEIGHTS,
          rows: TOKENS.length,
          columns: TOKENS.length,
          rowLabels: TOKENS,
          columnLabels: TOKENS,
        }),
      },
    ],
    [],
  );

  return (
    <ChartGL
      className="h-96 w-full"
      accessibleName="Attention weights of a 14-token sentence: query tokens down the left, key tokens along the bottom. Hover a cell to read the query token, the key token and the weight."
      plugins={PLUGINS}
      series={series}
    />
  );
}
