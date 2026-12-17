'use client';

import { useState } from 'react';

import { ChartGL, chartEvents, chartGrid, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { EventMarker, SeriesDefinition } from 'chart-gl';

const STEPS = 1000;

// A training loss with a learning-rate drop and a warm restart. Module constants keep their
// identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: STEPS }, (_, index) => index);
const noise = (step: number) => Math.sin(step * 12.9898) * 0.04;
const LOSS = Float32Array.from(X, (step) => {
  const restart = step >= 650 ? 0.6 * Math.exp(-(step - 650) / 60) : 0;
  const drop = step >= 400 ? 0.25 : 0;
  return 2 * Math.exp(-step / 150) + 0.5 - drop + restart + noise(step);
});
const SERIES: SeriesDefinition[] = [{ id: 'loss', name: 'Training loss', data: { x: X, y: LOSS } }];

// Two lists to switch between. Zoom in and pan: markers outside the view aren't drawn.
const TRAINING_EVENTS: readonly EventMarker[] = [
  { name: 'LR drop', x: 400 },
  { name: 'warm restart', x: 650 },
  { name: 'deploy', x: 900 },
];
const EVALUATION_EVENTS: readonly EventMarker[] = [
  { name: 'eval 1', x: 250 },
  { name: 'eval 2', x: 500 },
  { name: 'eval 3', x: 750 },
];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartEventsBasic() {
  const [isTraining, setIsTraining] = useState(true);
  const events = isTraining ? TRAINING_EVENTS : EVALUATION_EVENTS;

  // A new `events` option calls the plugin's update: the markers change, nothing is reinstalled.
  const handleSwitchClick = () => {
    setIsTraining((current) => !current);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName={`Training loss over ${STEPS} steps, with dashed vertical lines marking ${events.map((event) => event.name).join(', ')}. Drag to pan; hold Ctrl or Command and scroll to zoom.`}
        plugins={[chartGrid(), lineChart(), chartTicks(), chartZoom(), chartPan(), chartEvents({ events })]}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleSwitchClick} className={BUTTON_CLASS}>
          {isTraining ? 'Show evaluation events' : 'Show training events'}
        </button>
        <p aria-live="polite">
          {isTraining ? 'Showing training events.' : 'Showing evaluation events.'}
        </p>
      </div>
    </div>
  );
}
