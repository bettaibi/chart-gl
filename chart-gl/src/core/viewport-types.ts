// The viewport's public types (FEAT-006; Architecture §8, Viewport and Scale; AD-005, AD-006,
// AD-009). plugin-api.ts re-exports all of them. They live apart from viewport.ts so the event map
// and the options can name them without a cycle.
import type { ScaleLinear, ScaleTime } from 'd3-scale';

import type { ListenOptions } from './event-emitter.js';

/** A coordinate system a chart can have (AD-009). */
export type CoordinateSystem = 'cartesian' | 'polar';

/**
 * A visible range on one axis, `[lower, upper]`, in data units: the same units as the series'
 * values. For a `time` axis these are milliseconds since the epoch, the `x` values themselves. A
 * committed domain always has `lower < upper`, both finite.
 */
export type Domain = readonly [number, number];

/** An axis of a Cartesian chart. */
export type CartesianAxis = 'x' | 'y';

/** An axis of a polar chart: the angle around the centre, and the distance from it. */
export type PolarAxis = 'angle' | 'radius';

/** Any viewport axis. A chart has two: `x` and `y` when Cartesian, `angle` and `radius` when polar. */
export type ViewportAxis = CartesianAxis | PolarAxis;

/**
 * How the x axis' domain is decided:
 * - `auto`: fits the data, from the smallest to the largest x, without rounding;
 * - `fixed`: stays where it was last put, until a request moves it;
 * - `follow`: keeps its extent and moves with live data, its upper bound always the largest x
 *   (time-chart's `realTime`).
 */
export type XAxisMode = 'auto' | 'fixed' | 'follow';

/**
 * How the y, angle or radius axis' domain is decided:
 * - `auto`: fits the data. On a `linear` y axis the fitted range is rounded outward to nice
 *   values, as d3's `scale.nice()` does;
 * - `fixed`: stays where it was last put, until a request moves it.
 */
export type AxisMode = 'auto' | 'fixed';

/** A mode of any axis. Only the x axis has `follow`. */
export type ViewportMode = XAxisMode;

/**
 * The kind of scale on the x axis:
 * - `linear`: a d3 `scaleLinear`;
 * - `time`: a d3 `scaleTime`, whose data values are milliseconds since the epoch;
 * - `index`: a d3 `scaleLinear` in integer index space, for categories such as bar categories or
 *   heatmap tokens. Category `i` sits at `i`; its label comes from the chart-type plugin
 *   (AD-006).
 *
 * Log, pow and symlog scales aren't offered (AD-006).
 */
export type XScaleType = 'linear' | 'time' | 'index';

/** The kind of scale on the y, angle or radius axis. See {@link XScaleType}. */
export type AxisScaleType = 'linear' | 'index';

/** Any scale type. `time` applies to the x axis only. */
export type ScaleType = XScaleType;

/** One axis of a {@link ViewportState}. */
export interface AxisState<TMode extends ViewportMode = ViewportMode, TType extends ScaleType = ScaleType> {
  /** The committed domain. */
  readonly domain: Domain;
  /** How the domain is decided. */
  readonly mode: TMode;
  /** The kind of scale the axis has. */
  readonly type: TType;
}

/** The committed state of a Cartesian chart's viewport. */
export interface CartesianViewportState {
  readonly coordinateSystem: 'cartesian';
  /** The horizontal axis. */
  readonly x: AxisState<XAxisMode, XScaleType>;
  /** The vertical axis. */
  readonly y: AxisState<AxisMode, AxisScaleType>;
}

/** The committed state of a polar chart's viewport. Polar charts have no zoom or pan in v1 (AD-009). */
export interface PolarViewportState {
  readonly coordinateSystem: 'polar';
  /** The angle: its domain maps to one full turn. */
  readonly angle: AxisState<AxisMode, AxisScaleType>;
  /** The distance from the plot area's centre. */
  readonly radius: AxisState<AxisMode, AxisScaleType>;
}

/**
 * What the viewport has committed: the coordinate system, and each axis' domain, mode and scale
 * type. A new object, frozen, whenever any of it changes, so it can be compared by reference.
 */
export type ViewportState = CartesianViewportState | PolarViewportState;

/**
 * Payload of the `viewportchange` event and of the plugins' `viewport` signal: the state the
 * viewport committed in that frame. Emitted at most once per frame, and only in frames whose
 * domains, modes, scale types or coordinate system differ from the previous frame's.
 */
export type ViewportChangeEvent = ViewportState;

/**
 * The scale of a Cartesian x axis: a d3 `scaleLinear` for `linear` and `index` axes, a d3
 * `scaleTime` for `time` axes.
 */
export type XScale = ScaleLinear<number, number> | ScaleTime<number, number>;

/** The d3 scales of a Cartesian chart. */
export interface CartesianScales {
  readonly coordinateSystem: 'cartesian';
  /**
   * Maps x data values to horizontal pixels: from the plot area's left edge to its right edge.
   * Pixels are CSS pixels of the chart's SVG overlay, which covers the whole host: subtract
   * `layout.plotArea.left` for plot-area coordinates, as hit tests use.
   */
  readonly x: XScale;
  /**
   * Maps y data values to vertical pixels: from the plot area's bottom edge to its top edge, in
   * CSS pixels of the SVG overlay. Subtract `layout.plotArea.top` for plot-area coordinates.
   */
  readonly y: ScaleLinear<number, number>;
}

/** The d3 scales of a polar chart. */
export interface PolarScales {
  readonly coordinateSystem: 'polar';
  /** Maps angle data values to radians: the domain covers one full turn, `[0, 2π]`. */
  readonly angle: ScaleLinear<number, number>;
  /**
   * Maps radius data values to CSS pixels from the plot area's centre: from 0 to the radius of
   * the largest circle that fits in the plot area.
   */
  readonly radius: ScaleLinear<number, number>;
}

/**
 * The viewport's d3 scales, which every renderer and decoration reads, and which plugins can pass
 * to any D3 module (Architecture §2).
 *
 * **Read them, never change their domain.** Change the view by sending a viewport request (AD-005).
 * Development builds throw a `ChartGLError` with code `SCALE_DOMAIN_MUTATED` when `domain(...)`
 * or `nice()` is called on them. In production the effect is undefined and unsupported. Use
 * `scale.copy()` for a scale you can change.
 *
 * The scales are replaced when an axis' scale type or the coordinate system changes, so read them
 * from the viewport each time rather than keeping them.
 */
export type ViewportScales = CartesianScales | PolarScales;

/**
 * Where an axis' domain may go:
 * - `'data'`: data-tracking bounds, which allow the union of the data's current extent and the
 *   current domain (time-chart's `autoRange`);
 * - `[min, max]`: fixed bounds. Either may be infinite: `[-Infinity, Infinity]` leaves the axis
 *   unbounded, `[0, Infinity]` bounds it below only.
 */
export type DomainBounds = 'data' | Domain;

/**
 * Constraints on one Cartesian axis, as options. Every field is optional; one that's absent keeps
 * its value and one set to `undefined` goes back to its default.
 */
export interface AxisConstraintOptions {
  /**
   * Where the domain may go. See {@link DomainBounds}.
   *
   * @defaultValue `'data'`. *Assumption*, carried over from time-chart's `autoRange: true`
   * (FEAT-006 §20 Q3).
   */
  readonly bounds?: DomainBounds;
  /**
   * The smallest extent (`upper − lower`) the domain may have, in data units. A finite number of 0
   * or more.
   *
   * @defaultValue `0`: no limit.
   */
  readonly minExtent?: number;
  /**
   * The largest extent the domain may have, in data units. A number above 0; `Infinity` for no
   * limit.
   *
   * @defaultValue `Infinity`: no limit.
   */
  readonly maxExtent?: number;
}

/**
 * Constraints on a Cartesian viewport, as options: what `setConstraints` takes. Only fields
 * present change. Polar viewports take no constraints in v1.
 */
export interface ViewportConstraintOptions {
  /** Constraints on the x axis. */
  readonly x?: AxisConstraintOptions;
  /** Constraints on the y axis. */
  readonly y?: AxisConstraintOptions;
  /**
   * Locks the aspect ratio: one data unit on x covers as many pixels as one data unit on y, in
   * every committed state, resizes included. Where the domains asked for don't have that ratio,
   * the axis showing more data units per pixel is kept and the other is widened around its
   * centre, so everything asked for stays visible. The lock takes precedence over bounds and
   * extent limits when they conflict.
   *
   * @defaultValue `false`.
   */
  readonly aspectLock?: boolean;
}

/** The constraints in effect on one Cartesian axis. See {@link AxisConstraintOptions}. */
export interface AxisConstraints {
  readonly bounds: DomainBounds;
  readonly minExtent: number;
  readonly maxExtent: number;
}

/**
 * The constraints in effect: for each one, the host's setting if it made one, otherwise the last
 * setting a plugin made, otherwise the default. See {@link ViewportConstraintOptions}.
 */
export interface ViewportConstraints {
  readonly x: AxisConstraints;
  readonly y: AxisConstraints;
  readonly aspectLock: boolean;
}

/** The initial configuration of the x axis: chart options. */
export interface XAxisOptions extends AxisConstraintOptions {
  /**
   * The kind of scale. It can be changed at any time; the axis' domain carries over.
   *
   * @defaultValue `'linear'`, unless a chart-type plugin sets another type.
   */
  readonly type?: XScaleType;
  /**
   * The mode the axis starts in, and returns to on `reset()`. `'follow'` requires a `domain`,
   * whose extent is kept: development builds throw without one (FEAT-006 §20 Q1), and production
   * builds take the extent of the data when it first arrives.
   *
   * @defaultValue `'fixed'` when a `domain` is given, otherwise `'auto'`.
   */
  readonly mode?: XAxisMode;
  /**
   * The domain the axis starts with, and returns to on `reset()`.
   *
   * @defaultValue `[0, 1]`, which an `auto` axis replaces as soon as there is data.
   */
  readonly domain?: Domain;
}

/** The initial configuration of the y axis: chart options. See {@link XAxisOptions}. */
export interface YAxisOptions extends AxisConstraintOptions {
  /** See {@link XAxisOptions.type}. `time` isn't offered on y. @defaultValue `'linear'`. */
  readonly type?: AxisScaleType;
  /** See {@link XAxisOptions.mode}. @defaultValue `'fixed'` with a `domain`, otherwise `'auto'`. */
  readonly mode?: AxisMode;
  /** See {@link XAxisOptions.domain}. @defaultValue `[0, 1]`. */
  readonly domain?: Domain;
}

/**
 * The initial configuration of a polar axis: chart options. Polar axes take no constraints in
 * v1. See {@link XAxisOptions}.
 */
export interface PolarAxisOptions {
  /** See {@link XAxisOptions.type}. @defaultValue `'linear'`. */
  readonly type?: AxisScaleType;
  /** See {@link XAxisOptions.mode}. @defaultValue `'fixed'` with a `domain`, otherwise `'auto'`. */
  readonly mode?: AxisMode;
  /** See {@link XAxisOptions.domain}. @defaultValue `[0, 1]`. */
  readonly domain?: Domain;
}

/**
 * The initial viewport configuration: the `viewport` chart option. When nothing is given, every
 * axis starts in `auto`, with no extent limit, data-tracking bounds and no aspect lock.
 *
 * Changing it after the chart is created changes the scale types and the constraints at once.
 * The domains and modes it gives are used when the chart is created and on `reset()` only: they
 * never move the current view.
 */
export interface ViewportOptions {
  /** The x axis of a Cartesian chart. */
  readonly x?: XAxisOptions;
  /** The y axis of a Cartesian chart. */
  readonly y?: YAxisOptions;
  /** See {@link ViewportConstraintOptions.aspectLock}. @defaultValue `false`. */
  readonly aspectLock?: boolean;
  /** The angle axis of a polar chart. */
  readonly angle?: PolarAxisOptions;
  /** The radius axis of a polar chart. */
  readonly radius?: PolarAxisOptions;
}

/** Modes to set, per axis. Axes left out keep theirs. */
export interface ViewportModes {
  readonly x?: XAxisMode;
  readonly y?: AxisMode;
  readonly angle?: AxisMode;
  readonly radius?: AxisMode;
}

/**
 * A change to the view, sent to the viewport, which applies it on the next frame. Requests sent
 * within one frame are applied in order, and consumers see only the result.
 *
 * Each domain goes through the constraints before it's committed:
 * 1. a domain that would reverse direction (`lower ≥ upper`) rejects the whole request;
 * 2. an extent outside the allowed range is clamped around the requested domain's centre;
 * 3. the domain is shifted, not resized, inside the bounds;
 * 4. a domain whose bounds all move by no more than a millionth of its extent changes nothing.
 *
 * A domain that changes an axis also changes its mode, unless `modes` sets it:
 * - from user interaction, the axis becomes `fixed`, leaving `auto` and `follow`;
 * - otherwise an `auto` axis becomes `fixed`, a `follow` axis keeps following with the requested
 *   extent, and a `fixed` axis stays `fixed`.
 *
 * Axes the chart doesn't have, and non-finite numbers, reject the whole request. Development builds
 * report that through the `error` event as `INVALID_DATA`.
 */
export interface ViewportRequest {
  /** The x domain to show. Cartesian charts only. */
  readonly x?: Domain;
  /** The y domain to show. Cartesian charts only. */
  readonly y?: Domain;
  /** The angle domain. Polar charts only. */
  readonly angle?: Domain;
  /** The radius domain. Polar charts only. */
  readonly radius?: Domain;
  /** Modes to set explicitly. They're applied whatever the request's domains do. */
  readonly modes?: ViewportModes;
  /**
   * Marks the request as coming from the end user: zoom, pan, select-zoom, or a range plugin
   * acting on the view. Its axes then become `fixed`, unless `modes` says otherwise.
   *
   * @defaultValue `false`.
   */
  readonly userInteraction?: boolean;
}

/**
 * The labels of an `index` axis' categories: an array, where the label of category `i` is at
 * `i`, or a function from a category index to its label. A function returns `undefined` for an
 * index without a label. Labels are rendered as text only (Architecture §11).
 */
export type IndexLabels = readonly string[] | ((index: number) => string | undefined);

/**
 * A plugin's contribution to the data extent that `auto` axes fit, data-tracking bounds allow and
 * `follow` tracks: per axis, the `[min, max]` it draws. A zero-width extent is allowed. Axes left
 * out contribute nothing.
 */
export interface ExtentContribution {
  readonly x?: Domain;
  readonly y?: Domain;
  readonly angle?: Domain;
  readonly radius?: Domain;
}

/**
 * Returns a plugin's current {@link ExtentContribution}, or `undefined` for none. The viewport
 * calls it during each frame's viewport step, before any plugin draws, so it sees the frame's
 * data. Keep it cheap: compute the extent when the data changes, not here.
 */
export type ExtentProvider = () => ExtentContribution | undefined;

/**
 * The viewport as the host application sees it: what `ChartGLHandle.viewport` forwards (FEAT-009).
 * It's the only writer of scale domains (AD-005): every change goes through it, so its constraints
 * apply whoever asks.
 */
export interface ViewportApi {
  /**
   * The committed state: domains, modes and scale types. During a frame it's that frame's state;
   * requests sent since show up only after the next frame commits them.
   */
  readonly state: ViewportState;
  /** The constraints in effect. */
  readonly constraints: ViewportConstraints;
  /** The d3 scales. See {@link ViewportScales}: read them, never change their domain. */
  readonly scales: ViewportScales;
  /**
   * Asks for a change to the view, applied on the next frame, which this schedules. See
   * {@link ViewportRequest}.
   */
  request(request: ViewportRequest): void;
  /** Sets axes' modes on the next frame: a request with `modes` only. */
  setMode(modes: ViewportModes): void;
  /**
   * Changes constraints. Fields present are set, and go back to the default, or to a plugin's
   * setting, when `undefined`; fields absent keep their values. They apply from the next frame,
   * to the current view as well as to later requests. The host's settings take precedence over
   * plugins'.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if a value is invalid. Nothing changes then.
   */
  setConstraints(constraints: ViewportConstraintOptions): void;
  /**
   * Returns every axis to the initial viewport configuration on the next frame: the domains and
   * modes of the `viewport` option, or `auto` on every axis when it gives none. An axis that
   * started in `follow` follows again.
   */
  reset(): void;
  /**
   * The label of category `index` on an `index` axis, as the chart-type plugin supplied it, or
   * `undefined` when the axis isn't an `index` axis, `index` isn't an integer, or it has no label.
   */
  indexLabel(axis: ViewportAxis, index: number): string | undefined;
  /**
   * The title a chart-type plugin supplied for a Cartesian axis through
   * {@link PluginViewport.setAxisTitle}, such as the PCA chart's `"PC1 (42.3%)"`, or `undefined`
   * when none did. `chartLabel` draws it on an axis it has no title of its own for.
   */
  axisTitle(axis: CartesianAxis): string | undefined;
}

/**
 * The viewport as a plugin sees it, through `PluginContext.viewport`: everything the host gets,
 * and what chart types need to describe their data. Settings a plugin makes here apply while it's
 * installed and are released when it's disposed.
 */
export interface PluginViewport extends ViewportApi {
  /**
   * Sets this plugin's constraints, merged into what it set before: the PCA chart locks the
   * aspect ratio this way. The host's settings take precedence; among plugins, the one that set a
   * constraint last wins. See {@link ViewportApi.setConstraints}.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if a value is invalid. Nothing changes then.
   */
  setConstraints(constraints: ViewportConstraintOptions): void;
  /**
   * Contributes to the data extent, for a plugin whose drawn extent differs from its series' raw
   * `x` and `y` columns: stacked totals, binned counts, bar slots in index space, matrix cells,
   * polar records. For a chart-type plugin, the contribution replaces the raw extent of the series
   * it draws; other plugins' contributions are added to the data extent. Registered until the
   * plugin is disposed, or until `options.signal` aborts.
   */
  contributeExtent(provider: ExtentProvider, options?: ListenOptions): void;
  /**
   * Sets the scale type this plugin needs on `axis`, such as `index` for a bar chart's categories,
   * or `undefined` to drop its setting. A type the host sets through the `viewport` option takes
   * precedence; among plugins, the last setting wins.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for an unknown axis or type, or `time` on an axis
   *   other than x.
   */
  setScaleType(axis: 'x', type: XScaleType | undefined): void;
  setScaleType(axis: Exclude<ViewportAxis, 'x'>, type: AxisScaleType | undefined): void;
  /**
   * Supplies the category labels of an `index` axis, which ticks and tooltips read through
   * {@link ViewportApi.indexLabel}, or `undefined` to drop them. Among plugins, the last setting
   * wins.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for an unknown axis, or labels that are neither an
   *   array nor a function.
   */
  setIndexLabels(axis: ViewportAxis, labels: IndexLabels | undefined): void;
  /**
   * Supplies a title for a Cartesian axis, which {@link ViewportApi.axisTitle} returns and
   * `chartLabel` draws when it has no title of its own for that axis, or `undefined` to drop it.
   * Among plugins, the last setting wins. Released when the plugin is disposed.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for an axis other than `x` or `y`, or a title that
   *   isn't a string.
   */
  setAxisTitle(axis: CartesianAxis, title: string | undefined): void;
  /**
   * The data extent as of the last frame, per axis: the extent `auto` axes fit, `follow` tracks
   * and data-tracking bounds (`'data'`) allow, from the series' raw `x` and `y` columns and every
   * plugin's {@link PluginViewport.contributeExtent} contribution. An axis is absent while there is
   * no data on it. Interaction plugins use it to tell whether the view can still move, as `chartPan`
   * does to decide which touch gestures it takes from the browser.
   *
   * Data appended since the last frame shows up after the next one. The extent is computed at most
   * once per frame, so reading it from a `frame` or `viewport` listener is cheap.
   */
  dataExtent(): ExtentContribution;
}
