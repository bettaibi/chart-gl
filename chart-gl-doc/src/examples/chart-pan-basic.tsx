'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, SeriesDefinition } from 'chart-gl';

const POINTS = 1_000_000;

// A million-point random walk. Module constants keep their identity across renders, so the data
// is uploaded once; the arrays are adopted by reference, so they're never written to afterwards.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = new Float32Array(POINTS);
for (let index = 1, value = 0; index < POINTS; index++) {
  value += Math.random() - 0.5;
  Y[index] = value;
}
const SERIES: SeriesDefinition[] = [{ id: 'walk', name: 'Random walk', data: { x: X, y: Y } }];

// Start zoomed in on the first 5% so there is somewhere to pan to. The y axis keeps fitting the
// data until the first pan or zoom fixes it.
const VIEWPORT = { x: { domain: [0, 50_000] as const } };

const BUTTON_CHOICES = {
  any: { label: 'Any button', value: 'any' },
  primary: { label: 'Primary only', value: [0] },
  middle: { label: 'Middle only', value: [1] },
} as const;

type ButtonChoice = keyof typeof BUTTON_CHOICES;

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartPanBasic() {
  const chartRef = useRef<ChartGLHandle>(null);
  const [isYOn, setIsYOn] = useState(true);
  const [buttons, setButtons] = useState<ButtonChoice>('any');
  const yInputId = useId();
  const buttonsSelectId = useId();

  const handleYChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsYOn(event.target.checked);
  };

  const handleButtonsChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setButtons(event.target.value as ButtonChoice);
  };

  // The host's own reset button: back to the first 5%, with y fitting the data again.
  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-72 w-full"
        accessibleName="A random walk of one million points. Drag to pan; hold Ctrl or Command and scroll to zoom."
        // Changing an option calls the plugin's update: nothing is reinstalled.
        plugins={[
          chartGrid(),
          lineChart(),
          chartTicks(),
          chartZoom(),
          chartPan({ y: isYOn, mouseButtons: BUTTON_CHOICES[buttons].value }),
        ]}
        series={SERIES}
        viewport={VIEWPORT}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={yInputId} type="checkbox" checked={isYOn} onChange={handleYChange} />
          <label htmlFor={yInputId}>Pan y</label>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={buttonsSelectId}>Mouse buttons</label>
          <select
            id={buttonsSelectId}
            value={buttons}
            onChange={handleButtonsChange}
            className="rounded-md border border-gray-300 bg-transparent px-2 py-1 dark:border-gray-700"
          >
            {Object.entries(BUTTON_CHOICES).map(([key, choice]) => (
              <option key={key} value={key}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset view
        </button>
      </div>
    </div>
  );
}
