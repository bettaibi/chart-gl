'use client';

import { useRef, useState } from 'react';

import { select } from 'd3-selection';

import { ChartGL, chartGrid, chartLegend, chartTicks, chartTooltip, createRecordsStore, lineChart } from 'chart-gl';

import type {
  ChartTypePlugin,
  HitTestResult,
  PluginContext,
  ReadonlyRecordsStore,
  SeriesDefinition,
  ValueRecord,
  ViewportState,
} from 'chart-gl';

/**
 * A small polar chart type: one dot per record, at an angle given by its position and a distance
 * from the centre given by its value. `supportedCoordinates: ['polar']` makes any chart it's
 * installed in polar.
 */
function polarDots(): ChartTypePlugin<'polarDots'> {
  return {
    name: 'polarDots',
    type: 'polarDots',
    kind: 'chart-type',
    supportedCoordinates: ['polar'],
    accepts: (series) => series.store.kind === 'records',
    install(ctx: PluginContext) {
      const dots = select(ctx.svgGroup);
      // Every dot of every series drawn, with where it sits in plot-area pixels.
      let drawn: { seriesId: string; index: number; value: number; label: string; color: string; x: number; y: number }[] = [];

      const records = () =>
        ctx
          .drawnSeries()
          .filter((series) => series.visible)
          .map((series) => ({ series, store: series.store as ReadonlyRecordsStore<ValueRecord> }));

      // Polar axes have no raw extent: the chart type says what it draws, here n slots and values ≥ 0.
      ctx.viewport.contributeExtent(() => {
        let count = 0;
        let max = 0;
        for (const { store } of records()) {
          count = Math.max(count, store.length);
          for (const item of store.items) max = Math.max(max, item.value);
        }
        return count === 0 ? undefined : { angle: [0, count], radius: [0, max] };
      });

      ctx.on('frame', () => {
        const scales = ctx.viewport.scales;
        if (scales.coordinateSystem !== 'polar') return;
        const { left, top, width, height } = ctx.layout.plotArea;
        drawn = records().flatMap(({ series, store }) =>
          store.items.map((item, index) => {
            // Angle 0 points up and grows clockwise; the radius scale gives pixels from the centre.
            const angle = scales.angle(index + 0.5);
            const radius = scales.radius(item.value);
            return {
              seriesId: series.id,
              index,
              value: item.value,
              label: item.label,
              color: series.color,
              x: width / 2 + Math.sin(angle) * radius,
              y: height / 2 - Math.cos(angle) * radius,
            };
          }),
        );
        dots
          .selectAll('circle')
          .data(drawn)
          .join('circle')
          .attr('cx', (dot) => left + dot.x)
          .attr('cy', (dot) => top + dot.y)
          .attr('r', 6)
          .attr('fill', (dot) => dot.color);
      });

      ctx.on('data', () => ctx.notifyLegendItemsChanged());

      return {
        // The nearest dot within 12 pixels, with its own label, which the tooltip shows as text.
        hitTest(pointer): readonly HitTestResult[] {
          let best: HitTestResult | undefined;
          for (const dot of drawn) {
            const distance = Math.hypot(dot.x - pointer.x, dot.y - pointer.y);
            if (distance > 12 || (best !== undefined && distance >= best.distance)) continue;
            best = {
              seriesId: dot.seriesId,
              index: dot.index,
              values: { value: dot.value },
              position: { x: dot.x, y: dot.y },
              distance,
              label: dot.label,
            };
          }
          return best === undefined ? [] : [best];
        },
        legendItems: () =>
          ctx.drawnSeries().map((series) => ({
            id: series.id,
            label: series.name,
            color: series.color,
            visible: series.visible,
            toggle: () => ctx.series(series.id).setStyle({ visible: !series.visible }),
          })),
      };
    },
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RAINFALL = MONTHS.map((_, index) => 40 + 35 * Math.cos(((index - 1) / 12) * 2 * Math.PI) + Math.random() * 15);

const SERIES: SeriesDefinition[] = [
  // Drawn by lineChart, which accepts columns stores.
  { id: 'line', name: 'Rainfall by month (columns)', data: { x: MONTHS.map((_, index) => index), y: RAINFALL } },
  // Drawn by polarDots, which accepts records stores.
  {
    id: 'dots',
    name: 'Rainfall by month (records)',
    data: createRecordsStore(MONTHS.map((label, index) => ({ label, value: RAINFALL[index] }))),
  },
];

// Each array is a module constant, so switching between them is the only change React passes on.
// Cartesian-only plugins appear only with the Cartesian chart type; tooltip and legend support both.
const CARTESIAN_PLUGINS = [chartGrid(), lineChart(), chartTicks(), chartTooltip(), chartLegend()];
const POLAR_PLUGINS = [polarDots(), chartTooltip(), chartLegend()];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

/** The coordinate system and the axes of a committed viewport state. */
function describeState(state: ViewportState): string {
  return state.coordinateSystem === 'cartesian'
    ? `cartesian · x [${state.x.domain.map((value) => value.toFixed(0)).join(', ')}] · y [${state.y.domain.map((value) => value.toFixed(0)).join(', ')}]`
    : `polar · angle [${state.angle.domain.join(', ')}] · radius [${state.radius.domain.map((value) => value.toFixed(0)).join(', ')}]`;
}

export function ConceptCoordinates() {
  const [isPolar, setIsPolar] = useState(false);
  const stateRef = useRef<HTMLOutputElement>(null);

  const handleSwitchClick = () => {
    setIsPolar((polar) => !polar);
  };

  // A coordinate switch emits one viewportchange with the new system and its axes.
  const handleViewportChange = (state: ViewportState) => {
    if (stateRef.current !== null) stateRef.current.textContent = describeState(state);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        className="h-72 w-full"
        accessibleName="Monthly rainfall, as a line on x and y axes or as dots around a circle"
        plugins={isPolar ? POLAR_PLUGINS : CARTESIAN_PLUGINS}
        series={SERIES}
        onViewportChange={handleViewportChange}
      />
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <button type="button" onClick={handleSwitchClick} className={BUTTON_CLASS}>
          {isPolar ? 'Switch to lineChart (Cartesian)' : 'Switch to polarDots (polar)'}
        </button>
        <p>
          Viewport: <output ref={stateRef} className="font-mono">cartesian</output>
        </p>
      </div>
    </div>
  );
}
