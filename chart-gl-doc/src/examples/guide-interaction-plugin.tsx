'use client';

import { useId, useRef, useState, type ChangeEvent } from 'react';

import { select } from 'd3-selection';

import { ChartGL, chartGrid, chartPan, chartSelectZoom, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type {
  ChartGLHandle,
  DataPoint,
  FeaturePlugin,
  GestureCondition,
  GestureHandlers,
  Hit,
  PlotPoint,
  PluginContext,
  PluginInstance,
  SeriesDefinition,
} from 'chart-gl';

// --- The plugin -------------------------------------------------------------------------------

/** A finished measurement, in data units: from where the drag started to where it ended. */
interface Measurement {
  readonly from: DataPoint;
  readonly to: DataPoint;
}

/** The plugin's options. Every one is optional, with its default documented. */
interface MeasureToolOptions {
  /** The plugin's name in the chart. @defaultValue `'measureTool'` */
  readonly name?: string;
  /**
   * The pointer-downs that start a measurement. Pick one no other installed plugin claims.
   * @defaultValue Shift + primary-button drag, mouse and pen
   */
  readonly gesture?: GestureCondition;
  /**
   * Whether a one-finger touch drag measures too. It then takes one-finger drags from the browser,
   * and from chartPan when this plugin comes later in the plugins array.
   * @defaultValue `false`
   */
  readonly touch?: boolean;
  /** Whether the ends snap to the nearest drawn point within 12 pixels. @defaultValue `true` */
  readonly snap?: boolean;
  /** Called once per finished measurement. A function option: an inline one is never a change. */
  readonly onMeasure?: (measurement: Measurement) => void;
}

/** What `plugin('measure')` returns. */
interface MeasureToolApi {
  /** Removes the measurement. */
  clear(): void;
  /** Zooms the view to the measured range. Returns `false` when there's nothing to zoom to. */
  zoomTo(): boolean;
}

const DEFAULT_GESTURE: GestureCondition = { buttons: [0], modifiers: ['shift'], pointerTypes: ['mouse', 'pen'] };
const TOUCH_GESTURE: GestureCondition = { buttons: [0], modifiers: [], pointerTypes: ['touch'] };
/** How close, in CSS pixels, a drawn point must be for an end to snap to it. */
const SNAP_DISTANCE = 12;
/** A release this close to the start, in CSS pixels, is a click: it clears instead of measuring. */
const CLICK_DISTANCE = 3;

function installMeasureTool(
  ctx: PluginContext,
  initialOptions: MeasureToolOptions,
): PluginInstance<MeasureToolApi, MeasureToolOptions> {
  let options = initialOptions;
  const surface = ctx.eventSurface;

  // Everything drawn goes in the plugin's own SVG group, removed with the plugin.
  const root = select(ctx.svgGroup).append('g').attr('pointer-events', 'none');
  const ring = root.append('circle').attr('r', 6).attr('fill', 'none').attr('stroke-width', 1.5);
  const line = root.append('line').attr('stroke-width', 1.5).attr('stroke-dasharray', '5,3');
  const ends = root.selectAll('circle.end').data([0, 1]).join('circle').attr('class', 'end').attr('r', 3.5);
  const label = root.append('text').attr('dy', -8).attr('text-anchor', 'middle').attr('font-size', 12);

  let measurement: Measurement | undefined;
  /** The drag under way: its pointer, and where it started on screen, to tell a click from a drag. */
  let drag: { readonly pointerId: number; readonly clientX: number; readonly clientY: number } | undefined;
  /** Where a drag starting under the pointer would snap to, from the `hover` event. */
  let snapPreview: PlotPoint | undefined;

  // --- Pixels and data -------------------------------------------------------------------------

  /** A pointer event's position in plot-area pixels: the event surface covers the plot area. */
  const plotPoint = (event: PointerEvent): PlotPoint => {
    const box = surface.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  /**
   * The data point under a plot-area position, snapped to the nearest drawn point when one is
   * close. `ctx.hitTest` asks every chart-type plugin, built-in or custom, through its `hitTest`.
   */
  const dataAt = (pointer: PlotPoint): DataPoint | undefined => {
    const scales = ctx.viewport.scales;
    if (scales.coordinateSystem !== 'cartesian') return undefined;
    if (options.snap ?? true) {
      const nearest = ctx
        .hitTest(pointer)
        .reduce<Hit | undefined>((best, hit) => (hit.distance <= (best?.distance ?? SNAP_DISTANCE) ? hit : best), undefined);
      if (nearest !== undefined && Number.isFinite(nearest.values.x) && Number.isFinite(nearest.values.y)) {
        return { x: nearest.values.x, y: nearest.values.y };
      }
    }
    // The scales map data to the SVG overlay's pixels, which start at the chart's corner, not the
    // plot area's. A time axis inverts to a Date: Number() gives its epoch milliseconds.
    const { left, top } = ctx.layout.plotArea;
    return { x: Number(scales.x.invert(left + pointer.x)), y: scales.y.invert(top + pointer.y) };
  };

  // --- Drawing, in the frame, only when something changed --------------------------------------

  let isDirty = true;
  const markDirty = () => {
    isDirty = true;
    ctx.requestUpdate();
  };

  const draw = () => {
    const scales = ctx.viewport.scales;
    const color = ctx.theme.axisColor;
    const { left, top } = ctx.layout.plotArea;
    ring
      .attr('display', snapPreview === undefined || drag !== undefined ? 'none' : null)
      .attr('cx', left + (snapPreview?.x ?? 0))
      .attr('cy', top + (snapPreview?.y ?? 0))
      .attr('stroke', color);
    if (measurement === undefined || scales.coordinateSystem !== 'cartesian') {
      root.selectAll('line, circle.end, text').attr('display', 'none');
      return;
    }
    const { from, to } = measurement;
    const x0 = scales.x(from.x);
    const y0 = scales.y(from.y);
    const x1 = scales.x(to.x);
    const y1 = scales.y(to.y);
    line.attr('display', null).attr('x1', x0).attr('y1', y0).attr('x2', x1).attr('y2', y1).attr('stroke', color);
    ends
      .attr('display', null)
      .attr('cx', (end) => (end === 0 ? x0 : x1))
      .attr('cy', (end) => (end === 0 ? y0 : y1))
      .attr('fill', color);
    // .text(), never .html(): what's shown is data.
    label
      .attr('display', null)
      .attr('x', (x0 + x1) / 2)
      .attr('y', Math.min(y0, y1))
      .attr('fill', color)
      .text(`Δx ${(to.x - from.x).toFixed(1)} · Δy ${(to.y - from.y).toFixed(3)}`);
  };

  ctx.on('viewport', markDirty);
  ctx.on('resize', markDirty);
  ctx.on('theme', markDirty);
  ctx.on('frame', () => {
    if (!isDirty) return;
    isDirty = false;
    draw();
  });

  // The core works out what's under the pointer once per frame, for every plugin: reuse it for
  // the snap preview rather than hit-testing on every pointer move.
  ctx.onChartEvent('hover', (event) => {
    const nearest = event.hits.find((hit) => hit.distance <= SNAP_DISTANCE);
    const next = (options.snap ?? true) && nearest !== undefined ? nearest.position : undefined;
    if (next?.x === snapPreview?.x && next?.y === snapPreview?.y) return;
    snapPreview = next;
    markDirty();
  });

  // --- The gesture ------------------------------------------------------------------------------

  const cancel = () => {
    if (drag === undefined) return;
    drag = undefined;
    measurement = undefined;
    markDirty();
  };

  const handlers: GestureHandlers = {
    // Called only for pointer-downs that match the condition and that no plugin later in the
    // array claimed first. From here until release, this pointer's events come only here.
    start(event) {
      if (drag !== undefined) return; // A second matching pointer: ignored.
      const from = dataAt(plotPoint(event));
      if (from === undefined) return;
      drag = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
      measurement = { from, to: from };
      markDirty();
    },
    move(event) {
      if (drag?.pointerId !== event.pointerId || measurement === undefined) return;
      const to = dataAt(plotPoint(event));
      if (to === undefined) return;
      measurement = { from: measurement.from, to };
      markDirty();
    },
    end(event) {
      if (drag?.pointerId !== event.pointerId || measurement === undefined) return;
      const isClick = Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) <= CLICK_DISTANCE;
      drag = undefined;
      if (isClick) {
        measurement = undefined;
      } else {
        options.onMeasure?.(measurement);
      }
      markDirty();
    },
    // A pointercancel, or the browser taking the pointer over: undo the provisional drawing.
    cancel,
  };

  // Escape abandons a drag under way. Released with the plugin through ctx.signal.
  surface.ownerDocument.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') cancel();
    },
    { signal: ctx.signal },
  );

  // Registrations live until the plugin is disposed, or until their own signal aborts: aborting
  // re-registers when the gesture options change, without reinstalling the plugin.
  let registration: AbortController | undefined;
  let registeredFor = '';
  const register = () => {
    const key = JSON.stringify([options.gesture ?? DEFAULT_GESTURE, options.touch ?? false]);
    if (key === registeredFor) return;
    registeredFor = key;
    registration?.abort();
    cancel();
    registration = new AbortController();
    const { signal } = registration;
    ctx.onGesture(options.gesture ?? DEFAULT_GESTURE, handlers, { signal });
    if (options.touch === true) ctx.onGesture(TOUCH_GESTURE, handlers, { signal });
    // Without this, a one-finger drag on the plot scrolls the page instead of measuring.
    ctx.setTouchHandling(options.touch === true ? { panX: true, panY: true } : undefined);
  };
  register();

  return {
    update(next) {
      options = next;
      register();
      markDirty();
    },
    api: {
      clear() {
        cancel();
        measurement = undefined;
        markDirty();
      },
      zoomTo() {
        if (measurement === undefined) return false;
        const { from, to } = measurement;
        if (from.x === to.x || from.y === to.y) return false;
        // The plugin never changes a scale: it asks the viewport, which applies its bounds and
        // extent limits. userInteraction makes the axes fixed, as a zoom or pan does.
        ctx.viewport.request({
          x: [Math.min(from.x, to.x), Math.max(from.x, to.x)],
          y: [Math.min(from.y, to.y), Math.max(from.y, to.y)],
          userInteraction: true,
        });
        return true;
      },
    },
    // Nothing to dispose: the SVG group, listeners, gesture claims and touch handling go with the
    // plugin.
  };
}

/** Measures Δx and Δy between two points with a drag. Cartesian charts only. */
function measureTool<const TName extends string = 'measureTool'>(
  options: MeasureToolOptions & { readonly name?: TName } = {},
): FeaturePlugin<TName, MeasureToolApi, MeasureToolOptions> {
  return {
    name: options.name ?? ('measureTool' as TName),
    type: 'measureTool',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: installMeasureTool,
  };
}

// --- Using it ---------------------------------------------------------------------------------

const POINTS = 5_000;

const X = Float64Array.from({ length: POINTS }, (_, index) => index);
const Y = Float32Array.from(X, (index) => Math.sin(index / 400) * 2 + Math.sin(index / 37) * 0.3);
const SERIES: SeriesDefinition[] = [{ id: 'signal', name: 'Signal', data: { x: X, y: Y } }];

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

// The plugin array, built in one place with `as const`, so the handle's plugin('measure') is typed.
function buildPlugins(snap: boolean, touch: boolean, onMeasure: (measurement: Measurement) => void) {
  return [
    chartGrid(),
    lineChart(),
    chartTicks(),
    chartZoom(),
    // Plain drags and one-finger touch.
    chartPan(),
    // Ctrl/⌘ + drag.
    chartSelectZoom(),
    // Shift + drag; with touch on, one finger too. Last in the array, so it's asked first.
    measureTool({ name: 'measure', snap, touch, onMeasure }),
  ] as const;
}

function describe({ from, to }: Measurement): string {
  return `from (${from.x.toFixed(1)}, ${from.y.toFixed(3)}) to (${to.x.toFixed(1)}, ${to.y.toFixed(3)})`;
}

export function GuideInteractionPlugin() {
  const chartRef = useRef<ChartGLHandle<ReturnType<typeof buildPlugins>>>(null);
  const resultRef = useRef<HTMLOutputElement>(null);
  const [isSnapOn, setIsSnapOn] = useState(true);
  const [isTouchOn, setIsTouchOn] = useState(false);
  const snapInputId = useId();
  const touchInputId = useId();

  // Called once per finished measurement: written straight into the DOM, not into React state.
  const handleMeasure = (measurement: Measurement) => {
    if (resultRef.current !== null) resultRef.current.textContent = describe(measurement);
  };

  const handleSnapChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsSnapOn(event.target.checked);
  };

  const handleTouchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setIsTouchOn(event.target.checked);
  };

  const handleZoomClick = () => {
    chartRef.current?.plugin('measure')?.zoomTo();
  };

  const handleClearClick = () => {
    chartRef.current?.plugin('measure')?.clear();
  };

  const handleResetClick = () => {
    chartRef.current?.viewport.reset();
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <ChartGL
        ref={chartRef}
        className="h-72 w-full"
        accessibleName="A wave of 5,000 points. Hold Shift and drag to measure between two points; drag to pan; hold Ctrl or Command and drag to zoom to a rectangle, or scroll to zoom."
        plugins={buildPlugins(isSnapOn, isTouchOn, handleMeasure)}
        series={SERIES}
      />
      <p className="text-sm">
        Last measurement: <output ref={resultRef} className="font-mono">none yet. Hold Shift and drag.</output>
      </p>
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <input id={snapInputId} type="checkbox" checked={isSnapOn} onChange={handleSnapChange} />
          <label htmlFor={snapInputId}>Snap to points</label>
        </div>
        <div className="flex items-center gap-2">
          <input id={touchInputId} type="checkbox" checked={isTouchOn} onChange={handleTouchChange} />
          <label htmlFor={touchInputId}>Measure with one finger, instead of panning</label>
        </div>
        <button type="button" onClick={handleZoomClick} className={BUTTON_CLASS}>
          Zoom to measurement
        </button>
        <button type="button" onClick={handleClearClick} className={BUTTON_CLASS}>
          Clear
        </button>
        <button type="button" onClick={handleResetClick} className={BUTTON_CLASS}>
          Reset view
        </button>
      </div>
    </div>
  );
}
