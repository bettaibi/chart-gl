'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import {
  ChartGL,
  chartLabel,
  chartLegend,
  chartPan,
  chartTicks,
  chartTooltip,
  chartZoom,
  pcaVisualization,
} from 'chart-gl';

import type { PcaLoading, SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const CELL_TYPES = ['Type A', 'Type B', 'Type C'];
const VARIABLES = ['area', 'perimeter', 'roundness', 'intensity', 'texture'];
const SAMPLES = 3_000;

/** mulberry32: a tiny seeded generator, so the page shows the same data on every visit. */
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
 * Made-up measurements: five correlated variables per sample, driven by two hidden factors (size
 * and shape) plus noise, with each cell type shifted along them.
 */
function measurements() {
  const random = seededRandom(11);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  // How each variable follows the two factors: area and perimeter grow with size, roundness
  // follows shape, intensity follows both, texture mostly neither.
  const weights = [
    [1.0, 0.1],
    [0.9, -0.3],
    [-0.2, 1.0],
    [0.5, 0.6],
    [0.1, 0.2],
  ];
  const typeShift = [
    [-1.5, -0.5],
    [0.5, 1.4],
    [1.6, -1.0],
  ];
  const rows: number[][] = [];
  const category = new Uint32Array(SAMPLES);
  for (let sample = 0; sample < SAMPLES; sample++) {
    const type = Math.floor(random() * CELL_TYPES.length);
    const size = typeShift[type][0] + gaussian() * 0.7;
    const shape = typeShift[type][1] + gaussian() * 0.7;
    rows.push(weights.map(([onSize, onShape]) => onSize * size + onShape * shape + gaussian() * 0.35));
    category[sample] = type;
  }
  return { rows, category };
}

/** The eigenvalues and unit eigenvectors (as columns) of a symmetric matrix, by Jacobi rotations. */
function symmetricEigen(matrix: number[][]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let offDiagonal = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) offDiagonal += a[p][q] ** 2;
    if (offDiagonal < 1e-18) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]), vectors: v };
}

/**
 * PCA of the standardized measurements, computed here in the example: chart-gl doesn't compute
 * PCA. A real app passes what its own pipeline produced, such as scikit-learn's `PCA`.
 */
function pca() {
  const { rows, category } = measurements();
  const columns = VARIABLES.length;
  const mean = Array.from({ length: columns }, (_, j) => rows.reduce((sum, row) => sum + row[j], 0) / SAMPLES);
  const sd = Array.from({ length: columns }, (_, j) =>
    Math.sqrt(rows.reduce((sum, row) => sum + (row[j] - mean[j]) ** 2, 0) / (SAMPLES - 1)),
  );
  const standardized = rows.map((row) => row.map((value, j) => (value - mean[j]) / sd[j]));
  const covariance = Array.from({ length: columns }, (_, i) =>
    Array.from({ length: columns }, (_, j) => standardized.reduce((sum, row) => sum + row[i] * row[j], 0) / (SAMPLES - 1)),
  );
  const { values, vectors } = symmetricEigen(covariance);
  const order = values.map((_, index) => index).sort((a, b) => values[b] - values[a]);
  const total = values.reduce((sum, value) => sum + value, 0);
  // Component k (0-based) is eigenvector order[k]; its scores are the data projected onto it.
  const components = order.map((index) => {
    const direction = vectors.map((row) => row[index]);
    const scores = Float32Array.from(standardized, (row) => row.reduce((sum, value, j) => sum + value * direction[j], 0));
    return { direction, scores, ratio: values[index] / total };
  });
  return { components, category };
}

const RESULT = pca();
const PAIRS = { '1-2': [1, 2], '2-3': [2, 3] } as const;
type Pair = keyof typeof PAIRS;

// Typed arrays are adopted by reference: never write to them after passing them in. Each pair's
// series is built once, so switching back to it uploads nothing new to build.
const SERIES: Record<Pair, SeriesDefinition[]> = {
  '1-2': [{ id: 'cells', name: 'Cells', data: { x: RESULT.components[0].scores, y: RESULT.components[1].scores, category: RESULT.category } }],
  '2-3': [{ id: 'cells', name: 'Cells', data: { x: RESULT.components[1].scores, y: RESULT.components[2].scores, category: RESULT.category } }],
};

// Room for the axis titles below and left of the tick labels.
const PADDING = { bottom: 45, left: 60 };

const sampleLabel = (_seriesId: string, index: number) => `cell #${index + 1}`;

// The tooltip's row value is the hit's `y`; show both scores instead.
const formatScores = (value: number, { hit }: TooltipValueFormatContext) =>
  `(${(hit.values.x ?? 0).toFixed(2)}, ${value.toFixed(2)})`;

export function PcaVisualizationBiplot() {
  const [pair, setPair] = useState<Pair>('1-2');
  const [showLoadings, setShowLoadings] = useState(true);
  const pairId = useId();
  const biplotId = useId();

  const [first, second] = PAIRS[pair];
  // Loadings and ratios are small option values; recomputing them per render is cheap, and the
  // plugin compares them by content, so an unchanged list redraws nothing.
  const loadings = useMemo<PcaLoading[]>(
    () =>
      VARIABLES.map((label, j) => ({
        label,
        x: RESULT.components[first - 1].direction[j],
        y: RESULT.components[second - 1].direction[j],
      })),
    [first, second],
  );

  const handlePairChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setPair(event.target.value as Pair);
  };
  const handleBiplotChange = (event: ChangeEvent<HTMLInputElement>) => {
    setShowLoadings(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        padding={PADDING}
        accessibleName={`PCA of 3,000 cells in three types, principal component ${first} against ${second}, with loading arrows for five measurements. Scroll to zoom, drag to pan, hover a point to read its type and scores, and use the legend to show or hide each type.`}
        plugins={[
          pcaVisualization({
            categories: CELL_TYPES,
            explainedVariance: [RESULT.components[first - 1].ratio, RESULT.components[second - 1].ratio],
            components: [first, second],
            loadings,
            showLoadings,
          }),
          chartTicks(),
          chartLabel(),
          chartTooltip({ xLabel: '', xFormat: () => 'Scores', valueFormat: formatScores, getPointLabel: sampleLabel }),
          chartLegend(),
          chartZoom(),
          chartPan(),
        ]}
        series={SERIES[pair]}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <label htmlFor={pairId}>Components</label>
          <select id={pairId} value={pair} onChange={handlePairChange} className="rounded border px-2 py-1">
            <option value="1-2">PC1 and PC2</option>
            <option value="2-3">PC2 and PC3</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <input id={biplotId} type="checkbox" checked={showLoadings} onChange={handleBiplotChange} />
          <label htmlFor={biplotId}>Show loading arrows</label>
        </div>
      </div>
    </div>
  );
}
