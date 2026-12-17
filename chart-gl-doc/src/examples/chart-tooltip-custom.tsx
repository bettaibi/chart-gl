'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartTicks, chartTooltip, lineChart } from 'chart-gl';

import type { Hit, SeriesDefinition } from 'chart-gl';

const STEPS = 400;

const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const SERIES: SeriesDefinition[] = [
  { id: 'accuracy', name: 'Accuracy', color: '#4e79a7', data: { x: X, y: Float32Array.from(X, (step) => 0.95 - 0.6 * Math.exp(-step / 70)) } },
  { id: 'f1', name: 'F1 score', color: '#e15759', data: { x: X, y: Float32Array.from(X, (step) => 0.9 - 0.65 * Math.exp(-step / 85)) } },
];
const SERIES_BY_ID = new Map(SERIES.map((series) => [series.id, series]));

type ContentKind = 'node' | 'string';

/** Builds the card once. Text goes in through `textContent` and colours through CSSOM, never as HTML. */
function createCard() {
  const card = document.createElement('div');
  card.style.setProperty('display', 'grid');
  card.style.setProperty('gap', '2px');
  card.style.setProperty('min-width', '140px');
  const title = document.createElement('strong');
  const rows = document.createElement('div');
  card.append(title, rows);
  return { card, title, rows };
}

export function ChartTooltipCustom() {
  const [contentKind, setContentKind] = useState<ContentKind>('node');
  const cardRef = useRef<ReturnType<typeof createCard> | null>(null);
  const kindSelectId = useId();

  // Called at most once per frame while something is under the pointer. It returns the same node
  // every time, updated in place, so the chart leaves it where it is.
  const buildContent = (hits: readonly Hit[]) => {
    if (contentKind === 'string') {
      // Shown literally: the tags are text, not markup.
      return `<b>Step ${hits[0].values.x}</b> is not bold: strings are text.`;
    }
    cardRef.current ??= createCard();
    const { card, title, rows } = cardRef.current;
    title.textContent = `Step ${hits[0].values.x}`;
    rows.replaceChildren(
      ...hits.map((hit) => {
        const series = SERIES_BY_ID.get(hit.seriesId);
        const row = document.createElement('div');
        row.style.setProperty('color', series?.color ?? 'inherit');
        row.textContent = `${series?.name ?? hit.seriesId}: ${(hit.values.y * 100).toFixed(1)}%`;
        return row;
      }),
    );
    return card;
  };

  const handleKindChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setContentKind(event.target.value as ContentKind);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-64 w-full"
        accessibleName="Accuracy and F1 score over 400 steps. Hover to read the values."
        // An inline function is not a change: the chart calls the newest one on the next hover.
        plugins={[lineChart(), chartTicks(), chartTooltip({ content: buildContent })]}
        series={SERIES}
      />
      <div className="flex items-center gap-2 text-sm">
        <label htmlFor={kindSelectId}>Content</label>
        <select
          id={kindSelectId}
          value={contentKind}
          onChange={handleKindChange}
          className="rounded-md border border-gray-300 bg-transparent px-2 py-1 dark:border-gray-700"
        >
          <option value="node">A DOM node</option>
          <option value="string">A string</option>
        </select>
      </div>
    </div>
  );
}
