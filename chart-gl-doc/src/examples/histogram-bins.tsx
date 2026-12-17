'use client';

import { useId, useState, type ChangeEvent } from 'react';

import { ChartGL, chartLegend, chartTicks, chartTooltip, histogram } from 'chart-gl';

import type { Hit, HistogramOptions, SeriesDefinition } from 'chart-gl';

const COUNT = 100_000;

/** `count` normal values with the given mean and standard deviation, from a fixed seed. */
function normal(seed: number, count: number, mean: number, deviation: number): Float32Array {
  let state = seed;
  // mulberry32: a tiny seeded generator, good enough for demo data.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const values = new Float32Array(count);
  for (let index = 0; index < count; index++) {
    values[index] = mean + deviation * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  }
  return values;
}

// One x array, shared by both series by reference: the histogram ignores it.
const X = Float64Array.from({ length: COUNT }, (_, index) => index);

// Two overlaid series, in colours with some transparency so the overlap shows.
const SERIES: SeriesDefinition[] = [
  { id: 'control', name: 'Control', color: 'rgba(37, 99, 235, 0.55)', data: { x: X, y: normal(3, COUNT, 0, 1) } },
  { id: 'treatment', name: 'Treatment', color: 'rgba(234, 88, 12, 0.55)', data: { x: X, y: normal(8, COUNT, 1.5, 1.2) } },
];

type BinChoice = 'automatic' | 'count-domain' | 'thresholds';

// Built once, so each choice passes the same options object on every render.
const BIN_OPTIONS: Record<BinChoice, HistogramOptions> = {
  // Each series gets its own nice domain and Sturges' count, so their bin edges differ.
  automatic: {},
  // A count over a shared domain: both series get the same 40 edges, and the bins are fixed.
  'count-domain': { count: 40, domain: [-4, 6] },
  // Uneven bins, narrow near the middle. Thresholds outside a series' values are dropped.
  thresholds: { thresholds: [-3, -2, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3, 4, 5] },
};

const CHOICES: readonly { readonly value: BinChoice; readonly label: string }[] = [
  { value: 'automatic', label: 'Automatic (default)' },
  { value: 'count-domain', label: '40 bins from −4 to 6' },
  { value: 'thresholds', label: 'Explicit thresholds' },
];

const binRange = (_seriesId: string, _bin: number, hit: Hit) =>
  `${hit.values.x0.toLocaleString()} to ${hit.values.x1.toLocaleString()}`;

export function HistogramBins() {
  const [choice, setChoice] = useState<BinChoice>('automatic');
  const groupName = useId();

  const handleChoiceChange = (event: ChangeEvent<HTMLInputElement>) => {
    setChoice(event.target.value as BinChoice);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-80 w-full"
        accessibleName="Two overlaid histograms of 100,000 values each: a control group centred on 0 and a treatment group centred on 1.5. Choose how the values are binned below."
        // Changing the bin options calls the plugin's update: both series are binned again from
        // the data already in the chart, and only the new bins are uploaded.
        plugins={[
          histogram(BIN_OPTIONS[choice]),
          chartTicks(),
          chartTooltip({ xLabel: 'Value', getPointLabel: binRange }),
          chartLegend(),
        ]}
        series={SERIES}
      />
      <fieldset className="flex flex-wrap items-center gap-4 text-sm">
        <legend className="mb-2 font-medium">Bins</legend>
        {CHOICES.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={choice === option.value}
              onChange={handleChoiceChange}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
