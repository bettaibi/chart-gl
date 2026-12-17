import { ChartGLError } from '../data/chart-gl-error.js';
import type { FrameContext } from './chart-events.js';
import type { ChartLayout } from './chart-options.js';
import { DataExtentTracker } from './data-extent.js';
import type { ListenOptions } from './event-emitter.js';
import { describePlugin, toPluginError } from './plugin-definition.js';
import type { SeriesState } from './series-registry.js';
import {
  constrainDomain,
  lockAspect,
  movedBeyondThreshold,
  niceDomain,
  reversesDirection,
  sameDomain,
  UNBOUNDED,
  unionDomains,
  widenDegenerate,
  type AxisLimits,
  type PixelSize,
} from './viewport-constraints.js';
import {
  isAxis,
  isExtent,
  isModeFor,
  isScaleTypeFor,
  readConstraintOptions,
  resolveViewportOptions,
  type ConstraintKey,
  type ConstraintValue,
  type ResolvedViewportOptions,
} from './viewport-options.js';
import { axisRange, createScale, createScales, guardScales, SYSTEM_AXES } from './viewport-scales.js';
import type {
  AxisConstraints,
  CartesianAxis,
  CoordinateSystem,
  Domain,
  DomainBounds,
  ExtentContribution,
  ExtentProvider,
  IndexLabels,
  PluginViewport,
  ScaleType,
  ViewportApi,
  ViewportAxis,
  ViewportConstraintOptions,
  ViewportConstraints,
  ViewportMode,
  ViewportModes,
  ViewportRequest,
  ViewportScales,
  ViewportState,
  XScale,
} from './viewport-types.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

function isDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/** What the viewport needs from the chart. `ChartCore` provides it. */
export interface ViewportHost {
  /** The current layout, whose plot area the scales' ranges follow. */
  layout(): ChartLayout;
  /** Schedules a frame, in which the viewport commits. */
  requestFrame(): void;
  /** Announces a committed change: the plugins' `viewport` signal, then the `viewportchange` event. */
  notifyChange(state: ViewportState): void;
  /** Reports a runtime failure through the `error` event. */
  reportError(error: ChartGLError): void;
}

/**
 * A plugin, as the viewport knows it: what its settings and contributions belong to. Settings are
 * released when its `signal` aborts.
 */
export interface ViewportClient {
  /** The plugin's name, for error messages. */
  readonly name: string;
  /** Aborts when the plugin is disposed. */
  readonly signal: AbortSignal;
  /** The series the plugin draws: its extent contributions replace their raw extent. */
  drawnSeries(): readonly SeriesState[];
}

/** One axis of the viewport's working state. */
interface AxisWork {
  domain: Domain;
  mode: ViewportMode;
}

/** A request, validated and copied, waiting for the next frame. */
interface QueuedRequest {
  readonly kind: 'request';
  readonly domains: ReadonlyMap<ViewportAxis, Domain>;
  readonly modes: ReadonlyMap<ViewportAxis, ViewportMode>;
  readonly userInteraction: boolean;
  /** Set on the request a reset amounts to. */
  readonly reset?: boolean;
}

/** A queued operation. Reset is resolved against the initial configuration when it's applied. */
type QueuedOperation = QueuedRequest | { readonly kind: 'reset' };

/** A setting key: a constraint, an axis' scale type, an axis' index labels, or a Cartesian axis' title. */
type SettingKey = ConstraintKey | `type.${ViewportAxis}` | `labels.${ViewportAxis}` | `title.${CartesianAxis}`;

/** A plugin's setting, with when it was made, so the latest setting among plugins wins. */
interface ClientSetting {
  readonly value: unknown;
  readonly sequence: number;
}

/** One registered extent provider. */
interface ExtentRegistration {
  readonly client: ViewportClient;
  readonly provider: ExtentProvider;
  /** Whether its last call failed: a run of failures is reported once. */
  failing: boolean;
}

/** Everything one plugin set, and the providers it registered. */
interface ClientState {
  readonly settings: Map<SettingKey, ClientSetting>;
  readonly providers: Set<ExtentRegistration>;
}

/** The scales of a Cartesian viewport. */
type CartesianScalesRecord = Extract<ViewportScales, { readonly coordinateSystem: 'cartesian' }>;

/** The data extent of a frame, per axis: what `auto` fits, `follow` tracks and `'data'` bounds allow. */
type DataExtent = Partial<Record<ViewportAxis, Domain>>;

const DEFAULT_CONSTRAINTS: Readonly<Record<ConstraintKey, ConstraintValue>> = Object.freeze({
  'x.bounds': 'data',
  'x.minExtent': 0,
  'x.maxExtent': Infinity,
  'y.bounds': 'data',
  'y.minExtent': 0,
  'y.maxExtent': Infinity,
  aspectLock: false,
});

function invalidRequest(source: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${source}: viewport request rejected: ${problem}`);
}

/**
 * Validates a request against the chart's axes and copies it.
 *
 * @returns The queued form, or a description of the problem.
 */
function readRequest(request: ViewportRequest, axes: readonly ViewportAxis[]): QueuedRequest | string {
  if (typeof request !== 'object' || request === null) return 'a request must be an object.';
  const domains = new Map<ViewportAxis, Domain>();
  for (const axis of ['x', 'y', 'angle', 'radius'] as const) {
    const domain: unknown = request[axis];
    if (domain === undefined) continue;
    if (!axes.includes(axis)) return `the chart has no ${axis} axis.`;
    if (
      !Array.isArray(domain) ||
      domain.length !== 2 ||
      typeof domain[0] !== 'number' ||
      typeof domain[1] !== 'number' ||
      !Number.isFinite(domain[0]) ||
      !Number.isFinite(domain[1])
    ) {
      return `the ${axis} domain must be two finite numbers.`;
    }
    domains.set(axis, [domain[0], domain[1]]);
  }
  const modes = new Map<ViewportAxis, ViewportMode>();
  const requestedModes: unknown = request.modes;
  if (requestedModes !== undefined) {
    if (typeof requestedModes !== 'object' || requestedModes === null) return '"modes" must be an object.';
    for (const [axis, mode] of Object.entries(requestedModes)) {
      if (mode === undefined) continue;
      if (!isAxis(axis) || !axes.includes(axis)) return `the chart has no ${axis} axis.`;
      if (!isModeFor(axis, mode)) return `"${String(mode)}" is not a mode of the ${axis} axis.`;
      modes.set(axis, mode);
    }
  }
  const { userInteraction } = request;
  if (userInteraction !== undefined && typeof userInteraction !== 'boolean') return '"userInteraction" must be a boolean.';
  return { kind: 'request', domains, modes, userInteraction: userInteraction === true };
}

/** The mode a domain change leaves an axis in when the request sets none (FEAT-006 FR 12). */
function implicitMode(current: ViewportMode, userInteraction: boolean): ViewportMode {
  if (userInteraction || current === 'auto') return 'fixed';
  return current;
}

function freezeDomain(domain: Domain): Domain {
  return Object.isFrozen(domain) ? domain : (Object.freeze([domain[0], domain[1]]) as Domain);
}

/**
 * The viewport of one chart: the only writer of scale domains (AD-005; FEAT-006). It owns the
 * domains, the per-axis modes, the constraints and the d3 scales, and works out what is visible:
 * - zoom, pan, select-zoom, range plugins and the handle change the view by sending requests,
 *   which wait in a queue;
 * - once per frame, in the frame's viewport step, it applies the queued requests in order, then
 *   the modes (`auto` fits the data, `follow` tracks it), then the constraints and the aspect lock,
 *   and commits the result;
 * - when the committed state differs from the previous frame's, it updates the scales and
 *   announces the change once, so every consumer sees one consistent state per frame.
 *
 * Auto-range is incremental, from the stores' head and tail deltas (see {@link DataExtentTracker}).
 * Plugins describe what they draw through per-plugin facades ({@link Viewport.forPlugin}), and the
 * host through {@link Viewport.forHost}.
 *
 * It refactors time-chart's `RenderModel` auto-range, fixed range and real-time follow, and
 * chartZoom's `applyNewDomain()` and `applyAutoRange()` (Architecture §7).
 */
export class Viewport {
  readonly #host: ViewportHost;
  readonly #tracker = new DataExtentTracker();
  #options: ResolvedViewportOptions;
  #system: CoordinateSystem = 'cartesian';
  /** The committed state, which every read returns. */
  #state: ViewportState;
  /** The scales, as the viewport holds them. Replaced when any scale is recreated. */
  #scales: ViewportScales;
  /** The pixel range and plot-area size the scales were last given. */
  #appliedSize: PixelSize | undefined;
  readonly #appliedRanges = new Map<ViewportAxis, Domain>();
  #queue: QueuedOperation[] = [];
  /** Whether a `follow` x axis still needs its extent: taken from the data when it arrives. */
  #followNeedsExtent = false;
  /** The data extent as of the last commit, once something has asked for it. */
  #frameExtent: DataExtent | undefined;
  /** Set when the next commit must announce its state even if nothing else changed. */
  #announce = false;
  /** Whether a frame has committed: a state nobody has seen needs no announcement. */
  #committedOnce = false;
  readonly #hostSettings = new Map<SettingKey, unknown>();
  readonly #clients = new Map<ViewportClient, ClientState>();
  #sequence = 0;
  #constraints: ViewportConstraints | undefined;
  #disposed = false;

  /**
   * @param options - The `viewport` chart option, resolved.
   */
  constructor(host: ViewportHost, options: ResolvedViewportOptions = resolveViewportOptions(undefined)) {
    this.#host = host;
    this.#options = options;
    this.#applyHostOptions(options);
    const work = this.#initialWork('cartesian');
    this.#followNeedsExtent = options.axes.x.mode === 'follow' && !options.axes.x.domainGiven;
    this.#state = this.#buildState('cartesian', work);
    this.#scales = createScales('cartesian', this.#scaleType('x'));
    this.#syncScales();
  }

  /** The chart's coordinate system. */
  get coordinateSystem(): CoordinateSystem {
    return this.#system;
  }

  /** The committed state. See {@link ViewportApi.state}. */
  get state(): ViewportState {
    return this.#state;
  }

  /** The scales, unguarded. Hand them out through {@link Viewport.forHost} or {@link Viewport.forPlugin}. */
  get scales(): ViewportScales {
    return this.#scales;
  }

  /** The constraints in effect. See {@link ViewportApi.constraints}. */
  get constraints(): ViewportConstraints {
    this.#constraints ??= this.#resolveConstraints();
    return this.#constraints;
  }

  /**
   * The viewport API for the host application, which `ChartGLHandle.viewport` forwards
   * (FEAT-009).
   *
   * @param guard - Asks whether the chart can take a call: a disposed chart throws in development
   *   and ignores it in production.
   */
  forHost(guard: (method: string) => boolean): ViewportApi {
    return new HostViewport(this, guard);
  }

  /** The viewport API for one plugin: `PluginContext.viewport`. Its settings are released with it. */
  forPlugin(client: ViewportClient): PluginViewport {
    return new PluginViewportImpl(this, client);
  }

  /**
   * Queues a request for the next frame and schedules it. An invalid request is rejected; in
   * development builds it's reported as `INVALID_DATA` through the `error` event.
   *
   * @param source - Names the sender in error messages.
   */
  request(request: ViewportRequest, source: string): void {
    if (this.#disposed) return;
    const read = readRequest(request, SYSTEM_AXES[this.#system]);
    if (typeof read === 'string') {
      if (isDevelopment()) this.#host.reportError(invalidRequest(source, read));
      return;
    }
    if (read.domains.size === 0 && read.modes.size === 0) return;
    this.#queue.push(read);
    this.#host.requestFrame();
  }

  /** Queues a return to the initial configuration for the next frame. See {@link ViewportApi.reset}. */
  reset(): void {
    if (this.#disposed) return;
    this.#queue.push({ kind: 'reset' });
    this.#host.requestFrame();
  }

  /**
   * Applies a new `viewport` option (FEAT-009 §20 Q2): the scale types and constraints it sets
   * replace the host's, and its domains and modes become what `reset()` returns to. The current
   * view isn't moved.
   */
  setOptions(options: ResolvedViewportOptions): void {
    if (this.#disposed) return;
    this.#options = options;
    this.#hostSettings.clear();
    this.#applyHostOptions(options);
    this.#settingsChanged();
  }

  /**
   * Changes the host's constraints. See {@link ViewportApi.setConstraints}.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for an invalid value. Nothing changes then.
   */
  setHostConstraints(constraints: ViewportConstraintOptions): void {
    const settings = readConstraintOptions(constraints, 'viewport.setConstraints()');
    if (this.#disposed) return;
    for (const [key, value] of settings) {
      if (value === undefined) this.#hostSettings.delete(key);
      else this.#hostSettings.set(key, value);
    }
    this.#settingsChanged();
  }

  /**
   * Switches the coordinate system, which the plugin host derives from the chart-type plugins
   * (AD-009). The scales are recreated for the new system at once, so plugins installed next read
   * them, and the state returns to the initial configuration of the new system's axes. Queued
   * requests are dropped. The next frame announces the new state, unless no frame has run yet.
   */
  setCoordinateSystem(system: CoordinateSystem): void {
    if (this.#disposed || system === this.#system) return;
    this.#system = system;
    this.#queue = [];
    this.#followNeedsExtent = system === 'cartesian' && this.#options.axes.x.mode === 'follow' && !this.#options.axes.x.domainGiven;
    this.#state = this.#buildState(system, this.#initialWork(system));
    this.#frameExtent = undefined;
    this.#scales = createScales(system, this.#scaleType('x'));
    this.#appliedRanges.clear();
    this.#syncScales();
    this.#announce = this.#committedOnce;
    this.#host.requestFrame();
  }

  /**
   * The data extent as of the last frame: per axis, what `auto` fits, `follow` tracks and
   * data-tracking bounds allow. Computed at most once per frame, whoever asks first.
   */
  dataExtent(): ExtentContribution {
    this.#frameExtent ??= this.#computeExtent(this.#system);
    return this.#frameExtent;
  }

  /** The frame's data extent, frozen with copies of its domains, since plugins read it. */
  #computeExtent(system: CoordinateSystem): DataExtent {
    const extent: DataExtent = {};
    for (const [axis, domain] of Object.entries(this.#dataExtent(system)) as [ViewportAxis, Domain | undefined][]) {
      if (domain !== undefined) extent[axis] = Object.freeze([domain[0], domain[1]]) as Domain;
    }
    return Object.freeze(extent);
  }

  /** Forgets a removed series' raw extent. */
  removeSeries(seriesId: string): void {
    this.#tracker.remove(seriesId);
  }

  /** See {@link ViewportApi.indexLabel}. */
  indexLabel(axis: ViewportAxis, index: number): string | undefined {
    const state = this.#axisState(axis);
    if (state?.type !== 'index' || !Number.isInteger(index)) return undefined;
    const setting = this.#resolve(`labels.${axis}`);
    if (setting === undefined) return undefined;
    const labels = setting.value as IndexLabels;
    let label: unknown;
    if (typeof labels === 'function') {
      try {
        label = labels(index);
      } catch (error) {
        if (setting.client !== undefined) this.#host.reportError(toPluginError(setting.client.name, 'index labels', error));
        return undefined;
      }
    } else {
      label = labels[index];
    }
    return typeof label === 'string' ? label : undefined;
  }

  /** See {@link ViewportApi.axisTitle}. */
  axisTitle(axis: CartesianAxis): string | undefined {
    if (axis !== 'x' && axis !== 'y') return undefined;
    return this.#resolve(`title.${axis}`)?.value as string | undefined;
  }

  // --- Plugin settings: what PluginViewportImpl forwards ------------------------------------------

  /** Merges a plugin's constraints. @throws {@link ChartGLError} `INVALID_DATA` for an invalid value. */
  setClientConstraints(client: ViewportClient, constraints: ViewportConstraintOptions): void {
    const settings = readConstraintOptions(constraints, `${describePlugin(client.name)}: viewport.setConstraints()`);
    for (const [key, value] of settings) this.#setClient(client, key, value);
    this.#settingsChanged();
  }

  /** Sets a plugin's scale type for an axis. @throws {@link ChartGLError} `INVALID_DATA` for an invalid one. */
  setClientScaleType(client: ViewportClient, axis: ViewportAxis, type: ScaleType | undefined): void {
    const subject = `${describePlugin(client.name)}: viewport.setScaleType()`;
    if (!isAxis(axis)) throw new ChartGLError('INVALID_DATA', `${subject}: "${String(axis)}" is not an axis.`);
    if (type !== undefined && !isScaleTypeFor(axis, type)) {
      throw new ChartGLError('INVALID_DATA', `${subject}: "${String(type)}" is not a scale type of the ${axis} axis.`);
    }
    this.#setClient(client, `type.${axis}`, type);
    this.#settingsChanged();
  }

  /** Sets a plugin's index labels for an axis. @throws {@link ChartGLError} `INVALID_DATA` for invalid ones. */
  setClientIndexLabels(client: ViewportClient, axis: ViewportAxis, labels: IndexLabels | undefined): void {
    const subject = `${describePlugin(client.name)}: viewport.setIndexLabels()`;
    if (!isAxis(axis)) throw new ChartGLError('INVALID_DATA', `${subject}: "${String(axis)}" is not an axis.`);
    if (labels !== undefined && typeof labels !== 'function' && !Array.isArray(labels)) {
      throw new ChartGLError('INVALID_DATA', `${subject}: labels must be an array of strings or a function.`);
    }
    this.#setClient(client, `labels.${axis}`, labels);
    // Labels aren't part of the state, but whoever draws them redraws on the next frame.
    this.#host.requestFrame();
  }

  /** Sets a plugin's title for a Cartesian axis. @throws {@link ChartGLError} `INVALID_DATA` for an invalid one. */
  setClientAxisTitle(client: ViewportClient, axis: CartesianAxis, title: string | undefined): void {
    const subject = `${describePlugin(client.name)}: viewport.setAxisTitle()`;
    if (axis !== 'x' && axis !== 'y') {
      throw new ChartGLError('INVALID_DATA', `${subject}: "${String(axis)}" is not a Cartesian axis.`);
    }
    if (title !== undefined && typeof title !== 'string') {
      throw new ChartGLError('INVALID_DATA', `${subject}: the title must be a string.`);
    }
    this.#setClient(client, `title.${axis}`, title);
    // Titles aren't part of the state either: whoever draws them redraws on the next frame.
    this.#host.requestFrame();
  }

  /** Registers a plugin's extent provider until it's disposed or `options.signal` aborts. */
  addExtentProvider(client: ViewportClient, provider: ExtentProvider, options?: ListenOptions): void {
    if (typeof provider !== 'function') {
      throw new ChartGLError('INVALID_DATA', `${describePlugin(client.name)}: viewport.contributeExtent() needs a function.`);
    }
    if (this.#disposed || client.signal.aborted || options?.signal?.aborted) return;
    const registration: ExtentRegistration = { client, provider, failing: false };
    const state = this.#client(client);
    state.providers.add(registration);
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (state.providers.delete(registration)) this.#host.requestFrame();
      },
      { once: true },
    );
    this.#host.requestFrame();
  }

  /** Drops everything a plugin set and registered. Called when its signal aborts. */
  releaseClient(client: ViewportClient): void {
    if (!this.#clients.delete(client) || this.#disposed) return;
    this.#settingsChanged();
  }

  // --- The frame ----------------------------------------------------------------------------------

  /**
   * The frame's viewport step (FEAT-004 frame pipeline): updates the raw data extent from the
   * frame's store deltas, applies the queued requests in order, then the modes, the constraints and
   * the aspect lock, and commits. Announces the result once if it differs from the previous frame.
   */
  commit(frame: FrameContext): void {
    if (this.#disposed) return;
    this.#tracker.applySyncs(frame.syncs);

    const system = this.#system;
    const [first, second] = SYSTEM_AXES[system];
    const committed = this.#state;
    const work: Record<string, AxisWork> = {};
    for (const axis of [first, second]) {
      const { domain, mode } = this.#axisState(axis)!;
      work[axis] = { domain, mode };
    }
    this.#frameExtent = undefined;
    const dataExtent = (): DataExtent => (this.#frameExtent ??= this.#computeExtent(system));

    const queue = this.#queue;
    this.#queue = [];
    for (const operation of queue) {
      const request = operation.kind === 'reset' ? this.#resetRequest(system) : operation;
      this.#applyRequest(work, request, dataExtent);
    }
    this.#applyModes(work, system, dataExtent);
    if (system === 'cartesian') this.#applyConstraints(work as Record<CartesianAxis, AxisWork>, dataExtent, committed);

    const next = this.#buildState(system, work);
    const changed = this.#announce || !sameState(next, committed);
    this.#announce = false;
    if (changed) {
      this.#state = next;
      if (next.coordinateSystem === 'cartesian' && committed.coordinateSystem === 'cartesian' && next.x.type !== committed.x.type) {
        // A time scale and a linear one are different d3 scales.
        this.#scales = Object.freeze({ ...(this.#scales as CartesianScalesRecord), x: createScale(next.x.type) });
        this.#appliedRanges.delete('x');
      }
    }
    this.#syncScales();
    this.#committedOnce = true;
    if (changed) this.#host.notifyChange(next);
  }

  /** Releases the queue, the plugins' settings and providers, and the tracked extents. Idempotent. */
  dispose(): void {
    this.#disposed = true;
    this.#queue = [];
    this.#clients.clear();
    this.#hostSettings.clear();
    this.#tracker.clear();
  }

  // --- Internals ----------------------------------------------------------------------------------

  #axisState(axis: ViewportAxis): { domain: Domain; mode: ViewportMode; type: ScaleType } | undefined {
    const state = this.#state as unknown as Partial<Record<ViewportAxis, { domain: Domain; mode: ViewportMode; type: ScaleType }>>;
    return state[axis];
  }

  /** Records the host settings the `viewport` option makes: constraints and scale types. */
  #applyHostOptions(options: ResolvedViewportOptions): void {
    for (const [key, value] of options.constraints) this.#hostSettings.set(key, value);
    for (const axis of SYSTEM_AXES.cartesian.concat(SYSTEM_AXES.polar)) {
      const type = options.axes[axis].type;
      if (type !== undefined) this.#hostSettings.set(`type.${axis}`, type);
    }
  }

  #initialWork(system: CoordinateSystem): Record<string, AxisWork> {
    const work: Record<string, AxisWork> = {};
    for (const axis of SYSTEM_AXES[system]) {
      const initial = this.#options.axes[axis];
      work[axis] = { domain: initial.domain, mode: initial.mode };
    }
    return work;
  }

  #client(client: ViewportClient): ClientState {
    let state = this.#clients.get(client);
    if (state === undefined) {
      state = { settings: new Map(), providers: new Set() };
      this.#clients.set(client, state);
      client.signal.addEventListener('abort', () => this.releaseClient(client), { once: true });
    }
    return state;
  }

  #setClient(client: ViewportClient, key: SettingKey, value: unknown): void {
    if (this.#disposed || client.signal.aborted) return;
    const { settings } = this.#client(client);
    if (value === undefined) settings.delete(key);
    else settings.set(key, { value, sequence: ++this.#sequence });
  }

  /** The setting in effect for `key`: the host's, else the latest plugin's, else `undefined`. */
  #resolve(key: SettingKey): { readonly value: unknown; readonly client?: ViewportClient } | undefined {
    if (this.#hostSettings.has(key)) return { value: this.#hostSettings.get(key) };
    let latest: { value: unknown; client: ViewportClient; sequence: number } | undefined;
    for (const [client, state] of this.#clients) {
      const setting = state.settings.get(key);
      if (setting !== undefined && (latest === undefined || setting.sequence > latest.sequence)) {
        latest = { value: setting.value, client, sequence: setting.sequence };
      }
    }
    return latest;
  }

  #settingsChanged(): void {
    this.#constraints = undefined;
    if (!this.#disposed) this.#host.requestFrame();
  }

  #resolveConstraints(): ViewportConstraints {
    const value = <T extends ConstraintValue>(key: ConstraintKey): T =>
      (this.#resolve(key)?.value ?? DEFAULT_CONSTRAINTS[key]) as T;
    const axis = (name: CartesianAxis): AxisConstraints =>
      Object.freeze({
        bounds: value<DomainBounds>(`${name}.bounds`),
        minExtent: value<number>(`${name}.minExtent`),
        maxExtent: value<number>(`${name}.maxExtent`),
      });
    return Object.freeze({ x: axis('x'), y: axis('y'), aspectLock: value<boolean>('aspectLock') });
  }

  /** The scale type in effect on `axis`: the host's, else the latest plugin's, else `linear`. */
  #scaleType(axis: ViewportAxis): ScaleType {
    return (this.#resolve(`type.${axis}`)?.value as ScaleType | undefined) ?? 'linear';
  }

  /**
   * The limits a request's domain on a Cartesian axis is held to. Data-tracking bounds allow the
   * union of the frame's data extent and `current`, the axis' domain before the request.
   */
  #limits(axis: CartesianAxis, current: Domain, dataExtent: () => DataExtent): AxisLimits {
    const { bounds, minExtent, maxExtent } = this.constraints[axis];
    return {
      bounds: bounds === 'data' ? unionDomains(dataExtent()[axis], current)! : bounds,
      minExtent,
      maxExtent,
    };
  }

  /** A reset, as the request it amounts to with the current initial configuration. */
  #resetRequest(system: CoordinateSystem): QueuedRequest {
    const domains = new Map<ViewportAxis, Domain>();
    const modes = new Map<ViewportAxis, ViewportMode>();
    for (const axis of SYSTEM_AXES[system]) {
      const initial = this.#options.axes[axis];
      modes.set(axis, initial.mode);
      // An auto axis fits the data whatever its domain; a follow axis without a domain takes its
      // extent from the data (production builds only: development builds require the domain).
      if (initial.mode === 'auto' || (initial.mode === 'follow' && !initial.domainGiven)) continue;
      domains.set(axis, initial.domain);
    }
    return { kind: 'request', domains, modes, userInteraction: false, reset: true };
  }

  /** Applies one request to the working state (FEAT-006 FR 12, 16). */
  #applyRequest(work: Record<string, AxisWork>, request: QueuedRequest, dataExtent: () => DataExtent): void {
    for (const [axis, domain] of request.domains) {
      // A reversed or zero-width domain rejects the whole request: nothing changes.
      if (reversesDirection(work[axis].domain, domain)) return;
    }
    for (const [axis, requested] of request.domains) {
      const axisWork = work[axis];
      // A reset restores the configured domain: only fixed bounds and extent limits, applied to
      // every frame's result, hold it. Requests also meet data-tracking bounds (FEAT-006 FR 15).
      const next =
        (axis === 'x' || axis === 'y') && request.reset !== true
          ? constrainDomain(requested, this.#limits(axis, axisWork.domain, dataExtent))
          : requested;
      const changed = movedBeyondThreshold(axisWork.domain, next);
      if (changed) {
        axisWork.domain = next;
        if (axis === 'x') this.#followNeedsExtent = false;
      }
      axisWork.mode = request.modes.get(axis) ?? (changed ? implicitMode(axisWork.mode, request.userInteraction) : axisWork.mode);
    }
    for (const [axis, mode] of request.modes) {
      if (request.domains.has(axis)) continue;
      work[axis].mode = mode;
    }
    if (request.modes.get('x') === 'follow' && !request.domains.has('x')) {
      // Following from the current domain keeps its extent. A reset to a follow axis configured
      // without a domain takes the extent from the data instead.
      this.#followNeedsExtent = request.reset === true && !this.#options.axes.x.domainGiven;
    }
  }

  /** Applies the modes: `auto` axes fit the data, a `follow` axis tracks its largest x. */
  #applyModes(work: Record<string, AxisWork>, system: CoordinateSystem, dataExtent: () => DataExtent): void {
    for (const axis of SYSTEM_AXES[system]) {
      const axisWork = work[axis];
      if (axisWork.mode === 'fixed') continue;
      const extent = dataExtent()[axis];
      if (extent === undefined) continue;
      const type = this.#scaleType(axis);
      if (axisWork.mode === 'follow') {
        const from = this.#followNeedsExtent ? widenDegenerate(extent, type) : axisWork.domain;
        const width = from[1] - from[0];
        this.#followNeedsExtent = false;
        axisWork.domain = [extent[1] - width, extent[1]];
        continue;
      }
      let fitted = widenDegenerate(extent, type);
      if (axis === 'y' && type === 'linear') fitted = niceDomain(fitted);
      axisWork.domain = fitted;
    }
  }

  /**
   * Holds every Cartesian axis to its extent limits and fixed bounds, then applies the aspect lock
   * (FEAT-006 FR 14, 17), so constraints apply to the view whatever produced it. Data-tracking
   * bounds allow the union of the data and the domain they're checked against, which here is the
   * domain itself: they hold nothing here, and constrain requests only.
   */
  #applyConstraints(work: Record<CartesianAxis, AxisWork>, dataExtent: () => DataExtent, committed: ViewportState): void {
    for (const axis of ['x', 'y'] as const) {
      const axisWork = work[axis];
      const { bounds, minExtent, maxExtent } = this.constraints[axis];
      const limits: AxisLimits = { bounds: bounds === 'data' ? UNBOUNDED : bounds, minExtent, maxExtent };
      let domain = constrainDomain(axisWork.domain, limits);
      const extent = axisWork.mode === 'follow' ? dataExtent().x : undefined;
      if (extent !== undefined) {
        // Keep following: the upper bound stays on the largest x unless the bounds forbid it.
        domain = constrainDomain([extent[1] - (domain[1] - domain[0]), extent[1]], limits);
      }
      axisWork.domain = domain;
    }
    if (!this.constraints.aspectLock) return;

    const { width, height } = this.#host.layout().plotArea;
    const size = { width, height };
    const previous = committed.coordinateSystem === 'cartesian' ? committed : undefined;
    const sizeChanged =
      this.#appliedSize !== undefined && (this.#appliedSize.width !== width || this.#appliedSize.height !== height);
    // Only the size changed: keep the zoom level rather than refit (FEAT-006 FR 17, resize).
    const keepScale =
      previous !== undefined &&
      sizeChanged &&
      sameDomain(work.x.domain, previous.x.domain) &&
      sameDomain(work.y.domain, previous.y.domain);
    const locked = lockAspect(work.x.domain, work.y.domain, size, keepScale ? this.#appliedSize : undefined);
    work.x.domain = locked.x;
    work.y.domain = locked.y;
  }

  /**
   * The frame's data extent (FEAT-006 FR 7, 9): per axis, the plugins' contributions, plus the raw
   * extent of every columns series not drawn by a chart-type plugin that contributed on that axis.
   * Polar axes have contributions only.
   */
  #dataExtent(system: CoordinateSystem): DataExtent {
    const contributed: DataExtent = {};
    const covered: Partial<Record<CartesianAxis, Set<SeriesState>>> = {};
    for (const state of this.#clients.values()) {
      for (const registration of state.providers) {
        const contribution = this.#callProvider(registration);
        if (contribution === undefined) continue;
        let drawn: readonly SeriesState[] | undefined;
        for (const axis of SYSTEM_AXES[system]) {
          const extent = contribution[axis];
          if (extent === undefined) continue;
          if (!isExtent(extent)) {
            if (isDevelopment()) {
              this.#host.reportError(
                new ChartGLError(
                  'INVALID_DATA',
                  `${describePlugin(registration.client.name)}: its ${axis} extent contribution must be [min, max], two finite numbers with min ≤ max. It was ignored.`,
                ),
              );
            }
            continue;
          }
          contributed[axis] = unionDomains(contributed[axis], extent);
          if (axis === 'x' || axis === 'y') {
            drawn ??= this.#drawnSeries(registration.client);
            const set = (covered[axis] ??= new Set());
            for (const series of drawn) set.add(series);
          }
        }
      }
    }
    if (system === 'polar') return contributed;
    return {
      x: unionDomains(contributed.x, this.#tracker.extent('x', covered.x)),
      y: unionDomains(contributed.y, this.#tracker.extent('y', covered.y)),
    };
  }

  #callProvider(registration: ExtentRegistration): ExtentContribution | undefined {
    try {
      const contribution = registration.provider();
      registration.failing = false;
      return typeof contribution === 'object' && contribution !== null ? contribution : undefined;
    } catch (error) {
      if (!registration.failing) {
        registration.failing = true;
        this.#host.reportError(toPluginError(registration.client.name, 'an extent provider', error));
      }
      return undefined;
    }
  }

  #drawnSeries(client: ViewportClient): readonly SeriesState[] {
    try {
      return client.drawnSeries();
    } catch {
      // The plugin host already reports a failing `accepts`.
      return [];
    }
  }

  #buildState(system: CoordinateSystem, work: Record<string, AxisWork>): ViewportState {
    const axis = (name: ViewportAxis) =>
      Object.freeze({ domain: freezeDomain(work[name].domain), mode: work[name].mode, type: this.#scaleType(name) });
    if (system === 'cartesian') {
      return Object.freeze({ coordinateSystem: 'cartesian', x: axis('x'), y: axis('y') }) as ViewportState;
    }
    return Object.freeze({ coordinateSystem: 'polar', angle: axis('angle'), radius: axis('radius') }) as ViewportState;
  }

  /** Gives every scale its committed domain and its range over the current plot area. */
  #syncScales(): void {
    const { plotArea } = this.#host.layout();
    const state = this.#state;
    for (const axis of SYSTEM_AXES[state.coordinateSystem]) {
      const scale = (this.#scales as unknown as Record<ViewportAxis, XScale>)[axis];
      const domain = this.#axisState(axis)!.domain;
      const current = scale.domain();
      if (Number(current[0]) !== domain[0] || Number(current[1]) !== domain[1]) scale.domain(domain);
      const range = axisRange(axis, plotArea);
      const applied = this.#appliedRanges.get(axis);
      if (applied === undefined || !sameDomain(applied, range)) {
        scale.range(range);
        this.#appliedRanges.set(axis, range);
      }
    }
    this.#appliedSize = { width: plotArea.width, height: plotArea.height };
  }
}

/** Whether two states have the same system and, per axis, the same domain, mode and type. */
function sameState(a: ViewportState, b: ViewportState): boolean {
  if (a.coordinateSystem !== b.coordinateSystem) return false;
  const axes = SYSTEM_AXES[a.coordinateSystem];
  const left = a as unknown as Record<ViewportAxis, { domain: Domain; mode: ViewportMode; type: ScaleType }>;
  const right = b as unknown as Record<ViewportAxis, { domain: Domain; mode: ViewportMode; type: ScaleType }>;
  return axes.every(
    (axis) =>
      left[axis].mode === right[axis].mode &&
      left[axis].type === right[axis].type &&
      sameDomain(left[axis].domain, right[axis].domain),
  );
}

/**
 * The scales handed out, guarded in development builds so that changing a domain throws
 * (FEAT-006 FR 4). Production builds hand out the scales themselves.
 */
class GuardedScales {
  readonly #source: string | undefined;
  #raw: ViewportScales | undefined;
  #guarded: ViewportScales | undefined;

  constructor(source: string | undefined) {
    this.#source = source;
  }

  get(raw: ViewportScales): ViewportScales {
    if (!isDevelopment()) return raw;
    if (raw !== this.#raw) {
      this.#raw = raw;
      this.#guarded = guardScales(raw, this.#source);
    }
    return this.#guarded!;
  }
}

/** {@link ViewportApi} for the host application. Its scales say the source is unknown if changed. */
class HostViewport implements ViewportApi {
  readonly #viewport: Viewport;
  readonly #guard: (method: string) => boolean;
  readonly #scales = new GuardedScales(undefined);

  constructor(viewport: Viewport, guard: (method: string) => boolean) {
    this.#viewport = viewport;
    this.#guard = guard;
  }

  get state(): ViewportState {
    return this.#viewport.state;
  }

  get constraints(): ViewportConstraints {
    return this.#viewport.constraints;
  }

  get scales(): ViewportScales {
    return this.#scales.get(this.#viewport.scales);
  }

  request(request: ViewportRequest): void {
    if (this.#guard('viewport.request')) this.#viewport.request(request, 'viewport.request()');
  }

  setMode(modes: ViewportModes): void {
    if (this.#guard('viewport.setMode')) this.#viewport.request({ modes }, 'viewport.setMode()');
  }

  setConstraints(constraints: ViewportConstraintOptions): void {
    if (this.#guard('viewport.setConstraints')) this.#viewport.setHostConstraints(constraints);
  }

  reset(): void {
    if (this.#guard('viewport.reset')) this.#viewport.reset();
  }

  indexLabel(axis: ViewportAxis, index: number): string | undefined {
    return this.#viewport.indexLabel(axis, index);
  }

  axisTitle(axis: CartesianAxis): string | undefined {
    return this.#viewport.axisTitle(axis);
  }
}

/**
 * {@link PluginViewport} for one plugin. Its settings are the plugin's own, released when it's
 * disposed; after that, changes are ignored and reads still work.
 */
class PluginViewportImpl implements PluginViewport {
  readonly #viewport: Viewport;
  readonly #client: ViewportClient;
  readonly #scales: GuardedScales;

  constructor(viewport: Viewport, client: ViewportClient) {
    this.#viewport = viewport;
    this.#client = client;
    this.#scales = new GuardedScales(describePlugin(client.name));
  }

  get state(): ViewportState {
    return this.#viewport.state;
  }

  get constraints(): ViewportConstraints {
    return this.#viewport.constraints;
  }

  get scales(): ViewportScales {
    return this.#scales.get(this.#viewport.scales);
  }

  request(request: ViewportRequest): void {
    if (!this.#client.signal.aborted) this.#viewport.request(request, describePlugin(this.#client.name));
  }

  setMode(modes: ViewportModes): void {
    if (!this.#client.signal.aborted) this.#viewport.request({ modes }, describePlugin(this.#client.name));
  }

  reset(): void {
    if (!this.#client.signal.aborted) this.#viewport.reset();
  }

  indexLabel(axis: ViewportAxis, index: number): string | undefined {
    return this.#viewport.indexLabel(axis, index);
  }

  axisTitle(axis: CartesianAxis): string | undefined {
    return this.#viewport.axisTitle(axis);
  }

  setConstraints(constraints: ViewportConstraintOptions): void {
    this.#viewport.setClientConstraints(this.#client, constraints);
  }

  contributeExtent(provider: ExtentProvider, options?: ListenOptions): void {
    this.#viewport.addExtentProvider(this.#client, provider, options);
  }

  setScaleType(axis: ViewportAxis, type: ScaleType | undefined): void {
    this.#viewport.setClientScaleType(this.#client, axis, type);
  }

  setIndexLabels(axis: ViewportAxis, labels: IndexLabels | undefined): void {
    this.#viewport.setClientIndexLabels(this.#client, axis, labels);
  }

  setAxisTitle(axis: CartesianAxis, title: string | undefined): void {
    this.#viewport.setClientAxisTitle(this.#client, axis, title);
  }

  dataExtent(): ExtentContribution {
    return this.#viewport.dataExtent();
  }
}

