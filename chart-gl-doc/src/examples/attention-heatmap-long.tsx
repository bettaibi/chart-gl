'use client';

import { useMemo, useRef } from 'react';

import { attentionHeatmap, ChartGL, chartPan, chartTicks, chartTooltip, chartZoom, createMatrixStore } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const LENGTH = 512;
const WORDS = ['data', 'model', 'layer', 'token', 'query', 'key', 'value', 'head', 'the', 'of', 'a', 'to'];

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

/** 512 stand-in tokens, numbered so each one can be told apart on the axes. */
const TOKENS = Array.from({ length: LENGTH }, (_, index) => `${WORDS[index % WORDS.length]}#${index}`);

/**
 * Stand-in weights for a long sequence: each query attends to a few recent keys and to the first
 * token, softmaxed over the keys it may see (a causal mask). A real app passes its model's weights.
 */
function longAttention(): Float32Array {
  const random = seededRandom(512);
  const weights = new Float32Array(LENGTH * LENGTH);
  for (let query = 0; query < LENGTH; query++) {
    let total = 0;
    for (let key = 0; key <= query; key++) {
      const recent = Math.max(0, 4 - (query - key));
      weights[query * LENGTH + key] = Math.exp(random() + recent + (key === 0 ? 3 : 0));
      total += weights[query * LENGTH + key];
    }
    for (let key = 0; key <= query; key++) weights[query * LENGTH + key] /= total;
  }
  return weights;
}

/** Computed once, as a module constant: 262,144 weights. */
const WEIGHTS = longAttention();

const PLUGINS = [
  // Long rows spread their weight thin, about 0.01 to 0.06 per key, while the first rows' weights
  // reach 1. A fixed domain of 0 to 0.05 brings out the long rows; larger weights take the
  // high-end colour.
  attentionHeatmap({ colormap: 'magma', colorDomain: [0, 0.05] }),
  chartTicks(),
  chartTooltip({ xLabel: 'Key', valueFormat: (value) => value.toFixed(4) }),
  chartZoom(),
  chartPan(),
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function AttentionHeatmapLong() {
  const chartRef = useRef<ChartGLHandle>(null);
  // A store belongs to one series of one chart, so each mounted chart gets its own.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      {
        id: 'attention',
        name: '512 tokens',
        data: createMatrixStore({ values: WEIGHTS, rows: LENGTH, columns: LENGTH, rowLabels: TOKENS, columnLabels: TOKENS }),
      },
    ],
    [],
  );

  const handleCornerClick = () => {
    // Rows are centred on y = -row with row 0 at the top: the first 16 queries are y from -15.5 to 0.5.
    chartRef.current?.viewport.request({ x: [-0.5, 15.5], y: [-15.5, 0.5] });
  };

  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full max-w-[400px] flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-[400px] w-full"
        // Room on the left for query tokens as long as "query#100".
        padding={{ left: 80 }}
        accessibleName="Attention weights of a 512-token sequence. Scroll to zoom, drag to pan, and hover a cell to read the query token, the key token and the weight."
        plugins={PLUGINS}
        series={series}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={handleCornerClick} className={BUTTON_CLASS}>
          Zoom to the first 16 tokens
        </button>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset
        </button>
      </div>
    </div>
  );
}
