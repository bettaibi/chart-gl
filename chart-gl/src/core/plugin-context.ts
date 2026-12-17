import type { ChartEventListener, ChartEventType } from './chart-events.js';
import type { Rgba } from './clear-color.js';
import type { PluginSurfaces } from './chart-layers.js';
import type { ChartLayout } from './chart-options.js';
import { EventEmitter, type ListenOptions } from './event-emitter.js';
import type { GestureRegistration } from './gesture-arbiter.js';
import type {
  ChartGLPlugin,
  ColormapLut,
  PaletteLut,
  PluginContext,
  PluginGpu,
  PluginInstance,
  PluginSignalMap,
} from './plugin-api.js';
import type {
  ChartLegendItem,
  GestureCondition,
  GestureHandlers,
  Hit,
  PlotPoint,
  PointSelection,
  RegionQuerySupport,
  SelectEvent,
  SelectionRegion,
  SelectionStyle,
  TouchHandling,
} from './plugin-contracts.js';
import { LiveOptions } from './plugin-options.js';
import type { SeriesApi, SeriesState } from './series-registry.js';
import type { ChartTheme, ThemeColormap } from './theme.js';
import type { CoordinateSystem, PluginViewport } from './viewport-types.js';

/** A plugin method or listener kind whose consecutive failures are reported once. */
export type FailureChannel = 'frame' | 'hitTest' | 'legendItems' | 'accepts' | 'hitTestRegion' | 'setSelection';

/** One installed plugin, as the plugin host holds it. */
export class PluginRecord {
  /**
   * The definition in effect: the one installed, or the latest one applied, through `update` or,
   * for options that compare equal, by retargeting the function wrappers.
   */
  definition: ChartGLPlugin;
  /** The options handed to the plugin, whose function wrappers call the definition's functions. */
  readonly options: LiveOptions;
  readonly name: string;
  readonly surfaces: PluginSurfaces;
  /** The plugin's subscriptions to core signals, dispatched in plugin order. */
  readonly signals: EventEmitter<PluginSignalMap>;
  /** The plugin's gesture registrations, in the order it made them. */
  readonly gestures: GestureRegistration<PluginRecord>[] = [];
  /** Set once `install` has returned a valid instance. */
  instance: PluginInstance | undefined;
  disposed = false;
  /** Channels whose last call threw: a run of failures is reported once. */
  readonly failing = new Set<FailureChannel>();
  /** Whether a `frame` dispatch to this plugin is running, and whether a listener threw in it. */
  inFrame = false;
  frameFailed = false;
  readonly #controller = new AbortController();

  /**
   * @param onListenerError - Receives what a listener subscribed through the context throws.
   */
  constructor(
    definition: ChartGLPlugin,
    surfaces: PluginSurfaces,
    onListenerError: (record: PluginRecord, error: unknown) => void,
  ) {
    this.definition = definition;
    this.options = new LiveOptions(definition.options);
    this.name = definition.name;
    this.surfaces = surfaces;
    this.signals = new EventEmitter<PluginSignalMap>((error) => onListenerError(this, error));
  }

  /** Aborts when the plugin is disposed. */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  /**
   * Releases what the plugin registered through its context: aborts its signal, which removes
   * every listener added with it, drops its subscriptions and gesture registrations, and removes
   * its surfaces with everything in them.
   */
  release(): void {
    this.#controller.abort();
    this.signals.clear();
    this.gestures.length = 0;
    this.surfaces.svgGroup.remove();
    this.surfaces.htmlContainer.remove();
  }
}

/** What a plugin's context forwards to the plugin host. */
export interface PluginContextHost {
  readonly layout: ChartLayout;
  readonly coordinateSystem: CoordinateSystem;
  readonly eventSurface: HTMLElement;
  /** The theme in effect. */
  readonly theme: ChartTheme;
  subscribe<K extends keyof PluginSignalMap>(
    record: PluginRecord,
    type: K,
    listener: (payload: PluginSignalMap[K]) => void,
    options?: ListenOptions,
  ): void;
  subscribeChartEvent<K extends ChartEventType>(
    record: PluginRecord,
    type: K,
    listener: ChartEventListener<K>,
    options?: ListenOptions,
  ): void;
  listSeries(): readonly SeriesState[];
  getSeries(id: string): SeriesState | undefined;
  series(id: string): SeriesApi;
  drawnSeries(record: PluginRecord): readonly SeriesState[];
  requestUpdate(record: PluginRecord): void;
  reportError(record: PluginRecord, error: unknown): void;
  hitTest(pointer: PlotPoint): readonly Hit[];
  legendItems(): readonly ChartLegendItem[];
  notifyLegendItemsChanged(record: PluginRecord): void;
  hitTestRegion(region: SelectionRegion): PointSelection;
  regionQuerySupport(): RegionQuerySupport;
  setSelection(record: PluginRecord, selection: PointSelection | null, style: SelectionStyle): void;
  emitSelect(record: PluginRecord, event: SelectEvent): void;
  registerGesture(
    record: PluginRecord,
    condition: GestureCondition,
    handlers: GestureHandlers,
    options?: ListenOptions,
  ): void;
  isPointerClaimed(pointerId: number): boolean;
  setTouchHandling(record: PluginRecord, handling: TouchHandling | undefined): void;
  /** The viewport facade for one plugin, whose settings are released when it's disposed. */
  viewportFor(record: PluginRecord): PluginViewport;
  /**
   * GPU access for one plugin, whose registrations are released when it's disposed. Creates the
   * chart's GPU layer on the first call.
   */
  gpuFor(record: PluginRecord): PluginGpu;
  parseColor(value: string): Rgba | undefined;
  /** A plugin's own colours, resolved against the theme; problems are reported naming it. */
  resolvePalette(record: PluginRecord, colors: readonly string[] | undefined): readonly string[];
  /** A plugin's own colormap, resolved against the theme; problems are reported naming it. */
  resolveColormap(record: PluginRecord, name: string | undefined): ThemeColormap;
  /** A palette lookup texture owned by one plugin, released when it's disposed. */
  paletteLut(record: PluginRecord, gpu: PluginGpu, colors: readonly string[] | undefined): PaletteLut;
  /** A colormap lookup texture owned by one plugin, released when it's disposed. */
  colormapLut(record: PluginRecord, gpu: PluginGpu, name: string | undefined): ColormapLut;
}

/**
 * The {@link PluginContext} handed to one plugin's `install`. Its state is private, so a plugin
 * reaches nothing beyond the documented surface.
 */
export class PluginContextImpl implements PluginContext {
  readonly #host: PluginContextHost;
  readonly #record: PluginRecord;
  #viewport: PluginViewport | undefined;
  #gpu: PluginGpu | undefined;

  constructor(host: PluginContextHost, record: PluginRecord) {
    this.#host = host;
    this.#record = record;
  }

  get name(): string {
    return this.#record.name;
  }

  get signal(): AbortSignal {
    return this.#record.signal;
  }

  get coordinateSystem(): CoordinateSystem {
    return this.#host.coordinateSystem;
  }

  get layout(): ChartLayout {
    return this.#host.layout;
  }

  get svgGroup(): SVGGElement {
    return this.#record.surfaces.svgGroup;
  }

  get htmlContainer(): HTMLDivElement {
    return this.#record.surfaces.htmlContainer;
  }

  get eventSurface(): HTMLElement {
    return this.#host.eventSurface;
  }

  get theme(): ChartTheme {
    return this.#host.theme;
  }

  get viewport(): PluginViewport {
    this.#viewport ??= this.#host.viewportFor(this.#record);
    return this.#viewport;
  }

  on<K extends keyof PluginSignalMap>(
    type: K,
    listener: (payload: PluginSignalMap[K]) => void,
    options?: ListenOptions,
  ): void {
    this.#host.subscribe(this.#record, type, listener, options);
  }

  onChartEvent<K extends ChartEventType>(type: K, listener: ChartEventListener<K>, options?: ListenOptions): void {
    this.#host.subscribeChartEvent(this.#record, type, listener, options);
  }

  listSeries(): readonly SeriesState[] {
    return this.#host.listSeries();
  }

  getSeries(id: string): SeriesState | undefined {
    return this.#host.getSeries(id);
  }

  series(id: string): SeriesApi {
    return this.#host.series(id);
  }

  drawnSeries(): readonly SeriesState[] {
    return this.#host.drawnSeries(this.#record);
  }

  requestUpdate(): void {
    this.#host.requestUpdate(this.#record);
  }

  reportError(error: unknown): void {
    this.#host.reportError(this.#record, error);
  }

  requestGpu(): PluginGpu {
    // Not cached when it throws: the chart caches its failure and throws it again.
    this.#gpu ??= this.#host.gpuFor(this.#record);
    return this.#gpu;
  }

  parseColor(value: string): Rgba | undefined {
    return this.#host.parseColor(value);
  }

  resolvePalette(colors?: readonly string[]): readonly string[] {
    return this.#host.resolvePalette(this.#record, colors);
  }

  resolveColormap(name?: string): ThemeColormap {
    return this.#host.resolveColormap(this.#record, name);
  }

  requestPaletteLut(colors?: readonly string[]): PaletteLut {
    return this.#host.paletteLut(this.#record, this.requestGpu(), colors);
  }

  requestColormapLut(name?: string): ColormapLut {
    return this.#host.colormapLut(this.#record, this.requestGpu(), name);
  }

  hitTest(pointer: PlotPoint): readonly Hit[] {
    return this.#host.hitTest(pointer);
  }

  legendItems(): readonly ChartLegendItem[] {
    return this.#host.legendItems();
  }

  notifyLegendItemsChanged(): void {
    this.#host.notifyLegendItemsChanged(this.#record);
  }

  hitTestRegion(region: SelectionRegion): PointSelection {
    return this.#host.hitTestRegion(region);
  }

  regionQuerySupport(): RegionQuerySupport {
    return this.#host.regionQuerySupport();
  }

  setSelection(selection: PointSelection | null, style: SelectionStyle): void {
    this.#host.setSelection(this.#record, selection, style);
  }

  emitSelect(event: SelectEvent): void {
    this.#host.emitSelect(this.#record, event);
  }

  onGesture(condition: GestureCondition, handlers: GestureHandlers, options?: ListenOptions): void {
    this.#host.registerGesture(this.#record, condition, handlers, options);
  }

  isPointerClaimed(pointerId: number): boolean {
    return this.#host.isPointerClaimed(pointerId);
  }

  setTouchHandling(handling: TouchHandling | undefined): void {
    this.#host.setTouchHandling(this.#record, handling);
  }
}
