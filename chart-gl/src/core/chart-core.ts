import { ChartGLError } from '../data/chart-gl-error.js';
import type {
  ChartEventListener,
  ChartEventMap,
  ChartEventType,
  ChartState,
  CoreSignalMap,
  FrameContext,
  FrameStep,
  FrameStepMap,
  ViewportSignal,
} from './chart-events.js';
import { ChartLayers } from './chart-layers.js';
import {
  checkBackground,
  checkPixelRatio,
  computeLayout,
  readDevicePixelRatio,
  resolveDebugWebGL,
  resolvePadding,
  samePadding,
  type ChartCoreOptions,
  type ChartLayout,
  type Padding,
} from './chart-options.js';
import { premultiply, TRANSPARENT, type Rgba } from './clear-color.js';
import { EventEmitter, rethrowAsync, type ListenOptions } from './event-emitter.js';
import { GpuLayer, type GpuClient, type GpuLayerHost } from './gpu-layer.js';
import { HoverPipeline } from './hover-pipeline.js';
import type { ChartGLPlugin, PluginApiOf, PluginGpu, PluginName } from './plugin-api.js';
import { PluginHost } from './plugin-host.js';
import { RenderLoop } from './render-loop.js';
import {
  SeriesHandle,
  SeriesRegistry,
  type SeriesApi,
  type SeriesDefinition,
  type SeriesState,
} from './series-registry.js';
import type { ChartTheme } from './theme.js';
import { ThemeController } from './theme-controller.js';
import { Viewport, type ViewportClient } from './viewport.js';
import { resolveViewportOptions } from './viewport-options.js';
import type { CoordinateSystem, PluginViewport, ViewportApi, ViewportOptions } from './viewport-types.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

// react/ reaches the core's errors through the core, never data/ itself (Architecture §7).
export { ChartGLError };

/**
 * What a chart is created with: its options and the plugins to install.
 *
 * @typeParam TPlugins - The plugin list, as a tuple of literal types when known, so
 *   {@link ChartCore.plugin} is typed.
 */
export interface ChartCoreInit<TPlugins extends readonly ChartGLPlugin[] = readonly ChartGLPlugin[]>
  extends ChartCoreOptions {
  /**
   * The plugins to install, in order, when the chart is created. Array order is draw order.
   *
   * @defaultValue `[]`: no plugin is installed implicitly.
   */
  readonly plugins?: TPlugins;
  /**
   * Receives every error the chart reports through its `error` event, from the start of the
   * constructor: what's reported while the chart is being created, such as an invalid theme value
   * in development or a plugin skipped in production, reaches no listener added afterwards.
   */
  readonly onError?: ChartEventListener<'error'>;
}

/**
 * The framework-free chart core behind one mounted `ChartGL`: time-chart's core class, refactored
 * (Architecture §7). It mounts into a host element, keeps its surfaces sized to the host, holds
 * the series and runs the frame-coalesced render loop. Plugins (FEAT-005), the viewport
 * (FEAT-006), the GPU layer (FEAT-007) and the theme (FEAT-008) plug into it.
 *
 * Nothing here runs when the module is imported: the host, `devicePixelRatio`,
 * `requestAnimationFrame` and `ResizeObserver` are only touched once a chart is created.
 *
 * The class is internal. `ChartGLHandle` (FEAT-009) and `PluginContext` (FEAT-005) expose its
 * capabilities.
 *
 * @typeParam TPlugins - The plugins it was created with, which type {@link ChartCore.plugin}.
 */
export class ChartCore<const TPlugins extends readonly ChartGLPlugin[] = readonly ChartGLPlugin[]> {
  /** The element the chart is mounted in. */
  readonly host: HTMLElement;
  readonly #layers: ChartLayers;
  readonly #events = new EventEmitter<ChartEventMap>();
  readonly #signals = new EventEmitter<CoreSignalMap>((error) => this.#onHookError(error));
  readonly #frameSteps = new EventEmitter<FrameStepMap>((error) => this.#onHookError(error));
  readonly #registry: SeriesRegistry;
  readonly #loop: RenderLoop;
  readonly #resizeObserver: ResizeObserver;
  /** Aborts on dispose, removing the core's own listeners from the event surface. */
  readonly #listeners = new AbortController();
  readonly #plugins: PluginHost;
  readonly #hover: HoverPipeline;
  readonly #viewport: Viewport;
  readonly #viewportApi: ViewportApi;
  /** The `viewport` option last applied, compared by reference. */
  #viewportOption: ViewportOptions | undefined;
  /** The display's pixel ratio when the chart was created. */
  readonly #devicePixelRatio: number;
  /** The theme, resolved from the host's computed style (FEAT-008). */
  readonly #theming: ThemeController;
  #padding: Padding;
  /** The `background` option, or `undefined` for the theme's background. */
  #background: string | undefined;
  #pixelRatioOption: number | undefined;
  #debugWebGL: boolean;
  #layout: ChartLayout;
  #state: ChartState = 'active';
  #disposing = false;
  /** The GPU layer, once a plugin has asked for GPU access and WebGL2 was available (FEAT-007). */
  #gpu: GpuLayer | undefined;
  /** The `WEBGL2_UNAVAILABLE` error, once creating the GPU layer failed: it's never tried again. */
  #gpuFailure: ChartGLError | undefined;
  /** Errors already reported, so one error object reaches the `error` event once. */
  readonly #reported = new WeakSet<ChartGLError>();

  /**
   * Mounts a chart into `host`: attaches or reuses its open shadow root, adds the surfaces,
   * starts observing the host's size, installs the plugins in array order and schedules the
   * first frame.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if an option is invalid. Nothing is mounted then.
   *   In development builds, also what installing the plugins throws: see
   *   {@link ChartCore.reconcilePlugins}. The chart is disposed first then.
   */
  constructor(host: HTMLElement, options: ChartCoreInit<TPlugins> = {}) {
    this.#padding = resolvePadding(options.padding);
    this.#background = checkBackground(options.background);
    this.#pixelRatioOption = checkPixelRatio(options.pixelRatio);
    this.#debugWebGL = resolveDebugWebGL(options.debugWebGL);
    const viewportOptions = resolveViewportOptions(options.viewport);
    this.#viewportOption = options.viewport;
    this.#devicePixelRatio = readDevicePixelRatio();

    this.host = host;
    this.#registry = new SeriesRegistry({
      data: (seriesId, kind) => {
        this.#loop.request();
        this.#signals.emit('data', { type: 'data', seriesId, kind });
        this.#events.emit('datachange', { seriesId, kind });
      },
      style: (seriesId, fields) => {
        this.#loop.request();
        this.#signals.emit('data', { type: 'style', seriesId, fields });
      },
    });
    this.#loop = new RenderLoop(
      (timestamp) => this.#runFrame(timestamp),
      () => this.#layout.width > 0 && this.#layout.height > 0,
      () => this.#hover.run(),
    );

    if (options.onError !== undefined) this.#events.on('error', options.onError);

    this.#layers = new ChartLayers(host);
    this.#layers.setBackground(this.#background);
    // Resolved before any plugin installs, so plugins read it from their first call (FEAT-008).
    this.#theming = new ThemeController(host, this.#layers.shadowRoot, (error) => this.reportError(error));
    this.#registry.setPalette(this.#theming.theme.palette);
    this.#layout = computeLayout(host.clientWidth, host.clientHeight, this.#padding, this.#pixelRatio());
    this.#layers.applyLayout(this.#layout);

    this.#resizeObserver = new ResizeObserver(() => this.#measure());
    this.#resizeObserver.observe(host);

    this.#viewport = new Viewport(
      {
        layout: () => this.#layout,
        requestFrame: () => this.#loop.request(),
        notifyChange: (state) => {
          this.notifyViewportChange(state);
          this.emit('viewportchange', state);
        },
        reportError: (error) => this.reportError(error),
      },
      viewportOptions,
    );
    this.#viewportApi = this.#viewport.forHost((method) => this.#guard(method));

    const listening = this.#listeners.signal;
    this.#plugins = new PluginHost(this, () => this.#hover.markStale(), listening);
    this.#hover = new HoverPipeline(
      {
        surface: this.#layers.eventSurface,
        plotArea: () => this.#layout.plotArea,
        hitTest: (point) => this.#plugins.hitTest(point),
        emit: (event) => this.#events.emit('hover', event),
        requestPass: () => this.#loop.requestPass(),
      },
      listening,
    );
    // The first dispose listener: plugins are disposed before anything added later, such as the
    // GPU layer, added on first GPU use, releases what they use.
    this.#signals.on('dispose', () => this.#plugins.disposeAll());
    this.#signals.on('dispose', () => this.#viewport.dispose());
    this.#signals.on('resize', (layout) => {
      this.#hover.markStale();
      this.#plugins.dispatch('resize', layout);
    });
    this.#signals.on('data', (signal) => {
      if (signal.type === 'data' && signal.kind === 'removed') this.#viewport.removeSeries(signal.seriesId);
      this.#hover.markStale();
      this.#plugins.dispatch('data', signal);
    });
    this.#signals.on('viewport', (signal) => {
      this.#hover.markStale();
      this.#plugins.dispatch('viewport', signal);
    });
    this.#frameSteps.on('viewport', (frame) => this.#viewport.commit(frame));
    this.#frameSteps.on('plugins', (frame) => this.#plugins.runFrame(frame));
    this.#frameSteps.on('plugins', () => this.#hover.run());

    this.#loop.request();

    if (options.plugins !== undefined) {
      try {
        this.#plugins.reconcile(options.plugins);
      } catch (error) {
        this.dispose();
        throw error;
      }
    }
  }

  /**
   * `active`, `context-lost` while the browser has dropped the chart's WebGL context, and
   * `disposed` after dispose. See {@link ChartState}.
   */
  get state(): ChartState {
    return this.#state;
  }

  /** The current layout: host size, pixel ratio, padding and plot area. */
  get layout(): ChartLayout {
    return this.#layout;
  }

  /**
   * The background colour in effect: the `background` option, or else the theme's background. See
   * {@link ChartCoreOptions.background}.
   */
  get background(): string {
    return this.#background ?? this.#theming.theme.background;
  }

  /**
   * The resolved theme: what the host's `--chartgl-*` custom properties resolved to when the chart
   * was created or at the last {@link ChartCore.refreshTheme}. See {@link ChartTheme}.
   */
  get theme(): ChartTheme {
    return this.#theming.theme;
  }

  /** The theme's resolver, for the plugin host: plugin colours, colormaps and lookup textures. */
  get theming(): ThemeController {
    return this.#theming;
  }

  /** The chart's surfaces, for the plugin host (FEAT-005) and the GPU layer (FEAT-007). */
  get layers(): ChartLayers {
    return this.#layers;
  }

  /** Whether the `debugWebGL` option is on. See {@link ChartCoreOptions.debugWebGL}. */
  get debugWebGL(): boolean {
    return this.#debugWebGL;
  }

  /**
   * The GPU canvas and its WebGL2 context, or `undefined` while no plugin has asked for GPU access
   * or WebGL2 was unavailable.
   */
  get gpu(): { readonly canvas: HTMLCanvasElement; readonly gl: WebGL2RenderingContext } | undefined {
    return this.#gpu;
  }

  /**
   * The chart's coordinate system, derived from its chart-type plugins (AD-009): polar when every
   * one supports only polar coordinates, Cartesian otherwise, and Cartesian when there are none.
   */
  get coordinateSystem(): CoordinateSystem {
    return this.#viewport.coordinateSystem;
  }

  /**
   * The chart's viewport, the only writer of scale domains (AD-005): read its state, constraints
   * and scales; request changes, set modes and constraints, reset. `ChartGLHandle.viewport`
   * forwards it (FEAT-009). Its methods throw `CHART_DISPOSED` after dispose in development builds
   * and do nothing in production builds.
   */
  get viewport(): ViewportApi {
    return this.#viewportApi;
  }

  /**
   * Requests a redraw. It only marks the chart dirty and schedules a frame, so any number of
   * calls before that frame runs cost one frame.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds. Production
   *   builds ignore the call.
   */
  update(): void {
    if (this.#guard('update')) this.#loop.request();
  }

  /**
   * Re-measures the host, for size changes the `ResizeObserver` misses. If the size changed,
   * the surfaces are laid out again, plugins get the resize signal and one frame is scheduled.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds.
   */
  resize(): void {
    if (this.#guard('resize')) this.#measure();
  }

  /**
   * Changes options. Options present in `options` are set, and set to their defaults when
   * `undefined`. Options absent keep their values. Changing padding or the pixel ratio relayouts
   * the chart; any change schedules one frame. A new `viewport` option changes the scale types and
   * constraints, and what `viewport.reset()` returns to; it doesn't move the current view.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if an option is invalid. No option changes then.
   *   `CHART_DISPOSED` after dispose, in development builds.
   */
  setOptions(options: ChartCoreOptions): void {
    if (!this.#guard('setOptions')) return;
    const padding = 'padding' in options ? resolvePadding(options.padding) : this.#padding;
    const background = 'background' in options ? checkBackground(options.background) : this.#background;
    const pixelRatioOption = 'pixelRatio' in options ? checkPixelRatio(options.pixelRatio) : this.#pixelRatioOption;
    const debugWebGL = 'debugWebGL' in options ? resolveDebugWebGL(options.debugWebGL) : this.#debugWebGL;
    const viewportChanged = 'viewport' in options && options.viewport !== this.#viewportOption;
    const viewportOptions = viewportChanged ? resolveViewportOptions(options.viewport) : undefined;

    if (background !== this.#background) {
      this.#background = background;
      this.#layers.setBackground(background);
      this.#gpu?.setClearColor(this.#clearColor());
      this.#loop.request();
    }
    if (debugWebGL !== this.#debugWebGL) {
      this.#debugWebGL = debugWebGL;
      this.#loop.request();
    }
    if (viewportOptions !== undefined) {
      this.#viewportOption = options.viewport;
      this.#viewport.setOptions(viewportOptions);
    }
    const previousRatio = this.#pixelRatio();
    this.#pixelRatioOption = pixelRatioOption;
    if (!samePadding(padding, this.#padding) || this.#pixelRatio() !== previousRatio) {
      this.#padding = padding;
      this.#relayout(this.#layout.width, this.#layout.height);
    }
  }

  /**
   * Adds a series after the existing ones, emits `datachange` and schedules a frame, which syncs
   * its whole store.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the id is already in use or the definition or
   *   data is invalid. The chart's series are then unchanged. `CHART_DISPOSED` after dispose, in
   *   development builds.
   */
  addSeries(definition: SeriesDefinition): void {
    if (this.#guard('addSeries')) this.#registry.add(definition);
  }

  /**
   * Removes a series, emits `datachange` and schedules a frame. Its store is released, and
   * consumers release everything they cached from it.
   *
   * @returns Whether a series with this id existed.
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds.
   */
  removeSeries(id: string): boolean {
    return this.#guard('removeSeries') ? this.#registry.remove(id) : false;
  }

  /**
   * The API that changes one series' data and style.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if no series has this id. `CHART_DISPOSED` after
   *   dispose, in development builds. Production builds then return an API that ignores every
   *   call.
   */
  series(id: string): SeriesApi {
    if (!this.#guard('series')) return new SeriesHandle(this.#registry, id, () => false);
    if (!this.#registry.has(id)) {
      throw new ChartGLError('INVALID_DATA', `series ${JSON.stringify(id)}: no series has this id.`);
    }
    return new SeriesHandle(this.#registry, id, (method) => this.#guard(method));
  }

  /**
   * Read access to one series, or `undefined` if no series has this id.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds. Production
   *   builds then return `undefined`.
   */
  getSeries(id: string): SeriesState | undefined {
    return this.#guard('getSeries') ? this.#registry.get(id) : undefined;
  }

  /**
   * Every series, in insertion order.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds. Production
   *   builds then return an empty list.
   */
  listSeries(): readonly SeriesState[] {
    return this.#guard('listSeries') ? this.#registry.list() : [];
  }

  /**
   * Subscribes to one of the chart's events. Does nothing once the chart is disposed: every
   * listener is dropped then.
   */
  on<K extends ChartEventType>(type: K, listener: ChartEventListener<K>, options?: ListenOptions): void {
    if (this.#state !== 'disposed') this.#events.on(type, listener, options);
  }

  /**
   * Applies a new plugin array: the reconcile operation the `plugins` prop (FEAT-009) uses
   * (Architecture §9, "Plugins" row). Plugins are matched by name:
   * - a name not installed is installed;
   * - an installed name no longer present is disposed;
   * - same name and type with equal options is left alone (see `ChartGLPlugin.options`: a
   *   re-created function option isn't a change, and the plugin's wrapper calls the new one);
   * - same name and type with changed options gets `update(options)`, or is disposed and
   *   reinstalled at the same position if it doesn't implement `update`;
   * - same name with another type is disposed, and the new plugin installed at that position.
   *
   * Draw order then follows the new array, without reinstalling plugins that only moved. An array
   * whose plugins are all unchanged does no work at all: no install, dispose, update, DOM change
   * or frame. Inline arrays such as `[lineChart(), chartZoom()]` are therefore safe.
   *
   * @throws {@link ChartGLError} In development builds: `INVALID_PLUGIN` for a malformed entry or
   *   a `chart-type` plugin missing `hitTest` or `legendItems`, and `PLUGIN_NAME_CONFLICT` for two
   *   plugins with one name, before anything changes; and whatever a plugin's `install` or
   *   `update` throws, except runtime failures such as `WEBGL2_UNAVAILABLE`. Production builds,
   *   and every build for runtime failures, skip the offending plugin, report the error through
   *   the `error` event and install the others. `CHART_DISPOSED` after dispose, in development builds.
   */
  reconcilePlugins(plugins: readonly ChartGLPlugin[]): void {
    if (this.#guard('reconcilePlugins')) this.#plugins.reconcile(plugins);
  }

  /**
   * The runtime `api` of the installed plugin named `name`, or `undefined` if no plugin of that
   * name is installed or it has no api. Typed from the plugin list the chart was created with.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds. Production
   *   builds then return `undefined`.
   */
  plugin<TName extends PluginName<TPlugins>>(name: TName): PluginApiOf<TPlugins, TName> | undefined {
    if (!this.#guard('plugin')) return undefined;
    return this.#plugins.plugin(name) as PluginApiOf<TPlugins, TName> | undefined;
  }

  /**
   * Announces that the viewport committed new domains. The viewport (FEAT-006) calls it during a
   * frame's `viewport` step: plugins get the `viewport` signal, and the hover pipeline hit-tests
   * again later in that frame if the pointer is over the plot area.
   */
  notifyViewportChange(change: ViewportSignal): void {
    if (this.#state !== 'disposed') this.#signals.emit('viewport', change);
  }

  /**
   * Switches the coordinate system. The plugin host calls it when the chart-type plugins change
   * the system (FEAT-006 FR 25), before installing plugins.
   */
  setCoordinateSystem(system: CoordinateSystem): void {
    if (this.#state !== 'disposed') this.#viewport.setCoordinateSystem(system);
  }

  /** The viewport facade for one plugin, for its `PluginContext.viewport`. */
  pluginViewport(client: ViewportClient): PluginViewport {
    return this.#viewport.forPlugin(client);
  }

  /**
   * GPU access for one plugin, for its `PluginContext.requestGpu()` (FEAT-007). The first call
   * creates the GPU canvas and its WebGL2 context, and later calls share them. Registrations and
   * restore hooks are released when `client.signal` aborts.
   *
   * @throws {@link ChartGLError} `WEBGL2_UNAVAILABLE` if the browser can't create a WebGL2 context.
   *   The first failure is reported through the `error` event; the chart doesn't try again, and
   *   every later call throws the same error. `CHART_DISPOSED` if the chart is being or has been
   *   disposed and has no GPU layer.
   */
  pluginGpu(client: GpuClient): PluginGpu {
    return this.#gpuLayer().accessFor(client);
  }

  /** Unsubscribes a listener. Safe to call at any time, including after dispose. */
  off<K extends ChartEventType>(type: K, listener: ChartEventListener<K>): void {
    this.#events.off(type, listener);
  }

  /**
   * Emits one of the chart's events. For the features that own the events this one doesn't emit
   * itself, such as `viewportchange` (FEAT-006).
   */
  emit<K extends ChartEventType>(type: K, payload: ChartEventMap[K]): void {
    if (this.#state !== 'disposed') this.#events.emit(type, payload);
  }

  /** Subscribes to one of the core's internal signals. See {@link CoreSignalMap}. */
  onSignal<K extends keyof CoreSignalMap>(
    type: K,
    listener: (payload: CoreSignalMap[K]) => void,
    options?: ListenOptions,
  ): void {
    if (this.#state !== 'disposed') this.#signals.on(type, listener, options);
  }

  /**
   * Adds a hook to one step of every frame. Hooks of a step run in the order they were added. A
   * hook that throws a {@link ChartGLError} has it reported through the `error` event, and the
   * frame carries on. See {@link FrameStepMap}.
   */
  addFrameHook(step: FrameStep, hook: (frame: FrameContext) => void, options?: ListenOptions): void {
    if (this.#state !== 'disposed') this.#frameSteps.on(step, hook, options);
  }

  /**
   * Reports a runtime failure through the `error` event. Ignored once disposed. An error object is
   * reported once: reporting the same object again does nothing, so a failure that several callers
   * pass on, such as `WEBGL2_UNAVAILABLE`, reaches the host application once.
   */
  reportError(error: ChartGLError): void {
    if (this.#state === 'disposed' || this.#reported.has(error)) return;
    this.#reported.add(error);
    this.emit('error', error);
  }

  /**
   * Resolves the theme again from the host's current computed style, then redraws (FEAT-008). Call
   * it after changing `--chartgl-*` custom properties, for example when the page switches to dark
   * mode: the chart doesn't watch CSS.
   *
   * Everything coloured from the theme follows:
   * - series without a colour of their own take the new palette, each change announced as a style
   *   change;
   * - the GPU canvas's clear colour is read again from the background;
   * - colour lookup textures that follow the theme are rebuilt, those whose colours changed only;
   * - plugins get the `theme` signal, if anything changed, and restyle what they drew.
   *
   * Series data is never re-uploaded. One frame is scheduled either way.
   *
   * @throws {@link ChartGLError} `CHART_DISPOSED` after dispose, in development builds. Production
   *   builds ignore the call.
   */
  refreshTheme(): void {
    if (!this.#guard('refreshTheme')) return;
    const changed = this.#theming.refresh();
    const theme = this.#theming.theme;
    this.#registry.setPalette(theme.palette);
    this.#gpu?.setClearColor(this.#clearColor());
    if (changed) this.#plugins.dispatch('theme', theme);
    this.#loop.request();
  }

  /**
   * Disposes the chart. Idempotent. In order:
   * 1. stops the render loop, so no frame runs afterwards;
   * 2. emits the `dispose` signal: plugins are disposed, in reverse array order (FEAT-005), and
   *    through them renderers, transforms and GPU resources; then the GPU layer, if there is one,
   *    deletes any resource still registered, removes its canvas, shrinks it to 0 × 0 and releases
   *    the WebGL context (FEAT-007);
   * 3. releases the series' stores;
   * 4. removes every node the chart added to the shadow root, styles included, and the core's
   *    pointer listeners;
   * 5. disconnects the `ResizeObserver`;
   * 6. drops every event listener.
   *
   * The shadow root stays on the host, which a new chart can then be created on.
   */
  dispose(): void {
    if (this.#state === 'disposed' || this.#disposing) return;
    this.#disposing = true;
    this.#loop.stop();
    this.#signals.emit('dispose', undefined);
    this.#registry.clear();
    this.#layers.remove();
    this.#listeners.abort();
    this.#resizeObserver.disconnect();
    this.#events.clear();
    this.#signals.clear();
    this.#frameSteps.clear();
    this.#state = 'disposed';
  }

  /** Runs one frame (Architecture §12, Frame pipeline). See {@link FrameStepMap}. */
  #runFrame(timestamp: number): void {
    const start = performance.now();
    const frame: FrameContext = { timestamp, syncs: this.#registry.beginFrame() };

    for (const step of ['sync', 'viewport', 'plugins'] as const) {
      this.#frameSteps.emit(step, frame);
      // A hook disposed the chart: everything the frame would touch is gone.
      if (this.#disposing) return;
    }
    this.#registry.acknowledgeFrame();
    this.#events.emit('frame', { timestamp, duration: performance.now() - start });
  }

  /** Re-measures the host and relayouts if its size changed. */
  #measure(): void {
    if (this.#disposing) return;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width !== this.#layout.width || height !== this.#layout.height) this.#relayout(width, height);
  }

  /** Lays the surfaces out for a host `width` × `height`, signals it and schedules a frame. */
  #relayout(width: number, height: number): void {
    this.#layout = computeLayout(width, height, this.#padding, this.#pixelRatio());
    this.#layers.applyLayout(this.#layout);
    this.#signals.emit('resize', this.#layout);
    this.#loop.request();
  }

  #pixelRatio(): number {
    return this.#pixelRatioOption ?? this.#devicePixelRatio;
  }

  /** The GPU layer, created on first use. See {@link ChartCore.pluginGpu}. */
  #gpuLayer(): GpuLayer {
    if (this.#gpu !== undefined) return this.#gpu;
    if (this.#gpuFailure !== undefined) throw this.#gpuFailure;
    if (this.#disposing || this.#state === 'disposed') {
      // A plugin's dispose() asking for GPU access: a context created now would never be released.
      throw new ChartGLError('CHART_DISPOSED', 'chart: GPU access was requested while the chart was being disposed.');
    }
    const layer = GpuLayer.create(this.#gpuHost(), this.#clearColor());
    if (layer === undefined) {
      this.#gpuFailure = new ChartGLError(
        'WEBGL2_UNAVAILABLE',
        "chart: WebGL2 is unavailable: this browser or device can't create a WebGL2 context, or it's turned off. Plugins that draw on the GPU aren't installed; the rest of the chart keeps working.",
      );
      this.reportError(this.#gpuFailure);
      throw this.#gpuFailure;
    }
    this.#gpu = layer;
    // Added after the plugin host's listener, so plugins release their resources first.
    this.#signals.on('dispose', () => layer.dispose());
    this.#frameSteps.on('sync', () => layer.beginFrame());
    this.#frameSteps.on('plugins', () => layer.endFrame());
    return layer;
  }

  /** What the GPU layer sees of the chart. */
  #gpuHost(): GpuLayerHost {
    return {
      layers: this.#layers,
      layout: () => this.#layout,
      debugWebGL: () => this.#debugWebGL,
      contextLost: () => {
        if (this.#disposing || this.#state === 'disposed') return;
        this.#state = 'context-lost';
        this.#events.emit('contextlost', undefined);
        this.reportError(
          new ChartGLError(
            'CONTEXT_LOST',
            'chart: the WebGL context was lost. GPU drawing is paused until the browser restores it; data operations keep working.',
          ),
        );
      },
      contextRestored: () => {
        if (this.#disposing || this.#state === 'disposed') return;
        this.#state = 'active';
        this.#events.emit('contextrestored', undefined);
        this.#loop.request();
      },
      reportError: (error) => this.reportError(error),
    };
  }

  /**
   * The background as a premultiplied WebGL clear colour: the colour the browser computed for the
   * background element, which resolves the theme property and `::part(background)` rules, or else
   * the background in effect. Transparent if neither parses.
   */
  #clearColor(): Rgba {
    const theming = this.#theming;
    const color = theming.parseColor(this.#layers.computedBackground()) ?? theming.parseColor(this.background) ?? TRANSPARENT;
    return premultiply(color);
  }

  /**
   * Whether the chart can take a call to `method`. After dispose, development builds throw and
   * production builds ignore the call (time-chart threw in every build).
   */
  #guard(method: string): boolean {
    if (this.#state !== 'disposed') return true;
    if (process.env.NODE_ENV !== 'production') {
      throw new ChartGLError('CHART_DISPOSED', `chart: ${method}() was called after the chart was disposed.`);
    }
    return false;
  }

  /**
   * A hook or signal listener threw. A {@link ChartGLError} is a runtime failure, reported
   * through `error`. Anything else is a bug, rethrown asynchronously as the browser does for a
   * throwing DOM listener. Either way the frame or dispose carries on.
   */
  #onHookError(error: unknown): void {
    if (error instanceof ChartGLError) this.reportError(error);
    else rethrowAsync(error);
  }
}
