'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartSelect, tsnePlot } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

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

/** Stand-in t-SNE output: one Gaussian cluster per class. */
function embedding() {
  const random = seededRandom(23);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const x = new Float64Array(POINTS);
  const y = new Float32Array(POINTS);
  const category = new Uint32Array(POINTS);
  for (let index = 0; index < POINTS; index++) {
    const cluster = Math.floor(random() * CLASSES.length);
    const angle = (cluster / CLASSES.length) * 2 * Math.PI;
    x[index] = Math.cos(angle) * 30 + gaussian() * 4;
    y[index] = Math.sin(angle) * 30 + gaussian() * 4;
    category[index] = cluster;
  }
  return { x, y, category };
}

const DATA = embedding();
const SERIES: SeriesDefinition[] = [{ id: 'test-set', name: 'Test set', data: DATA }];

// A module constant, so its literal types type the handle's plugin('chartSelect').
const PLUGINS = [tsnePlot({ categories: CLASSES, pointSize: 3 }), chartLegend(), chartSelect()] as const;

/** The indices of every point of one class, ascending: what a host app's own list would hold. */
function indicesOfClass(cluster: number): Uint32Array {
  let count = 0;
  for (const category of DATA.category) if (category === cluster) count++;
  const indices = new Uint32Array(count);
  for (let index = 0, next = 0; index < POINTS; index++) if (DATA.category[index] === cluster) indices[next++] = index;
  return indices;
}

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartSelectProgrammatic() {
  const chartRef = useRef<ChartGLHandle<typeof PLUGINS>>(null);
  const [cluster, setCluster] = useState(0);
  const [status, setStatus] = useState('No points selected.');
  const classSelectId = useId();

  const handleClassChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setCluster(Number(event.target.value));
  };

  // setSelection doesn't emit `select`: the page already knows what it set, so it reads it back.
  const handleSelectClick = () => {
    const select = chartRef.current?.plugin('chartSelect');
    if (select === undefined) return;
    select.setSelection(new Map([['test-set', indicesOfClass(cluster)]]));
    const count = select.getSelection().get('test-set')?.length ?? 0;
    setStatus(`${count.toLocaleString('en')} ${CLASSES[cluster]} points selected.`);
  };

  // clear() emits `select` with empty arrays, which onSelect below turns into the status.
  const handleClearClick = () => {
    chartRef.current?.plugin('chartSelect')?.clear();
  };

  const handleSelect = () => {
    const count = chartRef.current?.plugin('chartSelect')?.getSelection().get('test-set')?.length ?? 0;
    setStatus(count === 0 ? 'No points selected.' : `${count.toLocaleString('en')} points selected.`);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-96 w-full"
        accessibleName="t-SNE embedding of 20,000 test images in ten classes, one colour per class. Use the controls below to select every point of a class; hold Alt or Option and drag to select points with a box."
        plugins={PLUGINS}
        series={SERIES}
        onSelect={handleSelect}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor={classSelectId}>Class</label>
        <select
          id={classSelectId}
          value={cluster}
          onChange={handleClassChange}
          className="rounded-md border border-gray-300 bg-transparent px-2 py-1 dark:border-gray-700"
        >
          {CLASSES.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
        <button type="button" onClick={handleSelectClick} className={BUTTON_CLASS}>
          Select class
        </button>
        <button type="button" onClick={handleClearClick} className={BUTTON_CLASS}>
          Clear selection
        </button>
        <p aria-live="polite">{status}</p>
      </div>
    </div>
  );
}
