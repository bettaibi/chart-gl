'use client';

import { useMemo, useRef } from 'react';

import {
  ChartGL,
  chartLabel,
  chartLegend,
  chartPan,
  chartTicks,
  chartTooltip,
  chartZoom,
  createColumnsStore,
  nucleotideLogoChart,
  nucleotideTooltipContent,
} from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition, TickFormatter, ViewportOptions } from 'chart-gl';

/** The scanned sequence's length, in bases. */
const LENGTH = 2_000;
/** Where the two motifs that matter most start, and how long they are. */
const MOTIFS = [
  { start: 412, length: 14 },
  { start: 1_318, length: 10 },
];
/** The window shown first: the first motif, with some sequence on each side. */
const FIRST_WINDOW: [number, number] = [399.5, 439.5];

/** A small seeded generator, so every visit shows the same scan. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/**
 * A synthetic in-silico mutagenesis scan: at each position, the change in a model's score when
 * the reference base is replaced by each of the other three. The reference base has no score, so
 * its column holds 0 there, which the chart reads as "no letter" and the tooltip as "ref".
 */
function createScan() {
  const random = createRandom(30);
  const x = new Float64Array(LENGTH);
  // One column per letter, in A, C, G, T order.
  const columns = [0, 1, 2, 3].map(() => new Float32Array(LENGTH));
  for (let index = 0; index < LENGTH; index++) {
    const position = index + 1;
    x[index] = position;
    const reference = Math.floor(random() * 4);
    const motif = MOTIFS.find((range) => position >= range.start && position < range.start + range.length);
    // Most mutations barely matter; inside a motif they break it, so the score drops sharply.
    const scale = motif === undefined ? 0.08 : 0.6;
    for (let letter = 0; letter < 4; letter++) {
      if (letter === reference) continue;
      const noise = (random() - 0.5) * 2 * scale;
      columns[letter][index] = motif === undefined ? noise : -Math.abs(noise) + (random() < 0.15 ? 0.25 : 0);
    }
  }
  return createColumnsStore({ x, y: columns }, { ordered: true });
}

/** Positions are whole numbers: label them as such, and leave ticks between two positions blank. */
const formatPositionTick: TickFormatter = (value, { axis, defaultLabel }) => {
  if (axis !== 'x') return defaultLabel;
  return Number.isInteger(value) ? value.toLocaleString() : '';
};

// Module constants keep their identity across renders, so nothing is reinstalled.
const PLUGINS = [
  nucleotideLogoChart(),
  chartTicks({ xFormat: formatPositionTick }),
  chartLabel({ xTitle: 'Position', yTitle: 'Δ score' }),
  // Zoom and pan along the sequence only: y stays fitted to the whole scan.
  chartZoom({ y: false }),
  chartPan({ y: false }),
  chartTooltip({ content: nucleotideTooltipContent() }),
  chartLegend(),
];

// Zooming in stops at two positions, as the legacy wrapper's `minDomainExtent: 2` did. The x axis
// starts on the first motif; y is `auto`, so it covers every whole stack and 0.
const VIEWPORT: ViewportOptions = { x: { domain: FIRST_WINDOW, minExtent: 2 } };

const BUTTON_CLASS =
  'rounded-md border border-gray-300 px-3 py-1.5 font-medium hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-gray-700 dark:hover:bg-gray-800';

export function NucleotideLogoChartScan() {
  const chartRef = useRef<ChartGLHandle>(null);
  // A store belongs to one series of one chart, so each mounted chart gets its own.
  const series = useMemo<SeriesDefinition[]>(() => [{ id: 'scan', name: 'Mutagenesis scan', data: createScan() }], []);

  const handleFirstMotifClick = () => {
    chartRef.current?.viewport.request({ x: FIRST_WINDOW });
  };

  const handleSecondMotifClick = () => {
    const { start, length } = MOTIFS[1];
    chartRef.current?.viewport.request({ x: [start - 12.5, start + length + 11.5] });
  };

  // Below 2 px per letter the logo draws nothing: the whole sequence shows an empty plot.
  const handleWholeClick = () => {
    chartRef.current?.viewport.request({ x: [0.5, LENGTH + 0.5] });
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-80 w-full"
        accessibleName="A sequence logo of a 2,000-base mutagenesis scan, showing positions 400 to 439. Each position stacks the letters A, C, G and T by their score change, positive above the baseline and negative below. Scroll with Ctrl or Command, or pinch, to zoom, and drag to pan along the sequence. Hover a position to read its scores."
        plugins={PLUGINS}
        series={series}
        viewport={VIEWPORT}
        padding={{ left: 60, bottom: 40, top: 10, right: 10 }}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={BUTTON_CLASS} onClick={handleFirstMotifClick}>
          First motif
        </button>
        <button type="button" className={BUTTON_CLASS} onClick={handleSecondMotifClick}>
          Second motif
        </button>
        <button type="button" className={BUTTON_CLASS} onClick={handleWholeClick}>
          Whole sequence
        </button>
      </div>
    </div>
  );
}
