import { ChartGLError, type ChartGLErrorCode } from '../data/chart-gl-error.js';
import type { ChartEventListener, ChartEventMap, ChartEventType, FrameContext } from './chart-events.js';
import type { ChartLayers } from './chart-layers.js';
import type { ChartLayout } from './chart-options.js';
import { resolveCoordinates } from './coordinate-system.js';
import { rethrowAsync, type ListenOptions } from './event-emitter.js';
import { GestureArbiter, resolveGestureCondition, type GestureRegistration } from './gesture-arbiter.js';
import type { GpuClient } from './gpu-layer.js';
import { isInPlotArea } from './hover-pipeline.js';
import type { Rgba } from './clear-color.js';
import type {
  ChartGLPlugin,
  ChartTypePluginInstance,
  ColormapLut,
  PaletteLut,
  PluginGpu,
  PluginSignalMap,
} from './plugin-api.js';
import { PluginContextImpl, PluginRecord, type FailureChannel, type PluginContextHost } from './plugin-context.js';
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
import {
  checkDefinition,
  checkInstance,
  describePlugin,
  sameConfiguration,
  toPluginError,
} from './plugin-definition.js';
import type { SeriesApi, SeriesState } from './series-registry.js';
import type { ChartTheme, ThemeColormap } from './theme.js';
import type { ThemeController } from './theme-controller.js';
import { readTouchHandling, TouchActionArbiter } from './touch-action.js';
import type { ViewportClient } from './viewport.js';
import type { CoordinateSystem, PluginViewport } from './viewport-types.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

function isDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/**
 * Codes of runtime failures: the GPU or the data, not the plugin's configuration (Architecture §9,
 * Errors). Thrown from `install` or `update`, they're reported and the chart carries on, in every
 * build, so a chart without WebGL2 keeps its other plugins (FEAT-007 FR 3).
 */
const RUNTIME_FAILURES: ReadonlySet<ChartGLErrorCode> = new Set<ChartGLErrorCode>([
  'WEBGL2_UNAVAILABLE',
  'CONTEXT_LOST',
  'DATA_TOO_LARGE',
  'WEBGL_ERROR',
]);

/** The style sent with the `null` selection that clears a removed plugin's highlight. */
const CLEARED_SELECTION_STYLE: SelectionStyle = Object.freeze({ dimOpacity: 1 });

/** Whether development builds propagate `error` from a plugin's `install` or `update`. */
function propagates(error: unknown): boolean {
  return isDevelopment() && !(error instanceof ChartGLError && RUNTIME_FAILURES.has(error.code));
}

/** What the plugin host needs from the chart. `ChartCore` provides it. */
export interface PluginHostChart {
  readonly layers: ChartLayers;
  readonly layout: ChartLayout;
  readonly coordinateSystem: CoordinateSystem;
  update(): void;
  listSeries(): readonly SeriesState[];
  getSeries(id: string): SeriesState | undefined;
  series(id: string): SeriesApi;
  on<K extends ChartEventType>(type: K, listener: ChartEventListener<K>, options?: ListenOptions): void;
  off<K extends ChartEventType>(type: K, listener: ChartEventListener<K>): void;
  /** Emits one of the chart's public events. */
  emit<K extends ChartEventType>(type: K, payload: ChartEventMap[K]): void;
  reportError(error: ChartGLError): void;
  /** Switches the coordinate system: the viewport recreates its scales for it (FEAT-006 FR 25). */
  setCoordinateSystem(system: CoordinateSystem): void;
  /** The viewport facade for one plugin. */
  pluginViewport(client: ViewportClient): PluginViewport;
  /**
   * GPU access for one plugin. Creates the GPU layer on the first call.
   *
   * @throws {@link ChartGLError} `WEBGL2_UNAVAILABLE` if WebGL2 can't be obtained.
   */
  pluginGpu(client: GpuClient): PluginGpu;
  /** The chart's theme, its colour parsing and its lookup textures (FEAT-008). */
  readonly theming: ThemeController;
}

/** Core signals the host forwards to every plugin, in plugin order. */
type ForwardedSignal = 'resize' | 'viewport' | 'data' | 'theme';

/**
 * Installs a chart's plugins and keeps them in step with the plugin array it's given: the plugin
 * host of FEAT-005, the refactor of time-chart's `{ apply(chart) }` plugins (Architecture §7).
 *
 * - Plugins are installed in array order, which is also draw order: SVG groups, HTML containers
 *   and `frame` listeners follow it.
 * - Each plugin gets its own {@link PluginContextImpl}, and everything it registers through it is
 *   released when it's disposed.
 * - A new array is reconciled against the installed plugins by name and type, leaving unchanged
 *   plugins alone.
 * - Chart-type plugins' `hitTest` and `legendItems` are aggregated in plugin order, and so are
 *   the optional region-query contract's `hitTestRegion` and `setSelection` (AD-014).
 * - Plugins claim pointer gestures through a {@link GestureArbiter}.
 *
 * Misconfiguration throws in development builds. Production builds skip the plugin and report
 * the error through the chart's `error` event (Architecture §9, Errors).
 */
export class PluginHost implements PluginContextHost {
  readonly #chart: PluginHostChart;
  readonly #onChange: () => void;
  readonly #gestures: GestureArbiter<PluginRecord>;
  readonly #touchAction: TouchActionArbiter<PluginRecord>;
  /** The installed plugins, in array order. Replaced, never changed in place, so dispatches can iterate it. */
  #records: readonly PluginRecord[] = [];
  /** Series assignments already warned about. */
  readonly #warned = new Set<string>();
  #disposing = false;
  /** The plugin whose `setSelection` last showed a selection, until it clears it or is removed. */
  #highlightOwner: PluginRecord | undefined;

  /**
   * @param chart - The chart the plugins are installed in.
   * @param onChange - Called whenever the installed plugins, their options or their order change.
   * @param signal - Aborts when the chart is disposed, removing the host's DOM listeners.
   */
  constructor(chart: PluginHostChart, onChange: () => void, signal: AbortSignal) {
    this.#chart = chart;
    this.#onChange = onChange;
    this.#gestures = new GestureArbiter<PluginRecord>(
      chart.layers.eventSurface,
      {
        offerOrder: () => this.#offerOrder(),
        onHandlerError: (record, error) => this.#report(record, 'a gesture handler', error),
      },
      signal,
    );
    this.#touchAction = new TouchActionArbiter<PluginRecord>(chart.layers.eventSurface);
  }

  get layout(): ChartLayout {
    return this.#chart.layout;
  }

  get coordinateSystem(): CoordinateSystem {
    return this.#chart.coordinateSystem;
  }

  get eventSurface(): HTMLElement {
    return this.#chart.layers.eventSurface;
  }

  get theme(): ChartTheme {
    return this.#chart.theming.theme;
  }

  /** The runtime `api` of the installed plugin named `name`, or `undefined`. */
  plugin(name: string): unknown {
    return this.#records.find((record) => record.name === name)?.instance?.api;
  }

  /**
   * Applies a plugin array (Architecture §9, "Plugins" row), by name:
   * - a name not installed is installed;
   * - an installed name no longer present is disposed;
   * - same name and type with equal options is left alone (see `sameOptions`: functions always
   *   compare equal, and the plugin's wrappers then call the new ones);
   * - same name and type with changed options gets `update(options)`, or is disposed and
   *   reinstalled at its position if it has no `update`;
   * - same name with another type is disposed and the new plugin installed at its position.
   *
   * Draw order then follows the array. An array whose plugins are all unchanged does nothing: no
   * install, dispose, update, DOM change or frame.
   *
   * The coordinate system is derived from the array's chart-type plugins (FEAT-006 FR 22–25). When
   * it changes, removed plugins are disposed first, then the viewport switches, then new plugins
   * are installed, so every plugin installed sees the new system and its scales.
   *
   * @throws {@link ChartGLError} In development builds: `INVALID_PLUGIN` for a malformed entry,
   *   `PLUGIN_NAME_CONFLICT` for a repeated name, `COORDINATE_CONFLICT` for chart-type plugins
   *   that don't share a coordinate system and `UNSUPPORTED_COORDINATES` for a plugin that doesn't
   *   support it, before anything changes; and whatever a plugin's `install` or `update` throws,
   *   with the plugins before it already applied, except runtime failures such as
   *   `WEBGL2_UNAVAILABLE`, which are reported in every build.
   */
  reconcile(definitions: readonly ChartGLPlugin[]): void {
    if (this.#disposing) return;
    if (!Array.isArray(definitions)) {
      this.#misconfigured(new ChartGLError('INVALID_PLUGIN', 'plugins: the plugins must be an array.'));
      return;
    }
    const { wanted, system } = this.#select(definitions);
    const installed = new Map(this.#records.map((record) => [record.name, record]));
    const wantedNames = new Set(wanted.map((definition) => definition.name));
    const next: PluginRecord[] = [];
    let changed = false;

    for (const record of [...this.#records].reverse()) {
      if (wantedNames.has(record.name)) continue;
      this.#dispose(record);
      changed = true;
    }
    this.#chart.setCoordinateSystem(system);
    try {
      for (const definition of wanted) {
        const current = installed.get(definition.name);
        if (current !== undefined && sameConfiguration(current.definition, definition)) {
          // Unchanged, but its function options may be new closures: the plugin's wrappers call those.
          current.options.retarget(definition.options);
          current.definition = definition;
          next.push(current);
          continue;
        }
        changed = true;
        const record = current === undefined ? this.#install(definition) : this.#change(current, definition);
        if (record !== undefined) next.push(record);
      }
    } finally {
      this.#commit(next, changed);
    }
  }

  /** Forwards a core signal to every plugin, in plugin order. */
  dispatch<K extends ForwardedSignal>(type: K, payload: PluginSignalMap[K]): void {
    for (const record of this.#records) {
      if (!record.disposed) record.signals.emit(type, payload);
    }
    if (type === 'data') {
      const signal = payload as PluginSignalMap['data'];
      if (signal.type === 'data' && (signal.kind === 'added' || signal.kind === 'replaced')) this.#checkSeriesAssignment();
    }
  }

  /** Runs every plugin's `frame` listeners, in plugin order: the frame's `plugins` step. */
  runFrame(frame: FrameContext): void {
    for (const record of this.#records) {
      if (record.disposed) continue;
      record.inFrame = true;
      record.frameFailed = false;
      record.signals.emit('frame', frame);
      record.inFrame = false;
      if (!record.frameFailed) record.failing.delete('frame');
    }
  }

  /**
   * Disposes every plugin, for chart disposal: broadcasts `dispose` to all of them, then disposes
   * them in reverse array order. Later calls do nothing.
   */
  disposeAll(): void {
    if (this.#disposing) return;
    this.#disposing = true;
    for (const record of this.#records) record.signals.emit('dispose', undefined);
    for (const record of [...this.#records].reverse()) this.#dispose(record);
    this.#records = [];
  }

  /** Every chart-type plugin's hits at `pointer`, in plugin order, those outside the plot area dropped. */
  hitTest(pointer: PlotPoint): readonly Hit[] {
    const plotArea = this.#chart.layout.plotArea;
    const hits: Hit[] = [];
    for (const record of this.#records) {
      const instance = chartTypeInstance(record);
      if (instance === undefined) continue;
      this.#callContract(record, 'hitTest', () => {
        for (const result of instance.hitTest(pointer)) {
          if (!isInPlotArea(result.position, plotArea)) continue;
          hits.push({
            plugin: record.name,
            seriesId: result.seriesId,
            index: result.index,
            values: result.values,
            position: result.position,
            distance: result.distance,
            // Item-level overrides are carried only when given, so hits without them have no such keys.
            ...(typeof result.label === 'string' ? { label: result.label } : {}),
            ...(typeof result.color === 'string' ? { color: result.color } : {}),
          });
        }
      });
    }
    return hits;
  }

  /** Every chart-type plugin's legend items, in plugin order and then item order. */
  legendItems(): readonly ChartLegendItem[] {
    const items: ChartLegendItem[] = [];
    for (const record of this.#records) {
      const instance = chartTypeInstance(record);
      if (instance === undefined) continue;
      this.#callContract(record, 'legendItems', () => {
        for (const item of instance.legendItems()) {
          items.push({
            plugin: record.name,
            id: item.id,
            label: item.label,
            color: item.color,
            visible: item.visible,
            toggle: () => {
              try {
                item.toggle();
              } catch (error) {
                this.#report(record, 'a legend item toggle', error);
              }
            },
          });
        }
      });
    }
    return items;
  }

  /**
   * Every chart-type plugin's `hitTestRegion(region)`, merged in plugin order: the first answer for
   * a series is kept. Plugins without it are skipped. A plugin that throws or answers with anything
   * but a `Map` of series ids to `Uint32Array`s is reported once per run of failures, as
   * `hitTest` is, and contributes nothing.
   */
  hitTestRegion(region: SelectionRegion): PointSelection {
    const selection = new Map<string, Uint32Array>();
    for (const record of this.#records) {
      const instance = chartTypeInstance(record);
      if (instance === undefined || typeof instance.hitTestRegion !== 'function') continue;
      this.#callContract(record, 'hitTestRegion', () => {
        const answer: unknown = instance.hitTestRegion!(region);
        if (!isSelectionMap(answer)) {
          throw new ChartGLError(
            'INVALID_PLUGIN',
            `${describePlugin(record.name)}: hitTestRegion() must return a Map of series ids to Uint32Arrays.`,
          );
        }
        for (const [seriesId, indices] of answer) if (!selection.has(seriesId)) selection.set(seriesId, indices);
      });
    }
    return selection;
  }

  /** The installed chart-type plugins, and which of them implement `hitTestRegion`. */
  regionQuerySupport(): RegionQuerySupport {
    const chartTypes: string[] = [];
    const supporting: string[] = [];
    for (const record of this.#records) {
      const instance = chartTypeInstance(record);
      if (instance === undefined) continue;
      chartTypes.push(record.name);
      if (typeof instance.hitTestRegion === 'function') supporting.push(record.name);
    }
    return { chartTypes, supporting };
  }

  // --- PluginContextHost: what each plugin's context forwards here ------------------------------

  subscribe<K extends keyof PluginSignalMap>(
    record: PluginRecord,
    type: K,
    listener: (payload: PluginSignalMap[K]) => void,
    options?: ListenOptions,
  ): void {
    if (!record.disposed) record.signals.on(type, listener, options);
  }

  subscribeChartEvent<K extends ChartEventType>(
    record: PluginRecord,
    type: K,
    listener: ChartEventListener<K>,
    options?: ListenOptions,
  ): void {
    if (record.disposed || options?.signal?.aborted) return;
    const guarded: ChartEventListener<K> = (payload) => {
      try {
        listener(payload);
      } catch (error) {
        // Reporting an `error` listener's own failure through `error` could loop.
        if (type === 'error') rethrowAsync(error);
        else this.#report(record, `a "${type}" listener`, error);
      }
    };
    this.#chart.on(type, guarded, { signal: record.signal });
    options?.signal?.addEventListener('abort', () => this.#chart.off(type, guarded), { once: true });
  }

  listSeries(): readonly SeriesState[] {
    return this.#chart.listSeries();
  }

  getSeries(id: string): SeriesState | undefined {
    return this.#chart.getSeries(id);
  }

  series(id: string): SeriesApi {
    return this.#chart.series(id);
  }

  drawnSeries(record: PluginRecord): readonly SeriesState[] {
    const { definition } = record;
    if (definition.kind !== 'chart-type') return [];
    const restriction = definition.series;
    return this.#chart
      .listSeries()
      .filter((series) => (restriction === undefined || restriction.includes(series.id)) && this.#accepts(record, series));
  }

  requestUpdate(record: PluginRecord): void {
    if (!record.disposed && !this.#disposing) this.#chart.update();
  }

  reportError(record: PluginRecord, error: unknown): void {
    this.#chart.reportError(toPluginError(record.name, 'reportError()', error));
  }

  notifyLegendItemsChanged(record: PluginRecord): void {
    if (!record.disposed) this.#broadcastLegendItems();
  }

  setSelection(record: PluginRecord, selection: PointSelection | null, style: SelectionStyle): void {
    if (selection !== null && !isSelectionMap(selection)) {
      throw new ChartGLError(
        'INVALID_PLUGIN',
        `${describePlugin(record.name)}: setSelection(): the selection must be null or a Map of series ids to Uint32Arrays.`,
      );
    }
    const dimOpacity: unknown = (style as { dimOpacity?: unknown } | null)?.dimOpacity;
    if (typeof dimOpacity !== 'number' || !(dimOpacity >= 0 && dimOpacity <= 1)) {
      throw new ChartGLError(
        'INVALID_PLUGIN',
        `${describePlugin(record.name)}: setSelection(): style.dimOpacity must be a number from 0 to 1.`,
      );
    }
    if (record.disposed || this.#disposing) return;
    const frozenStyle: SelectionStyle = Object.freeze({ dimOpacity });
    // The plugin showing a selection: its removal clears the highlight, whatever its dispose does.
    this.#highlightOwner = selection === null ? undefined : record;
    this.#broadcastSelection(selection, frozenStyle);
  }

  #broadcastSelection(selection: PointSelection | null, style: SelectionStyle): void {
    for (const target of this.#records) {
      const instance = chartTypeInstance(target);
      if (instance === undefined || typeof instance.setSelection !== 'function') continue;
      this.#callContract(target, 'setSelection', () => instance.setSelection!(selection, style));
    }
  }

  emitSelect(record: PluginRecord, event: SelectEvent): void {
    const { selection, region } = (event ?? {}) as Partial<SelectEvent>;
    if (!isSelectionMap(selection) || (region !== null && typeof region !== 'object')) {
      throw new ChartGLError(
        'INVALID_PLUGIN',
        `${describePlugin(record.name)}: emitSelect(): the event must have a selection Map of series ids to Uint32Arrays and a region object or null.`,
      );
    }
    if (record.disposed || this.#disposing) return;
    this.#chart.emit('select', { selection, region });
  }

  registerGesture(
    record: PluginRecord,
    condition: GestureCondition,
    handlers: GestureHandlers,
    options?: ListenOptions,
  ): void {
    const resolved = resolveGestureCondition(record.name, condition, handlers);
    if (record.disposed || options?.signal?.aborted) return;
    const registration: GestureRegistration<PluginRecord> = { owner: record, condition: resolved, handlers };
    record.gestures.push(registration);
    options?.signal?.addEventListener(
      'abort',
      () => {
        const index = record.gestures.indexOf(registration);
        if (index >= 0) record.gestures.splice(index, 1);
        this.#gestures.release(record, registration);
      },
      { once: true },
    );
  }

  isPointerClaimed(pointerId: number): boolean {
    return this.#gestures.isClaimed(pointerId);
  }

  setTouchHandling(record: PluginRecord, handling: TouchHandling | undefined): void {
    const read = handling === undefined ? undefined : readTouchHandling(record.name, handling);
    if (record.disposed) return;
    this.#touchAction.set(record, read);
  }

  viewportFor(record: PluginRecord): PluginViewport {
    return this.#chart.pluginViewport({
      name: record.name,
      signal: record.signal,
      drawnSeries: () => this.drawnSeries(record),
    });
  }

  gpuFor(record: PluginRecord): PluginGpu {
    return this.#chart.pluginGpu({ name: record.name, signal: record.signal });
  }

  parseColor(value: string): Rgba | undefined {
    return this.#chart.theming.parseColor(value);
  }

  resolvePalette(record: PluginRecord, colors: readonly string[] | undefined): readonly string[] {
    return this.#chart.theming.resolvePalette(colors, describePlugin(record.name));
  }

  resolveColormap(record: PluginRecord, name: string | undefined): ThemeColormap {
    return this.#chart.theming.resolveColormap(name, describePlugin(record.name));
  }

  paletteLut(record: PluginRecord, gpu: PluginGpu, colors: readonly string[] | undefined): PaletteLut {
    return this.#chart.theming.paletteLut({ name: record.name, signal: record.signal, gpu }, colors);
  }

  colormapLut(record: PluginRecord, gpu: PluginGpu, name: string | undefined): ColormapLut {
    return this.#chart.theming.colormapLut({ name: record.name, signal: record.signal, gpu }, name);
  }

  // --- Internals --------------------------------------------------------------------------------

  /**
   * The array's entries to apply, in order, and the coordinate system they give the chart: the
   * well-formed entries with unique names that fit the system (see {@link resolveCoordinates}).
   * A malformed entry, a repeated name or a plugin that doesn't fit throws in development builds,
   * before anything is changed, and is skipped and reported in production builds: the earlier
   * plugin of a name wins.
   */
  #select(definitions: readonly ChartGLPlugin[]): { wanted: ChartGLPlugin[]; system: CoordinateSystem } {
    const selected: ChartGLPlugin[] = [];
    const names = new Set<string>();
    definitions.forEach((definition, position) => {
      const problem = checkDefinition(definition, position);
      if (problem !== undefined) {
        this.#misconfigured(problem);
      } else if (names.has(definition.name)) {
        this.#misconfigured(
          new ChartGLError(
            'PLUGIN_NAME_CONFLICT',
            `${describePlugin(definition.name)}: another plugin in the array has this name. Give each plugin a distinct name through its name option.`,
          ),
        );
      } else {
        names.add(definition.name);
        selected.push(definition);
      }
    });
    const { system, rejected } = resolveCoordinates(selected);
    for (const error of rejected.values()) this.#misconfigured(error);
    return { wanted: selected.filter((definition) => !rejected.has(definition)), system };
  }

  /**
   * Installs one plugin. Its surfaces are appended after every other plugin's; the commit puts
   * them in place.
   *
   * @returns Its record, or `undefined` if its install failed in a production build, or with a
   *   runtime failure such as `WEBGL2_UNAVAILABLE` in any build, after releasing whatever it
   *   registered and reporting the error.
   * @throws Whatever else `install` throws, and `INVALID_PLUGIN` for an invalid instance, in
   *   development builds, after releasing whatever it registered.
   */
  #install(definition: ChartGLPlugin): PluginRecord | undefined {
    const record = new PluginRecord(definition, this.#chart.layers.createPluginSurfaces(definition.name), (failed, error) =>
      this.#onListenerError(failed, error),
    );
    try {
      const instance: unknown = definition.install(new PluginContextImpl(this, record), record.options.value);
      if (typeof instance === 'object' && instance !== null) record.instance = instance;
      checkInstance(definition, instance);
    } catch (error) {
      // Anything it registered before failing is released. An instance it did return is disposed.
      this.#dispose(record);
      if (propagates(error)) throw error;
      this.#chart.reportError(toPluginError(definition.name, 'install()', error));
      return undefined;
    }
    return record;
  }

  /**
   * Applies a changed definition to an installed plugin of the same name: `update` when the type
   * is the same and the plugin implements it, otherwise a reinstall in its place.
   */
  #change(record: PluginRecord, definition: ChartGLPlugin): PluginRecord | undefined {
    const instance = record.instance;
    if (definition.type !== record.definition.type || typeof instance?.update !== 'function') {
      this.#dispose(record);
      return this.#install(definition);
    }
    try {
      instance.update(record.options.next(definition.options));
    } catch (error) {
      if (propagates(error)) throw error;
      this.#chart.reportError(toPluginError(record.name, 'update()', error));
    }
    record.definition = definition;
    return record;
  }

  /**
   * Disposes one plugin: its `dispose()` runs, then, even if that throws, its signal aborts and
   * its surfaces are removed. A throw from `dispose()` is reported. Idempotent.
   */
  #dispose(record: PluginRecord): void {
    if (record.disposed) return;
    record.disposed = true;
    try {
      record.instance?.dispose?.();
    } catch (error) {
      this.#chart.reportError(toPluginError(record.name, 'dispose()', error));
    }
    record.release();
    this.#gestures.release(record);
    this.#touchAction.release(record);
    if (this.#highlightOwner === record) {
      this.#highlightOwner = undefined;
      if (!this.#disposing) this.#broadcastSelection(null, CLEARED_SELECTION_STYLE);
    }
  }

  /**
   * Makes `next` the installed plugins, in its order. Records still alive but missing from it,
   * which happens only when an install or update threw midway, keep their relative order after
   * it. Then, if anything changed, moves the plugins' surfaces into order and schedules a frame.
   */
  #commit(next: readonly PluginRecord[], changed: boolean): void {
    const placed = new Set(next);
    const ordered = [...next, ...this.#records.filter((record) => !record.disposed && !placed.has(record))];
    const reordered = ordered.length !== this.#records.length || ordered.some((record, index) => record !== this.#records[index]);
    this.#records = ordered;
    if (!changed && !reordered) return;

    this.#chart.layers.orderPluginSurfaces(ordered.map((record) => record.surfaces));
    this.#onChange();
    this.#broadcastLegendItems();
    this.#checkSeriesAssignment();
    this.#chart.update();
  }

  #broadcastLegendItems(): void {
    if (this.#disposing) return;
    for (const record of this.#records) {
      if (!record.disposed) record.signals.emit('legenditems', undefined);
    }
  }

  /** Gesture registrations in the order a starting gesture is offered: the last plugin first. */
  *#offerOrder(): Iterable<GestureRegistration<PluginRecord>> {
    for (let index = this.#records.length - 1; index >= 0; index--) {
      const record = this.#records[index];
      if (!record.disposed) yield* record.gestures;
    }
  }

  /** Whether a chart-type plugin accepts a series. A throwing `accepts` counts as no. */
  #accepts(record: PluginRecord, series: SeriesState): boolean {
    const { definition } = record;
    if (definition.kind !== 'chart-type') return false;
    let accepted = false;
    this.#callContract(record, 'accepts', () => {
      accepted = definition.accepts(series) === true;
    });
    return accepted;
  }

  /**
   * Development builds warn, once per series and set of plugins, about a series that more than
   * one unrestricted chart-type plugin accepts and therefore draws (FEAT-005 FR-26b).
   */
  #checkSeriesAssignment(): void {
    if (process.env.NODE_ENV !== 'production') {
      const unrestricted = this.#records.filter(
        (record) => !record.disposed && record.definition.kind === 'chart-type' && record.definition.series === undefined,
      );
      if (unrestricted.length < 2) return;
      for (const series of this.#chart.listSeries()) {
        const drawers = unrestricted.filter((record) => this.#accepts(record, series));
        if (drawers.length < 2) continue;
        const names = drawers.map((record) => JSON.stringify(record.name)).join(', ');
        const key = `${series.id}\u0000${names}`;
        if (this.#warned.has(key)) continue;
        this.#warned.add(key);
        console.warn(
          `chart-gl: series ${JSON.stringify(series.id)} is drawn by more than one chart-type plugin: ${names}. ` +
            'Restrict each chart-type plugin to the series it should draw with its series option.',
        );
      }
    }
  }

  /**
   * Runs a contract call. A failure is reported once per run of consecutive failures of that
   * channel, so a plugin that fails on every pointer move doesn't flood the `error` event.
   */
  #callContract(record: PluginRecord, channel: FailureChannel, run: () => void): void {
    try {
      run();
      record.failing.delete(channel);
    } catch (error) {
      this.#reportOnce(record, channel, `${channel}()`, error);
    }
  }

  #onListenerError(record: PluginRecord, error: unknown): void {
    if (record.inFrame) {
      record.frameFailed = true;
      this.#reportOnce(record, 'frame', 'a "frame" listener', error);
    } else {
      this.#report(record, 'a listener', error);
    }
  }

  #reportOnce(record: PluginRecord, channel: FailureChannel, source: string, error: unknown): void {
    if (record.failing.has(channel)) return;
    record.failing.add(channel);
    this.#report(record, source, error);
  }

  #report(record: PluginRecord, source: string, error: unknown): void {
    this.#chart.reportError(toPluginError(record.name, source, error));
  }

  /** Development builds throw a misconfiguration; production builds report it and carry on. */
  #misconfigured(error: ChartGLError): void {
    if (isDevelopment()) throw error;
    this.#chart.reportError(error);
  }
}

/** Whether `value` is a `Map` whose keys are strings and whose values are `Uint32Array`s. O(series). */
function isSelectionMap(value: unknown): value is PointSelection {
  if (!(value instanceof Map)) return false;
  for (const [key, indices] of value as Map<unknown, unknown>) {
    if (typeof key !== 'string' || !(indices instanceof Uint32Array)) return false;
  }
  return true;
}

/** A record's instance, if it's an installed chart-type plugin. */
function chartTypeInstance(record: PluginRecord): ChartTypePluginInstance | undefined {
  if (record.disposed || record.definition.kind !== 'chart-type') return undefined;
  return record.instance as ChartTypePluginInstance | undefined;
}
