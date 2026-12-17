'use client';

import { useMemo } from 'react';

import { ChartGL, chartLegend, chartTooltip, createRecordsStore, radarChart } from 'chart-gl';

import type { RadarRingLabelFormatter, SeriesDefinition, TooltipValueFormatter } from 'chart-gl';

/** The evaluation metrics: the radar's dimensions, in the order of the first run. */
const METRICS = ['Accuracy', 'Precision', 'Recall', 'Robustness', 'Calibration', 'Speed'];

/** Each run's scores, from 0 to 1, in the order of METRICS. */
const RUNS: readonly { readonly id: string; readonly name: string; readonly scores: readonly number[] }[] = [
  { id: 'baseline', name: 'Baseline', scores: [0.82, 0.78, 0.74, 0.55, 0.7, 0.92] },
  { id: 'augmented', name: 'Augmented data', scores: [0.86, 0.81, 0.83, 0.79, 0.72, 0.88] },
  { id: 'distilled', name: 'Distilled', scores: [0.79, 0.84, 0.7, 0.62, 0.81, 0.97] },
];

const asPercent = (value: number) => `${Math.round(value * 100)}%`;

const formatRing: RadarRingLabelFormatter = (value) => asPercent(value);
const formatScore: TooltipValueFormatter = (value) => asPercent(value);

// A module constant: inline plugin arrays are fine too, since the chart diffs them by name.
// Scores run from 0 to 1, so the scale is fixed at 1 rather than following the best score.
const PLUGINS = [
  radarChart({ max: 1, ringLabelFormat: formatRing }),
  chartTooltip({ valueFormat: formatScore }),
  chartLegend(),
];

export function RadarChartRuns() {
  // A store belongs to one series of one chart, so each mounted chart gets its own.
  const series = useMemo<SeriesDefinition[]>(
    () =>
      RUNS.map((run) => ({
        id: run.id,
        name: run.name,
        data: createRecordsStore(METRICS.map((label, index) => ({ label, value: run.scores[index] }))),
      })),
    [],
  );

  return (
    <ChartGL
      className="h-96 w-full"
      accessibleName="Three training runs compared across six evaluation metrics, scored from 0 to 100%. Hover a vertex to read a run's score on a metric, and use the legend to show or hide each run."
      plugins={PLUGINS}
      series={series}
    />
  );
}
