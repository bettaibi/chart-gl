'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { accuracyCurve, ChartGL, chartLegend, chartTicks, chartTooltip } from 'chart-gl';

import type { SeriesDefinition, TooltipValueFormatContext } from 'chart-gl';

const STEPS = 10_000;

/** mulberry32: a tiny seeded generator, so the page shows the same runs on every visit. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface RunShape {
  readonly seed: number;
  /** Accuracy before training, and the plateau it rises to. */
  readonly floor: number;
  readonly ceiling: number;
  /** The step where accuracy is halfway up, and how steeply it rises there. */
  readonly midpoint: number;
  readonly scale: number;
}

/**
 * A noisy logistic accuracy curve, with a band of mean ± one standard deviation across seeds that
 * narrows as training converges. The library computes no statistics: a real dashboard supplies
 * these bounds from its own runs.
 */
function trainingRun({ seed, floor, ceiling, midpoint, scale }: RunShape) {
  const random = seededRandom(seed);
  const metric = new Float32Array(STEPS);
  const lower = new Float32Array(STEPS);
  const upper = new Float32Array(STEPS);
  for (let step = 0; step < STEPS; step++) {
    const mean = floor + (ceiling - floor) / (1 + Math.exp(-(step - midpoint) / scale));
    const spread = 0.012 + 0.06 * Math.exp(-step / 2_500);
    metric[step] = mean + (random() - 0.5) * spread;
    lower[step] = Math.max(0, mean - spread);
    upper[step] = Math.min(1, mean + spread);
  }
  return { metric, lower, upper };
}

// Typed arrays are adopted by reference: the chart keeps these very arrays, so never write to them
// afterwards. Module constants also keep their identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: STEPS }, (_, step) => step);
const BASELINE = trainingRun({ seed: 1, floor: 0.1, ceiling: 0.86, midpoint: 2_200, scale: 700 });
const WARMUP = trainingRun({ seed: 2, floor: 0.1, ceiling: 0.91, midpoint: 1_600, scale: 550 });
const HIGH_LR = trainingRun({ seed: 3, floor: 0.1, ceiling: 0.8, midpoint: 900, scale: 300 });

const SERIES: SeriesDefinition[] = [
  // A run with a band: `y` is the metric, then the band's lower and upper bounds.
  { id: 'baseline', name: 'Baseline', data: { x: X, y: [BASELINE.metric, BASELINE.lower, BASELINE.upper] } },
  { id: 'warmup', name: 'LR warm-up', data: { x: X, y: [WARMUP.metric, WARMUP.lower, WARMUP.upper] } },
  // A run without a band: `y` is the metric alone.
  { id: 'high-lr', name: 'High LR (one seed)', data: { x: X, y: HIGH_LR.metric } },
];

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

// The tooltip shows each run's metric; a run with a band also gives `lower` and `upper` in its hit.
// What a formatter returns is shown as text, never parsed as HTML.
const formatAccuracy = (value: number, { hit }: TooltipValueFormatContext) => {
  const { lower, upper } = hit.values;
  return lower === undefined || upper === undefined
    ? percent(value)
    : `${percent(value)} (${percent(lower)} to ${percent(upper)})`;
};

export function AccuracyCurveRuns() {
  const [bandOpacity, setBandOpacity] = useState(0.25);
  const opacityInputId = useId();

  const handleOpacityChange = (event: ChangeEvent<HTMLInputElement>) => {
    setBandOpacity(Number(event.target.value));
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-80 w-full"
        accessibleName="Validation accuracy over 10,000 training steps for three runs, two with a band of one standard deviation. Hover to compare the runs at a step; use the legend to show or hide each run."
        // Changing bandOpacity calls the plugin's update: nothing is uploaded again, the bands are
        // only redrawn.
        plugins={[
          accuracyCurve({ bandOpacity }),
          chartTicks(),
          chartTooltip({ xLabel: 'Step', valueFormat: formatAccuracy }),
          chartLegend(),
        ]}
        series={SERIES}
      />
      <div className="flex items-center gap-3 text-sm">
        <label htmlFor={opacityInputId}>Band opacity</label>
        <input
          id={opacityInputId}
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={bandOpacity}
          onChange={handleOpacityChange}
        />
        <output htmlFor={opacityInputId} className="font-mono">
          {bandOpacity.toFixed(2)}
        </output>
      </div>
    </div>
  );
}
