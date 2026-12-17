'use client';

import { useMemo, useState } from 'react';

import { ChartGL, chartZoom, createRecordsStore, lineChart, pieChart } from 'chart-gl';

import type { ChartGLError, SeriesDefinition } from 'chart-gl';

const SERIES: SeriesDefinition[] = [
  {
    id: 'shares',
    name: 'Shares',
    data: createRecordsStore(['A', 'B', 'C', 'D', 'E', 'F'].map((label, index) => ({ label, value: 10 + index * 6 }))),
  },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

/** The mistake the example makes on purpose: a plugin that can't work on a polar chart. */
type Mistake = 'none' | 'zoom' | 'line';

interface ReportedError {
  id: number;
  code: string;
  message: string;
}

export function ConceptErrorsReport() {
  const [mistake, setMistake] = useState<Mistake>('none');
  const [errors, setErrors] = useState<ReportedError[]>([]);

  // Memoised, so re-rendering to show an error doesn't hand the chart the same array again: a
  // rejected plugin is reported each time the chart receives a new plugin array holding it.
  const plugins = useMemo(() => {
    if (mistake === 'zoom') return [pieChart(), chartZoom()];
    if (mistake === 'line') return [pieChart(), lineChart()];
    return [pieChart()];
  }, [mistake]);

  // Errors are rare: React state is fine for them. Branch on `code`, never on the message.
  const handleError = (error: ChartGLError) => {
    setErrors((current) => [...current, { id: current.length, code: error.code, message: error.message }]);
  };

  const handleZoomClick = () => {
    setMistake('zoom');
  };

  const handleLineClick = () => {
    setMistake('line');
  };

  const handleFixClick = () => {
    setMistake('none');
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-56 w-full"
        accessibleName="Six shares drawn as a pie chart"
        plugins={plugins}
        series={SERIES}
        onError={handleError}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleZoomClick} className={BUTTON_CLASS}>
          Install chartZoom (Cartesian only)
        </button>
        <button type="button" onClick={handleLineClick} className={BUTTON_CLASS}>
          Add lineChart (a Cartesian chart type)
        </button>
        <button type="button" onClick={handleFixClick} className={BUTTON_CLASS}>
          Remove the mistake
        </button>
      </div>
      <div aria-live="polite" className="text-sm">
        {errors.length === 0 ? (
          <p>No error reported yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {errors.map((error) => (
              <li key={error.id}>
                <code className="font-semibold">{error.code}</code>: {error.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
