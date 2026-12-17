// The plugin-authoring surface (Architecture §7, §9; AD-004). Charts, plugins and renderers reach
// the core through this module only, the same surface the package exports to third-party plugin
// authors. A capability a built-in plugin needs is added here, never reached around.
import type { GpuDevice, GpuLimits, GpuResourceKind, GpuResourceMap } from '../gl/gpu-device.js';
import type { Rgba } from './clear-color.js';
import type { ChartEventListener, ChartEventType, FrameContext, SeriesSignal, ViewportSignal } from './chart-events.js';
import type { ChartLayout } from './chart-options.js';
import type { ListenOptions } from './event-emitter.js';
import type {
  ChartLegendItem,
  GestureCondition,
  GestureHandlers,
  Hit,
  HitTestResult,
  LegendItem,
  PlotPoint,
  PointSelection,
  RegionQuerySupport,
  SelectEvent,
  SelectionRegion,
  SelectionStyle,
  TouchHandling,
} from './plugin-contracts.js';
import type { SeriesApi, SeriesState } from './series-registry.js';
import type { ChartTheme, ThemeColormap } from './theme.js';
import type { CoordinateSystem, PluginViewport } from './viewport-types.js';

export type { GpuDevice, GpuLimits, GpuResourceKind, GpuResourceMap } from '../gl/gpu-device.js';
export type {
  ChartEventListener,
  ChartEventMap,
  ChartEventType,
  ChartState,
  DataChangeEvent,
  DataChangeKind,
  FrameContext,
  FrameEvent,
  SeriesSignal,
  SeriesStyleField,
  SeriesSync,
  ViewportSignal,
} from './chart-events.js';
export type { ChartLayout, Padding, PlotArea } from './chart-options.js';
export type { ChartPart } from './chart-layers.js';
export type { Rgba } from './clear-color.js';
export type { ListenOptions } from './event-emitter.js';
export type {
  BoxRegion,
  ChartLegendItem,
  DataPoint,
  GestureCondition,
  GestureHandlers,
  Hit,
  HitTestResult,
  HoverEvent,
  LassoRegion,
  LegendItem,
  ModifierKey,
  PlotPoint,
  PointerKind,
  PointSelection,
  RegionQuerySupport,
  SelectEvent,
  SelectionRegion,
  SelectionShape,
  SelectionStyle,
  TouchHandling,
} from './plugin-contracts.js';
export type {
  ReadonlySeriesStore,
  SeriesApi,
  SeriesData,
  SeriesState,
  SeriesStore,
  SeriesStyle,
} from './series-registry.js';
export type { ChartTheme, ThemeColormap, ThemeOverlayColors } from './theme.js';
export type {
  AxisConstraintOptions,
  AxisConstraints,
  AxisMode,
  AxisScaleType,
  AxisState,
  CartesianAxis,
  CartesianScales,
  CartesianViewportState,
  CoordinateSystem,
  Domain,
  DomainBounds,
  ExtentContribution,
  ExtentProvider,
  IndexLabels,
  PluginViewport,
  PolarAxis,
  PolarAxisOptions,
  PolarScales,
  PolarViewportState,
  ScaleType,
  ViewportApi,
  ViewportAxis,
  ViewportChangeEvent,
  ViewportConstraintOptions,
  ViewportConstraints,
  ViewportMode,
  ViewportModes,
  ViewportOptions,
  ViewportRequest,
  ViewportScales,
  ViewportState,
  XAxisMode,
  XAxisOptions,
  XScale,
  XScaleType,
  YAxisOptions,
} from './viewport-types.js';

/**
 * What a plugin is:
 * - `chart-type`: draws series and implements the `hitTest` and `legendItems` contracts, such as
 *   `lineChart`. The chart's coordinate system comes from its chart-type plugins.
 * - `interaction`: responds to the user, such as zoom, pan and the tooltip.
 * - `decoration`: draws around or over the data, such as axes, grid and legend.
 */
export type PluginKind = 'chart-type' | 'interaction' | 'decoration';

/**
 * What a plugin's `install` returns: the installed plugin, one per chart it's installed in.
 *
 * @typeParam TApi - The runtime API the chart's `plugin(name)` returns.
 * @typeParam TOptions - The plugin's options, as its definition carries them.
 */
export interface PluginInstance<TApi = unknown, TOptions extends object = object> {
  /**
   * Applies new options without reinstalling. The chart calls it when the plugin array is
   * reconciled and this plugin's options changed (see {@link PluginDefinitionBase.options}).
   * Without it, the plugin is disposed and reinstalled instead, so every built-in should implement
   * a cheap one (AD-003).
   *
   * `options` holds the same function wrappers as the options `install` received, for function
   * options that were already functions: see {@link FeaturePlugin.install}.
   */
  update?(options: TOptions): void;
  /**
   * Releases what the plugin holds that its context doesn't release by itself. Runs when the
   * plugin is removed or reinstalled, and when the chart is disposed. Afterwards, whether or not
   * this throws, the context's `signal` aborts, which releases every subscription made through the
   * context and every DOM listener added with that signal, and the plugin's SVG group and HTML
   * container are removed with everything in them.
   */
  dispose?(): void;
  /** The plugin's runtime API, which the chart's `plugin(name)` returns. */
  readonly api?: TApi;
}

/**
 * What a `chart-type` plugin's `install` returns: a {@link PluginInstance} that also implements
 * the two contracts consumers such as tooltip, crosshair and legend rely on (Architecture §9).
 * Both cover only the series the plugin draws ({@link PluginContext.drawnSeries}).
 */
export interface ChartTypePluginInstance<TApi = unknown, TOptions extends object = object>
  extends PluginInstance<TApi, TOptions> {
  /**
   * What this plugin draws under `pointer`, given in plot-area pixels, nearest first or in
   * series order. Exclude hidden series and hidden items, and anything not drawn. Runs at most
   * once per animation frame, so keep it within the frame budget: binary search for ordered
   * data, a spatial index for scatter data (Architecture §12, Hit-testing).
   */
  hitTest(pointer: PlotPoint): readonly HitTestResult[];
  /**
   * The items a legend lists for this plugin: one per series it draws, or one per category
   * within a series. Call {@link PluginContext.notifyLegendItemsChanged} whenever the result
   * would change, such as when a series is added or removed or its name, colour or visibility
   * changes.
   */
  legendItems(): readonly LegendItem[];
  /**
   * Optional, the region-query contract (Architecture §9, AD-014): the points this plugin draws
   * inside `region`, given in data space, per series, as indices into each series' store. Point
   * selection plugins such as `chartSelect` call it once, when the end user finishes drawing a box
   * or a lasso; a chart type without it is left out of selections.
   *
   * Return an entry for every series the plugin draws, an empty array for one with no point inside.
   * Include only points that are drawn and visible: leave out hidden series, hidden categories and
   * points not drawn, such as those with a non-finite coordinate. Return each array's indices
   * ascending and without repeats; `chartSelect` sorts arrays that aren't.
   *
   * It may run over millions of points: use a spatial index, visit only what intersects the
   * region, and loop rather than spreading arrays or recursing over points (Architecture §11).
   */
  hitTestRegion?(region: SelectionRegion): PointSelection;
  /**
   * Optional, the region-query contract's highlight (AD-014): shows `selection` by multiplying the
   * opacity of every point it doesn't hold by `style.dimOpacity`, until the next call. `null`
   * shows every point normally again. A series the plugin draws that has no entry in `selection`
   * has every point dimmed. Indices are ascending and unique, and each is below its series' length
   * at the time of the call.
   *
   * Called again whenever the selection changes, including when data changes move or drop selected
   * points, so keep the latest selection and apply it on the next frame. A GPU chart type keeps
   * what it needs to redraw it after a context restore. Changing the highlight never re-uploads
   * series data (Architecture §10).
   */
  setSelection?(selection: PointSelection | null, style: SelectionStyle): void;
}

/** What every plugin definition has, whatever its kind. */
export interface PluginDefinitionBase<TName extends string = string, TOptions extends object = object> {
  /**
   * Identifies the plugin within one chart: unique among the chart's plugins, and not empty.
   * `plugin(name)` looks the plugin up by it.
   *
   * Built-in factories take it from their `name` option, and default it to the factory's own
   * name, such as `chartZoom` for `chartZoom()`. Two plugins of the same type in one chart need
   * distinct names (AD-003).
   */
  readonly name: TName;
  /**
   * Identifies what the plugin is, independently of its name, so the chart can tell a changed
   * plugin from a different one with the same name when the plugin array is reconciled. Built-in
   * factories use their own name, such as `chartZoom`. Not empty.
   */
  readonly type: string;
  /** The coordinate systems the plugin works in. At least one. */
  readonly supportedCoordinates: readonly CoordinateSystem[];
  /**
   * The options the plugin was made with. Put everything that configures the plugin here.
   *
   * When the plugin array is reconciled, a plugin whose name and type are unchanged is left alone
   * if its options equal the ones in effect: the same keys, and each pair of values equal, meaning
   * - the same by `Object.is`;
   * - two functions, always: an inline callback re-created on every render isn't a change. The
   *   plugin calls the newest one through a wrapper (see {@link FeaturePlugin.install});
   * - two arrays of the same length whose elements are the same by `Object.is`;
   * - two plain objects with the same keys whose values are the same by `Object.is`.
   *
   * Comparison goes one level deep: something nested inside an array or object, a function
   * included, is compared by identity. Otherwise the chart calls the plugin's `update(options)`.
   *
   * @defaultValue `undefined`, which compares equal to `{}`.
   */
  readonly options?: TOptions;
}

/**
 * The definition of a `chart-type` plugin: one that draws series and determines the chart's
 * coordinate system. Its instance must implement `hitTest` and `legendItems`.
 *
 * **Series assignment.** The plugin draws every series it {@link ChartTypePlugin.accepts},
 * restricted to {@link ChartTypePlugin.series} when that's set. A series that two chart-type
 * plugins without a restriction both accept is drawn by both; development builds warn about it.
 */
export interface ChartTypePlugin<TName extends string = string, TApi = unknown, TOptions extends object = object>
  extends PluginDefinitionBase<TName, TOptions> {
  readonly kind: 'chart-type';
  /**
   * The series ids the plugin is restricted to. Built-in chart-type factories set it from their
   * `series` option.
   *
   * @defaultValue `undefined`: every series the plugin accepts.
   */
  readonly series?: readonly string[];
  /**
   * Whether the plugin can draw `series`, from its store's kind and columns. Must be cheap and
   * free of side effects: the chart calls it whenever series assignment is needed.
   */
  accepts(series: SeriesState): boolean;
  /**
   * Installs the plugin into one chart. See {@link FeaturePlugin.install}; the instance must also
   * implement the chart-type contracts.
   */
  install(ctx: PluginContext, options: TOptions): ChartTypePluginInstance<TApi, TOptions>;
}

/** The definition of an `interaction` or `decoration` plugin. */
export interface FeaturePlugin<TName extends string = string, TApi = unknown, TOptions extends object = object>
  extends PluginDefinitionBase<TName, TOptions> {
  readonly kind: 'interaction' | 'decoration';
  /**
   * Installs the plugin into one chart. Called once per chart, when the chart is created with
   * the plugin or when a reconciled array adds it. Everything the plugin creates or allocates
   * happens here or later, never in its factory. Register listeners through `ctx`, or with
   * `ctx.signal`, so they're released with the plugin.
   *
   * A throw here is a failed install: development builds propagate it, production builds skip
   * the plugin, release what it registered and report the error through the `error` event. A
   * runtime failure, a `ChartGLError` with code `WEBGL2_UNAVAILABLE`, `CONTEXT_LOST`,
   * `DATA_TOO_LARGE` or `WEBGL_ERROR`, is handled the production way in every build, so a chart
   * without WebGL2 keeps its other plugins.
   *
   * @param ctx - The plugin's access to the chart.
   * @param options - The options to use: the definition's {@link PluginDefinitionBase.options},
   *   `{}` when left out. Each top-level function in them is replaced by a stable wrapper that
   *   calls that option's function in the newest definition applied, since a re-created function
   *   isn't a change and doesn't call `update`. Options without a function are the definition's
   *   own object. Read options from here and from `update`'s argument, not from the factory's own
   *   variables, so callbacks stay current.
   */
  install(ctx: PluginContext, options: TOptions): PluginInstance<TApi, TOptions>;
}

/**
 * A plugin definition: what a plugin factory such as `chartZoom()` returns, and what the chart's
 * `plugins` array holds (Architecture §9, Plugin contract).
 *
 * A factory returns a plain definition and does no work: no DOM node, listener or GPU resource
 * exists until a chart installs it. One definition can be installed into several charts, each
 * getting an independent instance, and stays the caller's.
 *
 * **Rendering text.** Plugins render strings they're given, such as series names and labels, as
 * text only: `textContent` or D3's `.text()`, never `innerHTML` or D3's `.html()` (Architecture
 * §11). The context offers no HTML-string sink.
 *
 * @typeParam TName - The plugin's name, as a literal type when known, so `plugin(name)` is typed.
 * @typeParam TApi - The runtime API `plugin(name)` returns.
 * @typeParam TOptions - The plugin's options.
 */
export type ChartGLPlugin<TName extends string = string, TApi = unknown, TOptions extends object = object> =
  | ChartTypePlugin<TName, TApi, TOptions>
  | FeaturePlugin<TName, TApi, TOptions>;

/** The names of the plugins in a plugin list: `string` when any name isn't a literal type. */
export type PluginName<TPlugins extends readonly ChartGLPlugin[]> = TPlugins[number]['name'];

/**
 * The runtime API type of the plugin named `TName` in the plugin list `TPlugins`: what
 * `plugin(name)` returns when such a plugin is installed. `unknown` when a plugin in the list
 * has a name that isn't a literal type, since it could be the one.
 */
// Each plugin of the list (distributed through `infer`) contributes its api type if its name is
// `TName`, or could be because its name type is plain `string`.
export type PluginApiOf<TPlugins extends readonly ChartGLPlugin[], TName extends string> =
  TPlugins[number] extends infer TPlugin
    ? TPlugin extends { readonly name: infer TPluginName; install(ctx: PluginContext, options: never): infer TInstance }
      ? (string extends TPluginName ? true : TName extends TPluginName ? true : false) extends true
        ? TInstance extends { readonly api?: infer TApi }
          ? TApi
          : never
        : never
      : never
    : never;

/**
 * The signals a plugin subscribes to through {@link PluginContext.on}. Each maps a signal name to
 * its payload.
 */
export interface PluginSignalMap {
  /**
   * A frame is being drawn: draw here. Plugins are called in plugin order, which is draw order,
   * after the stores are synced and the viewport is recomputed.
   */
  frame: FrameContext;
  /** The layout changed: the host's size, the padding or the pixel ratio. */
  resize: ChartLayout;
  /**
   * The viewport committed a new state: domains, modes, scale types or coordinate system. Sent
   * during the frame, before any plugin draws, at most once per frame. The payload is the state,
   * which {@link PluginViewport.state} also returns.
   */
  viewport: ViewportSignal;
  /**
   * A series changed: its data (`type: 'data'`), or only its name, colour or visibility
   * (`type: 'style'`). On a `removed` data change, release everything cached from that series.
   */
  data: SeriesSignal;
  /**
   * A chart-type plugin's legend items changed, or the set of chart-type plugins did. Read
   * {@link PluginContext.legendItems} again.
   */
  legenditems: undefined;
  /**
   * The theme changed: `refreshTheme()` resolved values that differ from the previous ones. The
   * payload is the new theme, which {@link PluginContext.theme} also returns. Restyle what you
   * styled from the old one, and redraw on the next frame, which the chart has already requested.
   *
   * By the time it's sent, series whose default colour changed have had their `data` signal with
   * `type: 'style'`, and the lookup textures that follow the theme have been rebuilt.
   */
  theme: ChartTheme;
  /**
   * The chart is being disposed. Every plugin's `dispose()` runs afterwards. To release resources
   * whenever this plugin goes away, removal included, use `dispose()` or the context's `signal`.
   */
  dispose: undefined;
}

/**
 * A rectangle in device pixels, in WebGL window coordinates: `x` from the canvas's left edge and
 * `y` from its **bottom** edge, as `gl.viewport` and `gl.scissor` take them.
 */
export interface GlViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A plugin's access to its chart's GPU, from {@link PluginContext.requestGpu}. Every plugin of a
 * chart shares the chart's one WebGL2 context, `gl`; registrations and restore hooks are each
 * plugin's own.
 *
 * **Drawing.** Draw in a `frame` listener. Before any plugin's `frame` listener runs, the chart
 * clears the canvas to its background and sets `gl.viewport` and the scissor test to the plot area
 * ({@link PluginGpu.plotViewport}), so marks never cover the padding where axes sit. Plugins draw
 * in plugin order. A plugin that changes the viewport, the scissor box or other shared state, for
 * example to draw into a framebuffer, restores it before returning.
 *
 * **Resources.** {@link PluginGpu.register} everything you allocate. The chart deletes what's still
 * registered when the plugin is disposed, removal included, and when the chart is disposed. GPU
 * resources are caches of the CPU data stores, which stay authoritative (Architecture §10).
 *
 * **Context loss.** The browser can drop the context at any time: after a driver reset, or when
 * the page has more live WebGL contexts than it allows. The chart's state is then `context-lost`:
 * WebGL calls do nothing, registered resources are gone, `frame` listeners keep running for
 * everything that isn't GPU work, and {@link PluginGpu.contextLost} is `true`. When the browser
 * restores the context, the chart runs every {@link PluginGpu.onRestore} hook, in which each plugin
 * rebuilds its resources from the full current contents of its stores and options, then redraws.
 */
export interface PluginGpu extends GpuDevice {
  /**
   * The chart's WebGL2 context: the same object for every plugin of the chart, before and after a
   * context loss. Its state is reset to WebGL's defaults by a restore.
   */
  readonly gl: WebGL2RenderingContext;
  /**
   * The device limits. Check sizes against them **before** allocating, and report
   * `ChartGLError('DATA_TOO_LARGE')` instead of allocating what doesn't fit (Architecture §11).
   * Read again after a restore, which can change them.
   */
  readonly limits: GpuLimits;
  /**
   * Whether the chart's `debugWebGL` option is on. Plugins that build programs without the chart's
   * helpers check compile and link status with the log when it is, and report failures as
   * `ChartGLError('WEBGL_ERROR')`.
   */
  readonly debug: boolean;
  /** Names this plugin in error messages, as `plugin "name"`. */
  readonly label: string;
  /**
   * Whether the context is lost. While it is, skip GPU work: WebGL calls do nothing and objects
   * created return nothing usable. `false` again from the start of the restore hooks.
   */
  readonly contextLost: boolean;
  /**
   * The plot area in device pixels, in WebGL window coordinates: what `gl.viewport` and
   * `gl.scissor` are set to before plugins draw. Computed from the chart's layout, so after a
   * resize it's the new area, which the canvas takes from the next frame.
   */
  readonly plotViewport: GlViewport;
  /**
   * Registers a GPU object this plugin allocated, so the chart deletes it when the plugin is
   * disposed or the chart is. Returns the object, so allocation and registration fit on one line:
   * `const buffer = gpu.register('buffer', gl.createBuffer())`. An object registered after the
   * plugin was disposed is deleted at once.
   *
   * A context loss forgets every registration, since the objects die with the context: register
   * the objects your restore hook creates.
   */
  register<K extends GpuResourceKind>(kind: K, resource: GpuResourceMap[K]): GpuResourceMap[K];
  /**
   * Deletes a GPU object this plugin registered, now, and forgets it. Use it instead of the
   * `gl.delete*` call for registered objects.
   *
   * @returns Whether the object was registered by this plugin since the last context loss.
   */
  release(resource: GpuResourceMap[GpuResourceKind]): boolean;
  /**
   * Adds a hook the chart runs after the browser restores a lost context, before it redraws. In it,
   * recreate and register every GPU object the plugin needs, from the full current contents of its
   * stores and options: pending deltas don't matter, and data changed during the loss is included.
   * Hooks run in the order they were added, plugin by plugin. One that throws is reported through
   * the chart's `error` event, and the others still run. Registered until the plugin is disposed,
   * or until `options.signal` aborts.
   */
  onRestore(hook: () => void, options?: ListenOptions): void;
}

/**
 * A colour lookup texture (LUT) a GPU plugin samples colours from, so that changing colours
 * rebuilds a small texture and never re-uploads data (Architecture §10). From
 * {@link PluginContext.requestPaletteLut} or {@link PluginContext.requestColormapLut}.
 *
 * The texture is {@link ColorLut.size} × 1 texels of `RGBA8`: sRGB colours, alpha not
 * premultiplied, with clamp-to-edge wrapping. It's registered with the plugin's GPU access, so it's
 * deleted when the plugin is disposed, and it's rebuilt after a context restore by a restore hook
 * added when the LUT was requested.
 */
export interface ColorLut {
  /**
   * The texture to bind, or `null` while the context is lost or after {@link ColorLut.release}.
   * Read it each time you bind it, in your `frame` listener: it's a new texture after its colours
   * change and after a context restore.
   */
  readonly texture: WebGLTexture | null;
  /** The texture's width in texels. Its height is 1. */
  readonly size: number;
  /**
   * Deletes the texture now and stops following the theme. Idempotent. Without it, the LUT lives
   * until the plugin is disposed.
   */
  release(): void;
}

/**
 * A palette lookup texture: category index → colour. Texel `i` holds colour `i` of
 * {@link PaletteLut.colors}, read with `NEAREST` filtering. In a shader, wrap the index so colours
 * repeat, passing `size` as a uniform:
 *
 * ```glsl
 * vec4 color = texelFetch(u_palette, ivec2(category % u_paletteSize, 0), 0);
 * ```
 */
export interface PaletteLut extends ColorLut {
  /** The colours the texture holds, in texel order, normalised to `rgb()` or `rgba()`. */
  readonly colors: readonly string[];
  /**
   * Sets the plugin's own colours, such as from a colour-list option, resolved as
   * {@link PluginContext.resolvePalette} resolves them. `undefined` or an empty list follows the
   * theme's palette again. The texture is rebuilt only if the resolved colours differ; call it
   * from `update(options)` when the option changes.
   *
   * @throws ChartGLError `DATA_TOO_LARGE` if the list is longer than the GPU's maximum texture
   *   width. The LUT then keeps its previous colours.
   */
  setColors(colors?: readonly string[]): void;
}

/**
 * A colormap lookup texture: normalised value → colour. It samples the colormap at 256 evenly
 * spaced values from 0 to 1 and is read with `LINEAR` filtering. In a shader, map `t` onto the
 * texel centres:
 *
 * ```glsl
 * vec4 color = texture(u_colormap, vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5));
 * ```
 */
export interface ColormapLut extends ColorLut {
  /** The colormap the texture holds. */
  readonly colormap: ThemeColormap;
  /**
   * Sets the plugin's own colormap, such as from a colormap option, resolved as
   * {@link PluginContext.resolveColormap} resolves it. `undefined` follows the theme's colormap
   * again. The texture is rebuilt only if the colormap differs.
   */
  setColormap(name?: string): void;
}

/**
 * Everything a plugin gets from the chart that installs it: the only route from a plugin to the
 * core (AD-004). It's handed to `install` and stays valid for the plugin's lifetime.
 *
 * Every subscription made through it, and every DOM listener added with its {@link signal}, is
 * released when the plugin is disposed, so a plugin can't leak a listener by forgetting to remove
 * it.
 */
export interface PluginContext {
  /** The plugin's name in this chart. */
  readonly name: string;
  /**
   * Aborts when the plugin is disposed. Pass it to `addEventListener`, to `fetch` or to anything
   * else that takes one, so it's released with the plugin.
   */
  readonly signal: AbortSignal;
  /**
   * The chart's coordinate system, derived from its chart-type plugins (AD-009): polar when every
   * one is polar, Cartesian otherwise. It can change when the plugin array does; a plugin that
   * doesn't support the new system is disposed first.
   */
  readonly coordinateSystem: CoordinateSystem;
  /**
   * The chart's viewport: read the committed domains, modes and constraints and the d3 scales, and
   * send requests to change the view (AD-005). Chart types describe their data through it: extent
   * contributions, scale types, index labels. What this plugin sets is released when it's disposed.
   */
  readonly viewport: PluginViewport;
  /** The chart's current layout: its size, padding, plot area and pixel ratio. */
  readonly layout: ChartLayout;
  /**
   * The chart's resolved theme: colours, palette, colormap and font, from its `--chartgl-*` CSS
   * custom properties (see {@link ChartTheme}). Take every visual default from it; a plugin's own
   * options override it for that plugin only. It's a new object after `refreshTheme()` changes it,
   * announced by the `theme` signal, so read it when you style rather than keeping it.
   *
   * DOM a plugin draws may instead reference the properties directly, as `var(--chartgl-…)` in CSS,
   * to follow CSS changes before `refreshTheme()` is called. Never build `style` strings or HTML
   * from theme values: set them one property at a time through CSSOM or as attributes
   * (Architecture §11).
   */
  readonly theme: ChartTheme;
  /**
   * The plugin's own group in the chart's SVG overlay, which D3 can select. Groups are ordered
   * by plugin position, so a later plugin draws on top. Removed with everything in it when the
   * plugin is disposed.
   */
  readonly svgGroup: SVGGElement;
  /**
   * The plugin's own container in the chart's HTML overlay, covering the whole chart. Containers
   * are ordered by plugin position. Its content ignores pointer events unless it sets
   * `pointer-events: auto`. Removed with everything in it when the plugin is disposed.
   */
  readonly htmlContainer: HTMLDivElement;
  /**
   * The element covering the plot area that receives pointer events, of every pointer type. Add
   * listeners with {@link signal}. To handle drags, claim them with {@link onGesture} instead.
   */
  readonly eventSurface: HTMLElement;

  /**
   * Subscribes to one of the core's signals until the plugin is disposed, or until
   * `options.signal` aborts. A listener that throws has its error reported through the chart's
   * `error` event. A `frame` listener that keeps throwing is reported once, then again only after
   * a frame in which it didn't throw; it keeps being called.
   */
  on<K extends keyof PluginSignalMap>(
    type: K,
    listener: (payload: PluginSignalMap[K]) => void,
    options?: ListenOptions,
  ): void;
  /**
   * Subscribes to one of the chart's public events, such as `hover`, until the plugin is
   * disposed, or until `options.signal` aborts.
   */
  onChartEvent<K extends ChartEventType>(type: K, listener: ChartEventListener<K>, options?: ListenOptions): void;

  /** Every series of the chart, in insertion order. */
  listSeries(): readonly SeriesState[];
  /** The series with this id, or `undefined`. */
  getSeries(id: string): SeriesState | undefined;
  /**
   * The API that changes one series' data or style, as the chart handle's `series(id)` gives it.
   * A legend item's toggle uses it to change visibility.
   *
   * @throws ChartGLError `INVALID_DATA` if no series has this id.
   */
  series(id: string): SeriesApi;
  /**
   * The series this plugin draws, in series order: for a `chart-type` plugin, every series it
   * accepts, restricted to its `series` option when set. Empty for other kinds.
   */
  drawnSeries(): readonly SeriesState[];

  /** Requests a redraw on the next frame. Any number of requests within a frame cost one frame. */
  requestUpdate(): void;
  /**
   * Reports a runtime failure through the chart's `error` event. A `ChartGLError` is reported
   * as it is; anything else is wrapped in one with code `PLUGIN_FAILED` naming this
   * plugin, the original as its `cause`. Never put data values in a message.
   */
  reportError(error: unknown): void;

  /**
   * GPU access for this plugin: the chart's WebGL2 context, resource registration, restore hooks
   * and device limits. See {@link PluginGpu}.
   *
   * The chart creates its GPU canvas and WebGL2 context on the first request any of its plugins
   * makes, and never otherwise, so charts whose plugins draw only SVG or HTML hold no WebGL context
   * (AD-007). Every later request returns the same context; this plugin always gets the same
   * object. Request it in `install`, so a chart without WebGL2 skips the plugin.
   *
   * @throws ChartGLError `WEBGL2_UNAVAILABLE` if the browser or device can't create a WebGL2
   *   context. The chart reports it once through its `error` event, and doesn't try again: every
   *   later request throws the same error. Thrown from `install`, it means this plugin isn't
   *   installed, in every build, while the chart's other plugins work normally.
   */
  requestGpu(): PluginGpu;

  /**
   * Parses a CSS colour the way the theme does: any syntax the browser accepts, converted to sRGB.
   * Use it to turn a series colour or a colour option into shader uniforms. DOM can take the
   * original string as it is. Parsing may make the browser compute styles, so parse when the
   * colour changes, not every frame.
   *
   * @returns Red, green, blue and alpha, each from 0 to 1, not premultiplied, or `undefined` if
   *   `value` isn't a colour.
   */
  parseColor(value: string): Rgba | undefined;
  /**
   * Resolves the plugin's own categorical colours, such as a `colors` option, against the theme's
   * palette: `undefined` or an empty list gives {@link ChartTheme.palette}. Each entry is parsed
   * as the theme's are and normalised; an entry that isn't a colour takes the theme palette's colour
   * at its position, and development builds report it through the chart's `error` event as
   * `INVALID_DATA`, naming this plugin. Resolve when the option changes, not every frame.
   */
  resolvePalette(colors?: readonly string[]): readonly string[];
  /**
   * Resolves the plugin's own colormap, such as a `colormap` option, against the theme's:
   * `undefined` gives {@link ChartTheme.colormap}. Names are d3-scale-chromatic interpolators, as
   * for `--chartgl-colormap`. An unknown name gives the theme's colormap, and development builds
   * report it through the chart's `error` event as `INVALID_DATA`, naming this plugin.
   */
  resolveColormap(name?: string): ThemeColormap;
  /**
   * A palette lookup texture for GPU drawing, holding `colors` resolved by
   * {@link PluginContext.resolvePalette}: the plugin's own colours, or the theme's palette, which
   * the texture then follows through `refreshTheme()`. See {@link PaletteLut}.
   *
   * It needs GPU access, which it requests as {@link PluginContext.requestGpu} does: the texture
   * exists only once a plugin asks for one, and a chart whose plugins never do holds none. Request
   * it in `install`. Each call creates a new texture, owned by this plugin.
   *
   * @throws ChartGLError `WEBGL2_UNAVAILABLE` as {@link PluginContext.requestGpu} does.
   *   `DATA_TOO_LARGE` if the palette is longer than the GPU's maximum texture width.
   */
  requestPaletteLut(colors?: readonly string[]): PaletteLut;
  /**
   * A colormap lookup texture for GPU drawing, holding the colormap `name` resolved by
   * {@link PluginContext.resolveColormap}: the plugin's own colormap, or the theme's, which the
   * texture then follows through `refreshTheme()`. See {@link ColormapLut}. Requested and owned as
   * {@link PluginContext.requestPaletteLut} describes.
   *
   * @throws ChartGLError `WEBGL2_UNAVAILABLE` as {@link PluginContext.requestGpu} does.
   */
  requestColormapLut(name?: string): ColormapLut;

  /**
   * Every chart-type plugin's hits at `pointer`, in plugin order, without those outside the plot
   * area. The `hover` event carries the same aggregate for the pointer's position.
   */
  hitTest(pointer: PlotPoint): readonly Hit[];
  /** Every chart-type plugin's legend items, in plugin order and then item order. */
  legendItems(): readonly ChartLegendItem[];
  /**
   * For chart-type plugins: announces that this plugin's legend items changed. Every plugin
   * subscribed to `legenditems` is notified.
   */
  notifyLegendItemsChanged(): void;

  /**
   * Every chart-type plugin's region query (`hitTestRegion`) for `region`, in data space, merged
   * into one selection in plugin order. When two plugins answer for the same series, the first
   * answer is kept. Plugins that don't implement it are skipped; a failing one is reported through
   * the chart's `error` event and skipped too. An empty map when no plugin answers.
   */
  hitTestRegion(region: SelectionRegion): PointSelection;
  /**
   * Which installed chart-type plugins implement `hitTestRegion`, so a selection plugin can tell
   * the developer when none does.
   */
  regionQuerySupport(): RegionQuerySupport;
  /**
   * Passes a selection highlight to every chart-type plugin that implements `setSelection`, in
   * plugin order. `null` removes it. When the plugin that last passed a selection is removed, the
   * chart passes `null` for it, so its highlight never outlives it. See
   * {@link ChartTypePluginInstance.setSelection}.
   */
  setSelection(selection: PointSelection | null, style: SelectionStyle): void;
  /**
   * Emits the chart's `select` event with `event`, which the host app receives through `onSelect`
   * and `on('select', …)`. For selection plugins: emit it whenever the selection changes, except
   * when the host app set it programmatically.
   */
  emitSelect(event: SelectEvent): void;

  /**
   * Lets the plugin claim pointer gestures on the event surface whose pointer-down matches
   * `condition`. A starting gesture is offered to plugins one at a time, the last plugin in the
   * array first, and the first whose condition matches claims it. Its move, up and cancel events
   * then go to `handlers` only, until the pointer is released or cancelled, or this plugin is
   * disposed. Registered until the plugin is disposed, or until `options.signal` aborts.
   *
   * @throws ChartGLError `INVALID_PLUGIN` if `condition` or `handlers` is malformed.
   */
  onGesture(condition: GestureCondition, handlers: GestureHandlers, options?: ListenOptions): void;
  /** Whether a plugin has claimed the gesture of the pointer with this `PointerEvent.pointerId`. */
  isPointerClaimed(pointerId: number): boolean;
  /**
   * Says which of the browser's own touch gestures this plugin handles itself on the event
   * surface, replacing what it said before; `undefined` handles none. The chart sets the event
   * surface's CSS `touch-action` from every plugin's handling together, so plugins never write
   * that property themselves: a gesture any plugin handles is taken from the browser, and the
   * property is left unset when none is. See {@link TouchHandling}.
   *
   * Browsers read `touch-action` when a touch starts, so set it ahead of the touches it's for,
   * such as when the view changes, not in a `pointerdown` listener. Released when the plugin is
   * disposed.
   *
   * @throws ChartGLError `INVALID_PLUGIN` if `handling` isn't an object of booleans.
   */
  setTouchHandling(handling: TouchHandling | undefined): void;
}
