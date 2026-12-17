'use client';

import { useId, useMemo, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartTooltip, createRecordsStore, pieChart } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatter, ValueRecord } from 'chart-gl';

/** GPU hours per stage of a training run, for three months. The last stage has its own colour. */
const MONTHS: readonly { readonly name: string; readonly stages: readonly ValueRecord[] }[] = [
  {
    name: 'January',
    stages: [
      { label: 'Pre-training', value: 1_200 },
      { label: 'Fine-tuning', value: 340 },
      { label: 'Evaluation', value: 150 },
      { label: 'Idle', value: 90, color: '#9ca3af' },
    ],
  },
  {
    name: 'February',
    stages: [
      { label: 'Pre-training', value: 600 },
      { label: 'Fine-tuning', value: 720 },
      { label: 'Evaluation', value: 260 },
      { label: 'Idle', value: 40, color: '#9ca3af' },
    ],
  },
  {
    name: 'March',
    stages: [
      // No pre-training this month: a zero-width slice that stays in the legend.
      { label: 'Pre-training', value: 0 },
      { label: 'Fine-tuning', value: 410 },
      { label: 'Evaluation', value: 520 },
      { label: 'Idle', value: 310, color: '#9ca3af' },
    ],
  },
];

type Shape = 'pie' | 'donut';

const SHAPES: readonly { readonly value: Shape; readonly label: string }[] = [
  { value: 'donut', label: 'Donut' },
  { value: 'pie', label: 'Pie' },
];

const formatHours: TooltipValueFormatter = (value, { hit }) =>
  `${value.toLocaleString()} h (${hit.values.percent.toFixed(1)}%)`;

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function PieChartDonut() {
  const [shape, setShape] = useState<Shape>('donut');
  const [hasGaps, setHasGaps] = useState(true);
  const [month, setMonth] = useState(0);
  const shapeId = useId();
  const gapsId = useId();

  // A new records store each month: the chart replaces the series' data and lays the slices out
  // again on the next frame. It stays mounted. Slices hidden in the legend stay hidden.
  const series = useMemo<SeriesDefinition[]>(
    () => [{ id: 'hours', name: `GPU hours, ${MONTHS[month].name}`, data: createRecordsStore(MONTHS[month].stages) }],
    [month],
  );

  const handleShapeChange = (event: ChangeEvent<HTMLInputElement>) => {
    setShape(event.target.value as Shape);
  };

  const handleGapsChange = (event: ChangeEvent<HTMLInputElement>) => {
    setHasGaps(event.target.checked);
  };

  const handleNextMonthClick = () => {
    setMonth((current) => (current + 1) % MONTHS.length);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-80 w-full"
        accessibleName={`GPU hours per training stage in ${MONTHS[month].name}, as a ${shape}. Hover a slice to read its hours and share, and use the legend to show or hide each stage.`}
        // New options on every render are applied by the pie's `update`: it isn't reinstalled.
        plugins={[
          pieChart({
            innerRadius: shape === 'donut' ? 0.6 : 0,
            padAngle: hasGaps ? 0.02 : 0,
            cornerRadius: hasGaps ? 4 : 0,
          }),
          chartTooltip({ valueFormat: formatHours }),
          chartLegend(),
        ]}
        series={series}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <fieldset className="flex items-center gap-4">
          <legend className="sr-only">Shape</legend>
          {SHAPES.map((option) => (
            <div key={option.value} className="flex items-center gap-1.5">
              <input
                id={`${shapeId}-${option.value}`}
                type="radio"
                name={shapeId}
                value={option.value}
                checked={shape === option.value}
                onChange={handleShapeChange}
              />
              <label htmlFor={`${shapeId}-${option.value}`}>{option.label}</label>
            </div>
          ))}
        </fieldset>
        <div className="flex items-center gap-1.5">
          <input id={gapsId} type="checkbox" checked={hasGaps} onChange={handleGapsChange} />
          <label htmlFor={gapsId}>Gaps and rounded corners</label>
        </div>
        <button type="button" onClick={handleNextMonthClick} className={BUTTON_CLASS}>
          Next month
        </button>
        <p>
          Showing <output className="font-semibold">{MONTHS[month].name}</output>
        </p>
      </div>
    </div>
  );
}
