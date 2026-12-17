'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { ChartGL, chartGrid, chartPan, chartRangeHandle, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, RangeHandleRange, SeriesDefinition } from 'chart-gl';

const POINTS = 100_001;
const INITIAL_RANGE: RangeHandleRange = { min: 250, max: 750 };

// A noisy signal with x from 0 to 1000. Module constants keep their identity across renders, so
// the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index / 100);
const Y = Float32Array.from(X, (x) => Math.sin(x / 40) * 2 + Math.sin(x * 3.7) * 0.3);
const SERIES: SeriesDefinition[] = [{ id: 'signal', name: 'Signal', data: { x: X, y: Y } }];

// Room below the plot for the handles' value labels, on the x axis' tick-label row.
const PADDING = { bottom: 28 };

// Plain drags pan, Ctrl/⌘ + wheel zooms, and dragging a handle moves it without panning. Changing
// an option calls the range handle's update: nothing is reinstalled and the range is kept.
function buildPlugins(
  isVisible: boolean,
  onRangeChange: (range: RangeHandleRange) => void,
  onRangeChangeEnd: (range: RangeHandleRange) => void,
) {
  return [
    chartGrid(),
    lineChart(),
    chartTicks(),
    chartZoom(),
    chartPan(),
    chartRangeHandle({ initialRange: INITIAL_RANGE, visible: isVisible, onRangeChange, onRangeChangeEnd }),
  ] as const;
}

interface RangeDraft {
  readonly min: string;
  readonly max: string;
}

function toDraft({ min, max }: RangeHandleRange): RangeDraft {
  return { min: String(min), max: String(max) };
}

/** A typed value, or `undefined` while the input holds something that isn't a number yet. */
function parseValue(text: string): number | undefined {
  if (text.trim() === '') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

const INPUT_CLASS =
  'w-28 rounded-md border border-gray-300 bg-white px-2 py-1 font-mono dark:border-gray-600 dark:bg-gray-900';

export function ChartRangeHandleBasic() {
  const chartRef = useRef<ChartGLHandle<ReturnType<typeof buildPlugins>>>(null);
  const [draft, setDraft] = useState<RangeDraft>(toDraft(INITIAL_RANGE));
  const [settled, setSettled] = useState<RangeHandleRange | null>(null);
  const [isVisible, setIsVisible] = useState(true);
  const minInputId = useId();
  const maxInputId = useId();
  const visibleInputId = useId();

  // The handles moved: show their values in the inputs.
  const handleRangeChange = (range: RangeHandleRange) => {
    setDraft(toDraft(range));
  };

  const handleRangeChangeEnd = (range: RangeHandleRange) => {
    setSettled(range);
  };

  // An input changed: move the handles with setRange, which calls neither callback. Typing a
  // start past the end waits until the two are in order again.
  const handleValueChange = (key: keyof RangeDraft) => (event: ChangeEvent<HTMLInputElement>) => {
    const next = { ...draft, [key]: event.target.value };
    setDraft(next);
    const min = parseValue(next.min);
    const max = parseValue(next.max);
    if (min === undefined || max === undefined || min > max) return;
    chartRef.current?.plugin('chartRangeHandle')?.setRange(min, max);
  };

  // Leaving an input shows the range the handles actually hold, dropping anything left unfinished.
  const handleValueBlur = () => {
    const range = chartRef.current?.plugin('chartRangeHandle')?.getRange();
    if (range !== undefined) setDraft(toDraft(range));
  };

  const handleVisibleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsVisible(event.target.checked);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-80 w-full"
        accessibleName="A noisy signal with x from 0 to 1000, with two range handles. Tab to a handle and use the Left and Right arrow keys to move it, or drag it. Drag elsewhere to pan; hold Ctrl or Command and scroll to zoom."
        padding={PADDING}
        plugins={buildPlugins(isVisible, handleRangeChange, handleRangeChangeEnd)}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <label htmlFor={minInputId}>Start</label>
          <input
            id={minInputId}
            type="number"
            step={1}
            className={INPUT_CLASS}
            value={draft.min}
            onChange={handleValueChange('min')}
            onBlur={handleValueBlur}
          />
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={maxInputId}>End</label>
          <input
            id={maxInputId}
            type="number"
            step={1}
            className={INPUT_CLASS}
            value={draft.max}
            onChange={handleValueChange('max')}
            onBlur={handleValueBlur}
          />
        </div>
        <div className="flex items-center gap-2">
          <input id={visibleInputId} type="checkbox" checked={isVisible} onChange={handleVisibleChange} />
          <label htmlFor={visibleInputId}>Show handles</label>
        </div>
      </div>
      <p className="text-sm" aria-live="polite">
        {settled === null
          ? 'Drag a handle, or focus one and press an arrow key.'
          : `onRangeChangeEnd: ${settled.min} to ${settled.max}`}
      </p>
    </div>
  );
}
