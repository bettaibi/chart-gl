'use client';

import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartTooltip, createRecordsStore, radarChart } from 'chart-gl';

import type { SeriesDefinition, ViewportState } from 'chart-gl';

/** Benchmark tasks: the radar's dimensions. */
const TASKS = ['Reasoning', 'Coding', 'Math', 'Reading', 'Translation', 'Summarization'];

/** Points out of 100 per task, for three model sizes, in the order of TASKS. */
const MODELS: readonly { readonly id: string; readonly name: string; readonly points: readonly number[] }[] = [
  { id: 'large', name: 'Large', points: [88, 81, 76, 85, 79, 83] },
  { id: 'medium', name: 'Medium', points: [67, 58, 49, 71, 63, 66] },
  { id: 'small', name: 'Small', points: [41, 35, 22, 52, 47, 44] },
];

type RingShape = 'polygon' | 'circle';

const RING_SHAPES: readonly { readonly value: RingShape; readonly label: string }[] = [
  { value: 'polygon', label: 'Polygon rings' },
  { value: 'circle', label: 'Circle rings' },
];

/** The radial scale the chart committed: the polar radius axis' domain. */
function describeScale(state: ViewportState): string {
  if (state.coordinateSystem !== 'polar') return '';
  const [lower, upper] = state.radius.domain;
  return `${lower.toLocaleString()} to ${upper.toLocaleString()}`;
}

export function RadarChartLegend() {
  const [ringShape, setRingShape] = useState<RingShape>('polygon');
  const [isFixed, setIsFixed] = useState(false);
  const scaleRef = useRef<HTMLOutputElement>(null);
  const shapeId = useId();
  const fixedId = useId();

  // A store belongs to one series of one chart, so each mounted chart gets its own.
  const series = useMemo<SeriesDefinition[]>(
    () =>
      MODELS.map((model) => ({
        id: model.id,
        name: model.name,
        data: createRecordsStore(TASKS.map((label, index) => ({ label, value: model.points[index] }))),
      })),
    [],
  );

  // The radar writes its scale to the viewport's radius axis, so the scale shows up here. Written
  // straight to the output, so a rescale doesn't re-render the example.
  const handleViewportChange = (state: ViewportState) => {
    if (scaleRef.current !== null) scaleRef.current.textContent = describeScale(state);
  };

  const handleShapeChange = (event: ChangeEvent<HTMLInputElement>) => {
    setRingShape(event.target.value as RingShape);
  };

  const handleFixedChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsFixed(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-96 w-full"
        accessibleName="Benchmark points out of 100 for a large, a medium and a small model across six tasks. Use the legend to hide a model: without a fixed maximum, the rings rescale to the models still shown."
        // New options on every render are applied by the radar's `update`: it isn't reinstalled.
        plugins={[radarChart({ ringShape, max: isFixed ? 100 : undefined }), chartTooltip(), chartLegend()]}
        series={series}
        onViewportChange={handleViewportChange}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <fieldset className="flex items-center gap-4">
          <legend className="sr-only">Ring shape</legend>
          {RING_SHAPES.map((option) => (
            <div key={option.value} className="flex items-center gap-1.5">
              <input
                id={`${shapeId}-${option.value}`}
                type="radio"
                name={shapeId}
                value={option.value}
                checked={ringShape === option.value}
                onChange={handleShapeChange}
              />
              <label htmlFor={`${shapeId}-${option.value}`}>{option.label}</label>
            </div>
          ))}
        </fieldset>
        <div className="flex items-center gap-1.5">
          <input id={fixedId} type="checkbox" checked={isFixed} onChange={handleFixedChange} />
          <label htmlFor={fixedId}>Fix the maximum at 100</label>
        </div>
        <p>
          Radial scale: <output ref={scaleRef} className="font-mono" />
        </p>
      </div>
    </div>
  );
}
