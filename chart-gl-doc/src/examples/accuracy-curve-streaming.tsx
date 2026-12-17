'use client';

import { useEffect, useRef, useState } from 'react';

import { accuracyCurve, ChartGL, chartLegend, chartTicks, chartTooltip } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition, ViewportOptions } from 'chart-gl';

/** How many steps the view shows: `follow` keeps this window on the newest steps. */
const WINDOW = 400;
/** One training step per run per tick: ten a second, faster than a real run, to see it move. */
const TICK_MS = 100;

interface LiveRun {
  readonly id: string;
  readonly name: string;
  /** The plateau accuracy, and how fast the run gets there. */
  readonly ceiling: number;
  readonly scale: number;
  /** Early stopping: the step after which the run gets no more steps. */
  readonly stopAt: number;
}

const RUNS: readonly LiveRun[] = [
  { id: 'run-a', name: 'Run A', ceiling: 0.9, scale: 120, stopAt: Infinity },
  { id: 'run-b', name: 'Run B', ceiling: 0.84, scale: 80, stopAt: Infinity },
  { id: 'run-c', name: 'Run C (stops early)', ceiling: 0.7, scale: 60, stopAt: 250 },
];

// Each run starts with zero steps and three empty columns, the metric and the band's lower and
// upper bounds, so every appended batch carries all three. A run with zero steps draws nothing.
// Module constants keep their identity across renders, so React never replaces a run's data.
const SERIES: SeriesDefinition[] = RUNS.map((run) => ({
  id: run.id,
  name: run.name,
  data: { x: new Float64Array(0), y: [new Float32Array(0), new Float32Array(0), new Float32Array(0)] },
}));
const NO_SERIES: SeriesDefinition[] = [];

const VIEWPORT: ViewportOptions = { x: { mode: 'follow', domain: [0, WINDOW] } };

const PLUGINS = [accuracyCurve({ bandOpacity: 0.25 }), chartTicks(), chartTooltip({ xLabel: 'Step' }), chartLegend()];

/** One step of a run: a noisy logistic metric, with a band that narrows as it converges. */
function nextStep(run: LiveRun, step: number) {
  const mean = 0.1 + (run.ceiling - 0.1) / (1 + Math.exp(-(step - 2 * run.scale) / run.scale));
  const spread = 0.015 + 0.06 * Math.exp(-step / 300);
  return {
    x: Float64Array.of(step),
    y: [
      Float32Array.of(mean + (Math.random() - 0.5) * spread),
      Float32Array.of(Math.max(0, mean - spread)),
      Float32Array.of(Math.min(1, mean + spread)),
    ],
  };
}

export function AccuracyCurveStreaming() {
  const chartRef = useRef<ChartGLHandle>(null);
  const stepRef = useRef(0);
  // The chart mounts with no runs: an empty plot. Starting training adds them through `series`.
  const [isStarted, setIsStarted] = useState(false);
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = window.setInterval(() => {
      const chart = chartRef.current;
      if (chart === null) return;
      const step = stepRef.current++;
      for (const run of RUNS) {
        // Streaming goes through the handle: no React state, so this component never re-renders,
        // and only the new step is uploaded, to the line and the band alike.
        if (step <= run.stopAt) chart.series(run.id).append(nextStep(run, step));
      }
      chart.update();
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const handleStartClick = () => {
    setIsStarted(true);
    setIsRunning(true);
  };

  const handleToggleClick = () => {
    setIsRunning((running) => !running);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-72 w-full"
        accessibleName="Validation accuracy of three training runs streaming in live, each with a band. Run C stops early."
        plugins={PLUGINS}
        series={isStarted ? SERIES : NO_SERIES}
        viewport={VIEWPORT}
      />
      <div>
        <button
          type="button"
          onClick={isStarted ? handleToggleClick : handleStartClick}
          className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {!isStarted ? 'Start training' : isRunning ? 'Pause training' : 'Resume training'}
        </button>
      </div>
    </div>
  );
}
