import { ChartGLError } from '../data/chart-gl-error.js';
import {
  deleteGpuResource,
  glErrorName,
  queryGpuLimits,
  type GpuLimits,
  type GpuResourceKind,
  type GpuResourceMap,
} from '../gl/gpu-device.js';
import type { ChartLayers } from './chart-layers.js';
import type { ChartLayout } from './chart-options.js';
import { TRANSPARENT, type Rgba } from './clear-color.js';
import type { ListenOptions } from './event-emitter.js';
import type { GlViewport, PluginGpu } from './plugin-api.js';
import { describePlugin, toPluginError } from './plugin-definition.js';

/** Who asks for GPU access: a plugin's name, and the signal that aborts when it's disposed. */
export interface GpuClient {
  readonly name: string;
  readonly signal: AbortSignal;
}

/** What the GPU layer needs from the chart. `ChartCore` provides it. */
export interface GpuLayerHost {
  readonly layers: ChartLayers;
  /** The current layout. */
  layout(): ChartLayout;
  /** The `debugWebGL` option. */
  debugWebGL(): boolean;
  /** The context was lost: the chart enters `context-lost`, emits `contextlost` and reports it. */
  contextLost(): void;
  /** The context was restored and every restore hook ran: the chart becomes `active` and redraws. */
  contextRestored(): void;
  reportError(error: ChartGLError): void;
}

/** How many error flags one check reads at most. WebGL keeps one flag per error kind. */
const MAX_ERROR_FLAGS = 8;

/**
 * The plot area of `layout` in device pixels, in WebGL window coordinates (origin at the bottom
 * left of a canvas whose backing store is the host size × the pixel ratio, rounded).
 */
export function computePlotViewport(layout: ChartLayout): GlViewport {
  const { plotArea, pixelRatio: ratio } = layout;
  const canvasHeight = Math.round(layout.height * ratio);
  const left = Math.round(plotArea.left * ratio);
  const right = Math.round((plotArea.left + plotArea.width) * ratio);
  const top = Math.round(plotArea.top * ratio);
  const bottom = Math.round((plotArea.top + plotArea.height) * ratio);
  return Object.freeze({
    x: left,
    y: Math.max(0, canvasHeight - bottom),
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  });
}

/**
 * The chart's WebGL2 surface (FEAT-007): the refactor of time-chart's `core/canvasLayer.ts`
 * (Architecture §7). The chart creates it when a plugin first asks for GPU access, and never
 * otherwise (AD-007).
 *
 * - The canvas covers the host, beneath the SVG overlay, the event surface and the HTML overlay.
 *   Its backing store is the host size × the chart's pixel ratio, applied at creation and at the
 *   start of each frame, so a resize and its redraw land in the same animation frame.
 * - Each frame, before any plugin draws, it clears the canvas to the chart's background and
 *   confines drawing to the plot area with `gl.viewport` and the scissor test.
 * - It keeps each plugin's registered resources and restore hooks, and deletes the resources when
 *   the plugin goes away.
 * - On `webglcontextlost` it keeps the context restorable and forgets the dead resources; on
 *   `webglcontextrestored` it runs the restore hooks before the chart redraws.
 * - With `debugWebGL` on, it reads `gl.getError()` after each frame.
 */
export class GpuLayer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly #host: GpuLayerHost;
  /** Removes the canvas's context listeners. */
  readonly #listeners = new AbortController();
  /** Each client's GPU access, in the order they first asked. */
  #owners: PluginGpuImpl[] = [];
  #limits: GpuLimits;
  #clearColor: Rgba = TRANSPARENT;
  #lost = false;
  #disposed = false;
  /** Whether the last frame checked had WebGL errors: a run of them is reported once. */
  #frameFailing = false;
  #viewportLayout: ChartLayout | undefined;
  #viewport: GlViewport | undefined;

  /**
   * Creates the canvas and its WebGL2 context and inserts the canvas into the chart.
   *
   * @returns The layer, or `undefined` if the browser can't create a WebGL2 context. Nothing is
   *   added to the chart then.
   */
  static create(host: GpuLayerHost, clearColor: Rgba): GpuLayer | undefined {
    const canvas = host.layers.shadowRoot.ownerDocument.createElement('canvas');
    let gl: WebGL2RenderingContext | null;
    try {
      gl = canvas.getContext('webgl2');
    } catch {
      // Some browsers throw instead of returning null when WebGL is blocked.
      gl = null;
    }
    return gl === null ? undefined : new GpuLayer(host, canvas, gl, clearColor);
  }

  private constructor(host: GpuLayerHost, canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, clearColor: Rgba) {
    this.#host = host;
    this.canvas = canvas;
    this.gl = gl;
    this.#limits = queryGpuLimits(gl);
    this.#clearColor = clearColor;

    const { signal } = this.#listeners;
    canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        // Without this the browser never restores the context.
        event.preventDefault();
        this.#lose();
      },
      { signal },
    );
    canvas.addEventListener('webglcontextrestored', () => this.#restore(), { signal });
    host.layers.insertGpuCanvas(canvas);

    if (gl.isContextLost()) {
      this.#lose();
    } else {
      // A plugin may ask for GPU access in the middle of a frame and draw right away.
      this.beginFrame();
    }
  }

  /** Whether the context is lost, from the `webglcontextlost` event until the restore hooks run. */
  get lost(): boolean {
    return this.#lost;
  }

  /** The device limits, read at creation and again after each restore. */
  get limits(): GpuLimits {
    return this.#limits;
  }

  /** The plot area in device pixels, in WebGL window coordinates, for the current layout. */
  get plotViewport(): GlViewport {
    const layout = this.#host.layout();
    if (this.#viewport === undefined || layout !== this.#viewportLayout) {
      this.#viewport = computePlotViewport(layout);
      this.#viewportLayout = layout;
    }
    return this.#viewport;
  }

  /** The `debugWebGL` option. */
  get debug(): boolean {
    return this.#host.debugWebGL();
  }

  /**
   * GPU access for one client. Its registrations and restore hooks are released when its signal
   * aborts.
   */
  accessFor(client: GpuClient): PluginGpu {
    const access = new PluginGpuImpl(this, client, (error) => this.#host.reportError(error));
    if (!client.signal.aborted && !this.#disposed) {
      this.#owners.push(access);
      client.signal.addEventListener('abort', () => this.#releaseOwner(access), { once: true });
    } else {
      access.releaseAll();
    }
    return access;
  }

  /** Sets the colour each frame starts from, premultiplied, from the next frame on. */
  setClearColor(color: Rgba): void {
    this.#clearColor = color;
  }

  /**
   * The start of a frame, before any plugin draws: sizes the backing store to the layout, clears
   * the canvas to the background colour, and sets the viewport and the scissor box to the plot
   * area. Does nothing while the context is lost.
   */
  beginFrame(): void {
    if (this.#lost || this.#disposed) return;
    this.#applySize();
    const { gl } = this;
    const { x, y, width, height } = this.plotViewport;
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(...this.#clearColor);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(x, y, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
  }

  /**
   * The end of a frame, after every plugin drew. With `debugWebGL` on, reads `gl.getError()` and
   * reports what it finds as `WEBGL_ERROR`, once per run of failing frames. Off, it makes no GL
   * call: `getError()` makes the CPU wait for the GPU.
   */
  endFrame(): void {
    if (!this.#host.debugWebGL() || this.#lost || this.#disposed) return;
    const { gl } = this;
    const errors = new Set<number>();
    for (let read = 0; read < MAX_ERROR_FLAGS; read++) {
      const error = gl.getError();
      if (error === gl.NO_ERROR) break;
      if (error !== gl.CONTEXT_LOST_WEBGL) errors.add(error);
    }
    if (errors.size === 0) {
      this.#frameFailing = false;
      return;
    }
    if (this.#frameFailing) return;
    this.#frameFailing = true;
    const names = [...errors].map(glErrorName).join(', ');
    this.#host.reportError(
      new ChartGLError('WEBGL_ERROR', `chart: WebGL reported ${names} during a frame: a GPU plugin made an invalid WebGL call.`),
    );
  }

  /**
   * Releases everything, for chart disposal, after the plugins were disposed. In order: deletes
   * every resource still registered, removes the canvas, shrinks it to 0 × 0 and releases the
   * context with `WEBGL_lose_context`, as time-chart did, so the GPU memory is freed promptly
   * (Architecture §10). Works while the context is lost. Idempotent.
   */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    // First, so the loss `loseContext()` causes isn't handled as a real one.
    this.#listeners.abort();
    for (const owner of this.#owners) owner.releaseAll();
    this.#owners = [];
    this.canvas.remove();
    this.canvas.width = 0;
    this.canvas.height = 0;
    if (!this.gl.isContextLost()) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  #applySize(): void {
    const { width, height, pixelRatio } = this.#host.layout();
    const backingWidth = Math.round(width * pixelRatio);
    const backingHeight = Math.round(height * pixelRatio);
    // Assigning a canvas dimension clears it, even to the same value.
    if (this.canvas.width !== backingWidth) this.canvas.width = backingWidth;
    if (this.canvas.height !== backingHeight) this.canvas.height = backingHeight;
  }

  #lose(): void {
    if (this.#lost || this.#disposed) return;
    this.#lost = true;
    this.#frameFailing = false;
    // The objects died with the context: deleting them later would be an error.
    for (const owner of this.#owners) owner.forget();
    this.#host.contextLost();
  }

  #restore(): void {
    if (!this.#lost || this.#disposed) return;
    this.#lost = false;
    this.#limits = queryGpuLimits(this.gl);
    this.#applySize();
    for (const owner of this.#owners) owner.forget();
    for (const owner of [...this.#owners]) {
      owner.runRestoreHooks();
      if (this.#disposed) return;
    }
    this.#host.contextRestored();
  }

  #releaseOwner(owner: PluginGpuImpl): void {
    owner.releaseAll();
    this.#owners = this.#owners.filter((other) => other !== owner);
  }
}

/** One client's {@link PluginGpu}: the shared context, plus its own registrations and hooks. */
class PluginGpuImpl implements PluginGpu {
  readonly label: string;
  readonly #layer: GpuLayer;
  readonly #name: string;
  readonly #report: (error: ChartGLError) => void;
  readonly #resources = new Map<object, GpuResourceKind>();
  readonly #hooks = new Set<() => void>();
  #released = false;

  constructor(layer: GpuLayer, client: GpuClient, report: (error: ChartGLError) => void) {
    this.#layer = layer;
    this.#name = client.name;
    this.#report = report;
    this.label = describePlugin(client.name);
  }

  get gl(): WebGL2RenderingContext {
    return this.#layer.gl;
  }

  get limits(): GpuLimits {
    return this.#layer.limits;
  }

  get debug(): boolean {
    return this.#layer.debug;
  }

  get contextLost(): boolean {
    return this.#layer.lost;
  }

  get plotViewport(): GlViewport {
    return this.#layer.plotViewport;
  }

  register<K extends GpuResourceKind>(kind: K, resource: GpuResourceMap[K]): GpuResourceMap[K] {
    if (this.#released) this.#delete(kind, resource);
    else this.#resources.set(resource, kind);
    return resource;
  }

  release(resource: GpuResourceMap[GpuResourceKind]): boolean {
    const kind = this.#resources.get(resource);
    if (kind === undefined) return false;
    this.#resources.delete(resource);
    this.#delete(kind, resource);
    return true;
  }

  onRestore(hook: () => void, options?: ListenOptions): void {
    if (this.#released || options?.signal?.aborted) return;
    this.#hooks.add(hook);
    options?.signal?.addEventListener('abort', () => this.#hooks.delete(hook), { once: true });
  }

  /** Forgets every registration without deleting: the context they belonged to is gone. */
  forget(): void {
    this.#resources.clear();
  }

  /** Runs the restore hooks in the order they were added. A hook that throws is reported. */
  runRestoreHooks(): void {
    for (const hook of [...this.#hooks]) {
      if (this.#released) return;
      if (!this.#hooks.has(hook)) continue;
      try {
        hook();
      } catch (error) {
        this.#report(toPluginError(this.#name, 'a restore hook', error));
      }
    }
  }

  /** Deletes every registered resource and drops the hooks. Registrations after this delete at once. */
  releaseAll(): void {
    this.#released = true;
    for (const [resource, kind] of this.#resources) this.#delete(kind, resource);
    this.#resources.clear();
    this.#hooks.clear();
  }

  #delete(kind: GpuResourceKind, resource: object): void {
    // On a lost context the object is already gone, and delete calls do nothing.
    if (!this.#layer.gl.isContextLost()) deleteGpuResource(this.#layer.gl, kind, resource);
  }
}
