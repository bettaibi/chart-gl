'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { select } from 'd3-selection';

import { ChartGL, chartGrid, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { ChartGLHandle, FeaturePlugin, PluginContext, PluginInstance, SeriesDefinition } from 'chart-gl';

// --- The plugin -------------------------------------------------------------------------------

/** The plugin's options. Every one is optional, with its default documented. */
interface ThresholdLineOptions {
  /** The plugin's name in the chart. @defaultValue `'thresholdLine'` */
  readonly name?: string;
  /** The y value to mark. @defaultValue `0` */
  readonly value?: number;
  /** The label next to the line, rendered as text. @defaultValue `'Threshold'` */
  readonly label?: string;
  /** A CSS colour. @defaultValue the theme's axis colour */
  readonly color?: string;
  /** Called after each redraw. A function option: an inline one is never a change. */
  readonly onDraw?: () => void;
}

/** What `plugin('thresholdLine')` returns. */
interface ThresholdLineApi {
  /** How many points of a series lie above the threshold. */
  countAbove(seriesId: string): number;
}

function installThresholdLine(
  ctx: PluginContext,
  initialOptions: ThresholdLineOptions,
): PluginInstance<ThresholdLineApi, ThresholdLineOptions> {
  // Read options from install's argument and update's, never from the factory's closure.
  let options = initialOptions;

  // Draw into the plugin's own SVG group, through D3. Removed with the plugin.
  const group = select(ctx.svgGroup);
  const line = group.append('line').attr('stroke-dasharray', '6,4').attr('stroke-width', 1.5);
  const text = group.append('text').attr('text-anchor', 'end').attr('dy', -6);

  const draw = () => {
    const scales = ctx.viewport.scales;
    if (scales.coordinateSystem !== 'cartesian') return;
    const { left, width } = ctx.layout.plotArea;
    const value = options.value ?? 0;
    const y = scales.y(value);
    const [bottom, top] = scales.y.domain();
    const isVisible = value >= bottom && value <= top;
    const color = options.color ?? ctx.theme.axisColor;
    line
      .attr('display', isVisible ? null : 'none')
      .attr('x1', left)
      .attr('x2', left + width)
      .attr('y1', y)
      .attr('y2', y)
      .attr('stroke', color);
    // .text(), never .html(): a label is data, and data is text.
    text
      .attr('display', isVisible ? null : 'none')
      .attr('x', left + width - 4)
      .attr('y', y)
      .attr('fill', color)
      .text(`${options.label ?? 'Threshold'} (${value})`);
    options.onDraw?.();
  };

  // Redraw only when something it depends on changed, in the frame, after the view is committed.
  let isDirty = true;
  const markDirty = () => {
    isDirty = true;
  };
  // Subscriptions made through ctx are released automatically when the plugin is removed.
  ctx.on('viewport', markDirty);
  ctx.on('resize', markDirty);
  ctx.on('theme', markDirty);
  ctx.on('frame', () => {
    if (!isDirty) return;
    isDirty = false;
    draw();
  });
  ctx.requestUpdate();

  return {
    // New options apply without reinstalling.
    update(next) {
      options = next;
      markDirty();
      ctx.requestUpdate();
    },
    // A runtime API, read through the handle's plugin(name).
    api: {
      countAbove(seriesId) {
        const store = ctx.getSeries(seriesId)?.store;
        if (store?.kind !== 'columns') return 0;
        const threshold = options.value ?? 0;
        let count = 0;
        for (const y of store.y[0]) if (y > threshold) count++;
        return count;
      },
    },
    // Nothing to release: the group, the listeners and the subscriptions go with the plugin.
  };
}

/** A dashed horizontal line at a y value, with a label. Cartesian charts only. */
function thresholdLine<const TName extends string = 'thresholdLine'>(
  options: ThresholdLineOptions & { readonly name?: TName } = {},
): FeaturePlugin<TName, ThresholdLineApi, ThresholdLineOptions> {
  // A factory only describes the plugin: no DOM, listener or GPU work until a chart installs it.
  return {
    name: options.name ?? ('thresholdLine' as TName),
    type: 'thresholdLine',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    options,
    install: installThresholdLine,
  };
}

// --- Using it ---------------------------------------------------------------------------------

const POINTS = 2_000;

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = new Float32Array(POINTS);
for (let index = 1; index < POINTS; index++) Y[index] = Y[index - 1] + Math.random() - 0.5;
const SERIES: SeriesDefinition[] = [{ id: 'latency', name: 'Latency', data: { x: X, y: Y } }];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export function GuideCustomPlugin() {
  const [threshold, setThreshold] = useState(5);
  const [isInstalled, setIsInstalled] = useState(true);
  const chartRef = useRef<ChartGLHandle<readonly [ReturnType<typeof thresholdLine<'limit'>>]>>(null);
  const redrawsRef = useRef(0);
  const redrawsOutputRef = useRef<HTMLOutputElement>(null);
  const countOutputRef = useRef<HTMLOutputElement>(null);
  const thresholdInputId = useId();
  const installedInputId = useId();

  // Called by the plugin after each redraw: counts them straight into the DOM.
  const handleDraw = () => {
    redrawsRef.current += 1;
    if (redrawsOutputRef.current !== null) redrawsOutputRef.current.textContent = String(redrawsRef.current);
  };

  const handleThresholdChange = (event: ChangeEvent<HTMLInputElement>) => {
    setThreshold(Number(event.target.value));
  };

  const handleInstalledChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsInstalled(event.target.checked);
  };

  const handleCountClick = () => {
    // undefined while the plugin isn't installed.
    const count = chartRef.current?.plugin('limit')?.countAbove('latency');
    if (countOutputRef.current !== null) {
      countOutputRef.current.textContent = count === undefined ? 'the plugin isn’t installed' : `${count} points`;
    }
  };

  const plugins = [
    chartGrid(),
    lineChart(),
    chartTicks(),
    chartZoom(),
    chartPan(),
    ...(isInstalled ? [thresholdLine({ name: 'limit', value: threshold, label: 'Limit', onDraw: handleDraw })] : []),
  ];

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-64 w-full"
        accessibleName="Latency with a threshold line. Drag to pan; hold Ctrl or Command and scroll, or pinch, to zoom."
        plugins={plugins}
        series={SERIES}
      />
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={installedInputId} type="checkbox" checked={isInstalled} onChange={handleInstalledChange} />
          <label htmlFor={installedInputId}>Install thresholdLine</label>
        </div>
        <div className="flex items-center gap-3">
          <label htmlFor={thresholdInputId}>Threshold</label>
          <input
            id={thresholdInputId}
            type="range"
            min={-20}
            max={20}
            step={1}
            value={threshold}
            onChange={handleThresholdChange}
          />
          <output htmlFor={thresholdInputId}>{threshold}</output>
        </div>
        <button type="button" onClick={handleCountClick} className={BUTTON_CLASS}>
          Count points above
        </button>
        <output ref={countOutputRef} aria-live="polite" />
      </div>
      <p className="text-sm">
        Plugin redraws: <output ref={redrawsOutputRef} className="font-mono">0</output>
      </p>
    </div>
  );
}
