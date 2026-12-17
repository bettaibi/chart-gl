// The benchmark page's scenarios (FEAT-016). Each one declares its data sizes, its generator, its
// plugins and the Architecture §4 target it checks. To add a scenario, write a new
// BenchmarkScenario and append it to SCENARIOS: the page needs no other change, and existing
// scenarios stay as they are.
import {
  areaChart,
  attentionHeatmap,
  barChart,
  chartPan,
  chartZoom,
  createMatrixStore,
  designSpaceChart,
  lineChart,
  tsnePlot,
} from 'chart-gl';

import type { ChartGLHandle, ChartGLPlugin, SeriesDefinition } from 'chart-gl';

/** One data size a scenario offers, such as 10M points. */
export interface BenchmarkPreset {
  readonly id: string;
  /** Shown on the preset button, such as `10M points`. */
  readonly label: string;
  /** How many items to generate: points, bars or cells. */
  readonly size: number;
}

/** What a scenario's generator returns. */
export interface BenchmarkData {
  readonly series: SeriesDefinition[];
  /**
   * Appends `count` new points through the handle, continuing the data, and trims as many from
   * the head so the chart keeps the preset's size. Absent when the scenario can't stream.
   */
  readonly stream?: (handle: ChartGLHandle, count: number) => void;
}

export interface BenchmarkScenario {
  readonly id: string;
  /** Shown in the scenario selector. */
  readonly name: string;
  /** The Architecture §4 target this scenario checks, as the release check states it. */
  readonly target: string;
  /** The feature that owns this scenario and its throughput criterion. */
  readonly owner: string;
  readonly presets: readonly BenchmarkPreset[];
  /** The chart's plugins. The page may add `chartTooltip` after them. */
  plugins(): ChartGLPlugin[];
  /**
   * Generates `size` items in the browser. Long generators yield to the browser now and then,
   * reporting progress from 0 to 1, and stop when `signal` aborts.
   */
  generate(size: number, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<BenchmarkData>;
}

/** Points generated between two yields to the browser: about 10 ms of work. */
const CHUNK = 1_000_000;

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A random walk of `size` points, x = 0, 1, 2 …, in typed arrays: two allocations. */
async function randomWalk(size: number, onProgress: (fraction: number) => void, signal: AbortSignal) {
  const x = new Float64Array(size);
  const y = new Float32Array(size);
  let value = 0;
  for (let start = 0; start < size; start += CHUNK) {
    const end = Math.min(size, start + CHUNK);
    for (let index = start; index < end; index++) {
      x[index] = index;
      y[index] = value;
      value += Math.random() - 0.5;
    }
    onProgress(end / size);
    await yieldToBrowser();
    signal.throwIfAborted();
  }
  return { x, y, next: { x: size, y: value } };
}

const lineScenario: BenchmarkScenario = {
  id: 'line',
  name: 'Line chart: pan and zoom',
  target: 'Up to 10M points with pan and zoom at 60 fps: every frame within 16.7 ms',
  owner: 'FEAT-016',
  presets: [
    { id: '1m', label: '1M points', size: 1_000_000 },
    { id: '10m', label: '10M points', size: 10_000_000 },
  ],
  plugins: () => [lineChart(), chartZoom(), chartPan()],
  async generate(size, onProgress, signal) {
    const walk = await randomWalk(size, onProgress, signal);
    const next = walk.next;
    return {
      series: [{ id: 'walk', name: 'Random walk', data: { x: walk.x, y: walk.y } }],
      stream(handle, count) {
        const x = new Float64Array(count);
        const y = new Float32Array(count);
        for (let index = 0; index < count; index++) {
          x[index] = next.x++;
          y[index] = next.y;
          next.y += Math.random() - 0.5;
        }
        const series = handle.series('walk');
        series.append({ x, y });
        // A sliding window: the series keeps its size, so memory stays flat however long it runs.
        series.trimHead(count);
      },
    };
  },
};

/**
 * Appends `count` points continuing a random walk through the handle, and trims as many from the
 * head, so the series keeps its size.
 */
function streamWalk(next: { x: number; y: number }) {
  return (handle: ChartGLHandle, count: number) => {
    const x = new Float64Array(count);
    const y = new Float32Array(count);
    for (let index = 0; index < count; index++) {
      x[index] = next.x++;
      y[index] = next.y;
      next.y += Math.random() - 0.5;
    }
    const series = handle.series('walk');
    series.append({ x, y });
    // A sliding window: the series keeps its size, so memory stays flat however long it runs.
    series.trimHead(count);
  };
}

const areaScenario: BenchmarkScenario = {
  id: 'area',
  name: 'Area chart: pan and zoom',
  target: 'Up to 10M points with pan and zoom at 60 fps: every frame within 16.7 ms',
  owner: 'FEAT-017',
  presets: [
    { id: '1m', label: '1M points', size: 1_000_000 },
    { id: '10m', label: '10M points', size: 10_000_000 },
  ],
  plugins: () => [areaChart(), chartZoom(), chartPan()],
  async generate(size, onProgress, signal) {
    // The same walk as the line scenario, filled down to 0. It crosses 0 often, so the sweep also
    // exercises the fill on both sides of each crossing.
    const walk = await randomWalk(size, onProgress, signal);
    return {
      series: [{ id: 'walk', name: 'Random walk', data: { x: walk.x, y: walk.y } }],
      stream: streamWalk(walk.next),
    };
  },
};

/** `size` bars, one per category: x = 0, 1, 2 … and a value from 0 to 100 each. */
async function barValues(size: number, onProgress: (fraction: number) => void, signal: AbortSignal) {
  const x = new Float64Array(size);
  const y = new Float32Array(size);
  for (let start = 0; start < size; start += CHUNK) {
    const end = Math.min(size, start + CHUNK);
    for (let index = start; index < end; index++) {
      x[index] = index;
      y[index] = 50 + 40 * Math.sin(index / 5_000) + (Math.random() - 0.5) * 20;
    }
    onProgress(end / size);
    await yieldToBrowser();
    signal.throwIfAborted();
  }
  return { x, y };
}

const barScenario: BenchmarkScenario = {
  id: 'bar',
  name: 'Bar chart: pan and zoom',
  target: 'Up to 1M bars with pan and zoom at 60 fps: every frame within 16.7 ms',
  owner: 'FEAT-019',
  presets: [
    { id: '100k', label: '100k bars', size: 100_000 },
    { id: '1m', label: '1M bars', size: 1_000_000 },
  ],
  plugins: () => [barChart(), chartZoom(), chartPan()],
  async generate(size, onProgress, signal) {
    const bars = await barValues(size, onProgress, signal);
    let nextCategory = size;
    return {
      series: [{ id: 'bars', name: 'Bars', data: { x: bars.x, y: bars.y } }],
      stream(handle, count) {
        const x = new Float64Array(count);
        const y = new Float32Array(count);
        for (let index = 0; index < count; index++) {
          x[index] = nextCategory;
          y[index] = 50 + 40 * Math.sin(nextCategory / 5_000) + (Math.random() - 0.5) * 20;
          nextCategory++;
        }
        const series = handle.series('bars');
        series.append({ x, y });
        // A sliding window of categories: the series keeps its size.
        series.trimHead(count);
      },
    };
  },
};

/** Clusters in the scatter scenario: one category each. */
const CLUSTERS = 10;

/**
 * Writes `count` points of Gaussian clusters, in random order, into the arrays from `offset`:
 * cluster `i` is centred on a circle of radius 30 and has category `i`, as an embedding's classes.
 */
function fillClusters(x: Float64Array, y: Float32Array, category: Uint32Array, offset: number, count: number): void {
  for (let index = offset; index < offset + count; index++) {
    const cluster = Math.floor(Math.random() * CLUSTERS);
    const angle = (cluster / CLUSTERS) * 2 * Math.PI;
    // Box-Muller: a 2D standard normal offset from two uniform values, scaled per cluster.
    const radius = Math.sqrt(-2 * Math.log(1 - Math.random())) * (2 + (cluster % 4));
    const turn = 2 * Math.PI * Math.random();
    x[index] = Math.cos(angle) * 30 + Math.cos(turn) * radius;
    y[index] = Math.sin(angle) * 30 + Math.sin(turn) * radius;
    category[index] = cluster;
  }
}

/** `size` points in Gaussian clusters with a category column: a t-SNE embedding's shape. */
async function clusterPoints(size: number, onProgress: (fraction: number) => void, signal: AbortSignal) {
  const x = new Float64Array(size);
  const y = new Float32Array(size);
  const category = new Uint32Array(size);
  for (let start = 0; start < size; start += CHUNK) {
    const count = Math.min(CHUNK, size - start);
    fillClusters(x, y, category, start, count);
    onProgress((start + count) / size);
    await yieldToBrowser();
    signal.throwIfAborted();
  }
  return { x, y, category };
}

const scatterScenario: BenchmarkScenario = {
  id: 'scatter',
  name: 'Scatter (t-SNE plot): pan, zoom and hover',
  target: 'Up to 10M points with pan and zoom at 60 fps: every frame within 16.7 ms',
  owner: 'FEAT-023',
  presets: [
    { id: '1m', label: '1M points', size: 1_000_000 },
    { id: '10m', label: '10M points', size: 10_000_000 },
  ],
  plugins: () => [
    tsnePlot({ categories: Array.from({ length: CLUSTERS }, (_, index) => `Cluster ${index + 1}`) }),
    chartZoom(),
    chartPan(),
  ],
  async generate(size, onProgress, signal) {
    const points = await clusterPoints(size, onProgress, signal);
    // No `stream`: the page's streaming mode follows x as a time axis, which a point cloud isn't.
    // Streaming into a t-SNE plot is covered by its own page and by unit tests of the hover index.
    return { series: [{ id: 'embedding', name: 'Embedding', data: points }] };
  },
};

/**
 * `size` candidate designs: the scatter scenario's Gaussian clusters, plus a metric per point that
 * varies smoothly across the space, mapped to colour, and a second one, mapped to size.
 */
async function designPoints(size: number, onProgress: (fraction: number) => void, signal: AbortSignal) {
  const x = new Float64Array(size);
  const y = new Float32Array(size);
  const category = new Uint32Array(size);
  const color = new Float32Array(size);
  const pointSize = new Float32Array(size);
  for (let start = 0; start < size; start += CHUNK) {
    const count = Math.min(CHUNK, size - start);
    fillClusters(x, y, category, start, count);
    for (let index = start; index < start + count; index++) {
      color[index] = Math.tanh((x[index] + y[index]) / 30) + (Math.random() - 0.5) * 0.1;
      pointSize[index] = category[index] + Math.random() * 3;
    }
    onProgress((start + count) / size);
    await yieldToBrowser();
    signal.throwIfAborted();
  }
  // The category column isn't passed: the design-space scenario measures metric colour and size.
  return { x, y, color, size: pointSize };
}

const designSpaceScenario: BenchmarkScenario = {
  id: 'design-space',
  name: 'Design space: metric colour and size, pan, zoom and hover',
  target: 'Up to 10M points with pan and zoom at 60 fps: every frame within 16.7 ms',
  owner: 'FEAT-025',
  presets: [
    { id: '1m', label: '1M points', size: 1_000_000 },
    { id: '10m', label: '10M points', size: 10_000_000 },
  ],
  // Colour by the `color` metric through the theme's colormap, size by the `size` metric from 1 to
  // 4 px: small enough that 10M points keep the clusters' shape.
  plugins: () => [designSpaceChart({ sizeRange: [1, 4] }), chartZoom(), chartPan()],
  async generate(size, onProgress, signal) {
    const points = await designPoints(size, onProgress, signal);
    // No `stream`, as for the scatter scenario: a point cloud has no newest end for the view to follow.
    return { series: [{ id: 'candidates', name: 'Candidates', data: points }] };
  },
};

/** Rows of the attention matrix generated between two yields to the browser. */
const ATTENTION_ROWS_PER_CHUNK = 256;

/**
 * A synthetic `side` × `side` attention matrix, as a decoder head's: each query attends to the
 * first token and to a few recent keys, with noise, softmaxed under a causal mask, so keys after
 * the query have a weight of 0. One Float32Array of `side²` weights, plus a token per row and
 * column.
 */
async function attentionMatrix(side: number, onProgress: (fraction: number) => void, signal: AbortSignal) {
  const values = new Float32Array(side * side);
  for (let start = 0; start < side; start += ATTENTION_ROWS_PER_CHUNK) {
    const end = Math.min(side, start + ATTENTION_ROWS_PER_CHUNK);
    for (let query = start; query < end; query++) {
      const row = query * side;
      let total = 0;
      for (let key = 0; key <= query; key++) {
        const weight = Math.exp(Math.random() + Math.max(0, 4 - (query - key)) + (key === 0 ? 3 : 0));
        values[row + key] = weight;
        total += weight;
      }
      for (let key = 0; key <= query; key++) values[row + key] /= total;
    }
    onProgress(end / side);
    await yieldToBrowser();
    signal.throwIfAborted();
  }
  const tokens = Array.from({ length: side }, (_, index) => `t${index}`);
  return createMatrixStore({ values, rows: side, columns: side, rowLabels: tokens, columnLabels: tokens });
}

const attentionScenario: BenchmarkScenario = {
  id: 'attention',
  name: 'Attention heatmap: pan and zoom',
  target: 'A 4096 × 4096 matrix renders without DATA_TOO_LARGE; record the pan and zoom frame times',
  owner: 'FEAT-027',
  // `size` is the cell count; the matrix is square.
  presets: [
    { id: '1024', label: '1024 × 1024 cells', size: 1024 * 1024 },
    { id: '4096', label: '4096 × 4096 cells', size: 4096 * 4096 },
  ],
  plugins: () => [attentionHeatmap(), chartZoom(), chartPan()],
  async generate(size, onProgress, signal) {
    const matrix = await attentionMatrix(Math.round(Math.sqrt(size)), onProgress, signal);
    // No `stream`: a matrix is replaced whole, never appended to.
    return { series: [{ id: 'attention', name: 'Attention', data: matrix }] };
  },
};

/** Every scenario, in the order the selector lists them. */
export const SCENARIOS: readonly BenchmarkScenario[] = [
  lineScenario,
  areaScenario,
  barScenario,
  scatterScenario,
  designSpaceScenario,
  attentionScenario,
];
