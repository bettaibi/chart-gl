'use client';

import { useMemo } from 'react';

import { ChartGL, chartLegend, chartTooltip, createRecordsStore, pieChart } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatter } from 'chart-gl';

/** The tooltip's value cell: the slice's value and its share of the visible total. */
const formatShare: TooltipValueFormatter = (value, { hit }) =>
  `${value.toLocaleString()} (${Math.round(hit.values.percent)}%)`;

// A module constant: inline plugin arrays are fine too, since the chart diffs them by name.
const PLUGINS = [pieChart(), chartTooltip({ valueFormat: formatShare }), chartLegend()];

export function PieChartMinimal() {
  // A store belongs to one series of one chart, so each mounted chart gets its own.
  const series = useMemo<SeriesDefinition[]>(
    () => [
      {
        id: 'sources',
        name: 'Training data by source',
        data: createRecordsStore([
          { label: 'Web pages', value: 50 },
          { label: 'Books', value: 30 },
          { label: 'Code', value: 20 },
        ]),
      },
    ],
    [],
  );

  return (
    <ChartGL
      className="h-80 w-full"
      accessibleName="Training data by source: web pages 50%, books 30%, code 20%. Hover a slice to read its value and share, and use the legend to show or hide each source."
      plugins={PLUGINS}
      series={series}
    />
  );
}
