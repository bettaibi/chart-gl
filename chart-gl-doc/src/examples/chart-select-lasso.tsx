'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartSelect, tsnePlot } from 'chart-gl';

import type { SelectEvent, SelectionShape, SeriesDefinition } from 'chart-gl';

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
  const random = seededRandom(11);
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const x = new Float64Array(POINTS);
  const y = new Float32Array(POINTS);
  const category = new Uint32Array(POINTS);
  for (let index = 0; index < POINTS; index++) {
    const cluster = Math.floor(random() * CLASSES.length);
    const angle = (cluster / CLASSES.length) * 2 * Math.PI;
    x[index] = Math.cos(angle) * 30 + gaussian() * (3 + (cluster % 3));
    y[index] = Math.sin(angle) * 30 + gaussian() * (3 + (cluster % 3));
    category[index] = cluster;
  }
  return { x, y, category };
}

const DATA = embedding();
const SERIES: SeriesDefinition[] = [{ id: 'test-set', name: 'Test set', data: DATA }];

const SHAPES: readonly { readonly value: SelectionShape; readonly label: string }[] = [
  { value: 'lasso', label: 'Lasso' },
  { value: 'box', label: 'Box' },
];

/** How many selected points fall in each class, most first: looked up by index in the app's own arrays. */
function classCounts(indices: Uint32Array): string {
  const counts = new Array<number>(CLASSES.length).fill(0);
  for (const index of indices) counts[DATA.category[index]]++;
  return counts
    .map((count, cluster) => ({ count, name: CLASSES[cluster] }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)
    .map(({ count, name }) => `${name} ${count.toLocaleString('en')}`)
    .join(', ');
}

export function ChartSelectLasso() {
  const [shape, setShape] = useState<SelectionShape>('lasso');
  const [summary, setSummary] = useState('No points selected.');
  const shapeGroupId = useId();

  const handleShapeChange = (event: ChangeEvent<HTMLInputElement>) => {
    setShape(event.target.value as SelectionShape);
  };

  const handleSelect = ({ selection }: SelectEvent) => {
    const indices = selection.get('test-set');
    setSummary(
      indices === undefined || indices.length === 0
        ? 'No points selected.'
        : `${indices.length.toLocaleString('en')} points selected: ${classCounts(indices)}.`,
    );
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="t-SNE embedding of 20,000 test images in ten classes, one colour per class. Hold Alt or Option and drag to draw a selection; press Escape or click the plot to clear it."
        // Changing the shape option calls the plugin's update: nothing is reinstalled.
        plugins={[tsnePlot({ categories: CLASSES, pointSize: 3 }), chartLegend(), chartSelect({ shape })]}
        series={SERIES}
        onSelect={handleSelect}
      />
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <fieldset className="flex items-center gap-3">
          <legend className="sr-only">Selection shape</legend>
          {SHAPES.map((option) => (
            <div key={option.value} className="flex items-center gap-1.5">
              <input
                id={`${shapeGroupId}-${option.value}`}
                type="radio"
                name={shapeGroupId}
                value={option.value}
                checked={shape === option.value}
                onChange={handleShapeChange}
              />
              <label htmlFor={`${shapeGroupId}-${option.value}`}>{option.label}</label>
            </div>
          ))}
        </fieldset>
        <p aria-live="polite">{summary}</p>
      </div>
    </div>
  );
}
