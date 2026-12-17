'use client';

import { useRef, useState } from 'react';

import { ChartGL, chartGroupLabels, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, GroupLabel, SeriesDefinition } from 'chart-gl';

const POINTS = 2000;
const CHANNELS = 6;
/** How far apart the channels' baselines are, in y units. */
const SPACING = 10;

// Six signal channels stacked one above the other, channel 0 at the bottom. Module constants keep
// their identity across renders, so the data is uploaded once.
const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const SERIES: SeriesDefinition[] = Array.from({ length: CHANNELS }, (_, channel) => ({
  id: `ch${channel}`,
  name: `Channel ${channel}`,
  data: {
    x: X,
    y: Float32Array.from(X, (x) => channel * SPACING + 5 + Math.sin(x / (30 + channel * 7)) * 3),
  },
}));

/** The y-range of channels `first` to `last`, from the bottom of one to the top of the other. */
function channels(first: number, last: number): Pick<GroupLabel, 'yStart' | 'yEnd'> {
  return { yStart: first * SPACING + 1, yEnd: last * SPACING + SPACING - 1 };
}

const BY_SITE: readonly GroupLabel[] = [
  { label: 'Site A', ...channels(0, 2), color: '#2563eb' },
  { label: 'Site B', ...channels(3, 5), color: '#db2777' },
];
const BY_KIND: readonly GroupLabel[] = [
  { label: 'Pressure', ...channels(0, 1) },
  { label: 'Flow', ...channels(2, 3) },
  { label: 'Temp.', ...channels(4, 5) },
];

// A module constant, so its literal types type the handle's plugin('chartGroupLabels'). The
// groups in the options are only the starting list: the button replaces it through the runtime API.
const PLUGINS = [
  lineChart(),
  chartTicks(),
  chartZoom(),
  chartPan(),
  chartGroupLabels({ groups: BY_SITE }),
] as const;

// Room right of the plot for the brackets and their labels.
const PADDING = { right: 90 };

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function ChartGroupLabelsBasic() {
  const chartRef = useRef<ChartGLHandle<typeof PLUGINS>>(null);
  const [isBySite, setIsBySite] = useState(true);

  // setGroups replaces the list without re-rendering the chart or reinstalling the plugin.
  const handleRegroupClick = () => {
    const next = !isBySite;
    chartRef.current?.plugin('chartGroupLabels')?.setGroups(next ? BY_SITE : BY_KIND);
    setIsBySite(next);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-96 w-full"
        accessibleName="Six signal channels stacked vertically, with labelled brackets to the right grouping them. Drag to pan; hold Ctrl or Command and scroll to zoom."
        padding={PADDING}
        plugins={PLUGINS}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={handleRegroupClick} className={BUTTON_CLASS}>
          {isBySite ? 'Group by kind' : 'Group by site'}
        </button>
        <p aria-live="polite">{isBySite ? 'Grouped by site.' : 'Grouped by kind.'}</p>
      </div>
    </div>
  );
}
