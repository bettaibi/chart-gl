// The GPU area renderer (FEAT-017, Architecture §8 and §12): the region between two columns of an
// ordered columns store over its x, filled with straight edges between consecutive points. Synced
// from the store's head and tail deltas and drawn over the visible index range, with the texture
// segments shared with gl-line (renderers/point-segments). Building block for chart types:
// `areaChart` (charts/area-chart) is the first user; the stacked area chart (FEAT-018) and the
// accuracy curve's band (FEAT-022) build on it.
import type { Domain, PluginContext, PluginGpu, Rgba } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import {
  cartesianPlotView,
  PointSegments,
  ScratchBuffer,
  type PointTexelFormat,
} from '../point-segments/point-segments.js';
import { createAreaProgram, releaseAreaProgram, type AreaProgram } from './gl-area-programs.js';

/**
 * Names a column of a columns store that bounds an area: a number is the index of a `y` column,
 * and `'y0'` is the store's baseline column.
 */
export type GlAreaColumn = number | 'y0';

/** How a {@link GlArea} is drawn. Changing it never re-uploads data. */
export interface GlAreaStyle {
  /**
   * Red, green, blue and alpha, each from 0 to 1, not premultiplied: what
   * `PluginContext.parseColor` returns.
   */
  readonly color: Rgba;
  /**
   * The fill's opacity, from 0 to 1, multiplied with the colour's own alpha. `areaChart` defaults
   * it to the theme's `fillOpacity` (`--chartgl-fill-opacity`).
   */
  readonly opacity: number;
}

/**
 * Where a {@link GlArea} is drawn: the visible domains and the plot area's size. The renderer
 * draws into the GPU viewport the chart sets before plugins draw, the plot area, so the domains map
 * onto it edge to edge. {@link glAreaView} builds it from a plugin's context. A `GlLineView` is one
 * too, so a chart drawing lines and areas can build one view for both.
 */
export interface GlAreaView {
  /** The visible x domain, `[left, right]`, with `left < right`. */
  readonly xDomain: Domain;
  /** The visible y domain, `[bottom, top]`, with `bottom < top`. */
  readonly yDomain: Domain;
  /** The plot area's width in CSS pixels. Nothing is drawn while it's 0. */
  readonly width: number;
  /** The plot area's height in CSS pixels. Nothing is drawn while it's 0. */
  readonly height: number;
}

/** Options for {@link GlAreaRenderer.createArea}. */
export interface GlAreaOptions {
  /**
   * Names the area in error messages, after the plugin, such as `series "loss"`. Never put data
   * values in it.
   *
   * @defaultValue `'area'`.
   */
  readonly label?: string;
  /**
   * The column the area's upper edge follows: a `y` column's index, or `'y0'`.
   *
   * @defaultValue `0`, the first `y` column.
   */
  readonly upper?: GlAreaColumn;
  /**
   * The column the area's lower edge follows: a `y` column's index, or `'y0'` for the store's
   * baseline column. Fixed for the area's lifetime: to switch between a column and the constant
   * zero baseline, create another area.
   *
   * "Upper" and "lower" only name the two edges: where the upper column is below the lower one,
   * the area fills the region between them all the same, on both sides of every crossing.
   *
   * @defaultValue `undefined`: a constant 0, which uploads no lower column.
   */
  readonly lower?: GlAreaColumn;
}

/**
 * One area: the GPU copy of an ordered columns store's `x` and the two columns that bound it, from
 * {@link GlAreaRenderer.createArea}.
 *
 * Its textures are caches of the store (Architecture §10), in the same 256 × 2048 segments of
 * 524,288 points as `GlLine`: RG32F (about 4 MiB per segment) for an area with a zero baseline, and
 * RGBA32F (about 8 MiB per segment) for one with a lower column. Even a short area holds one
 * segment.
 */
export interface GlArea {
  /** The number of points on the GPU, as of the last {@link GlArea.sync}. */
  readonly length: number;
  /**
   * Whether the last full upload failed for lack of GPU memory. The area then holds nothing and
   * draws nothing, ignores head and tail deltas, and tries again at the next full sync.
   */
  readonly failed: boolean;
  /**
   * Brings the GPU copy up to date with `store`. Call it in your `frame` listener, before drawing,
   * whenever the frame's `syncs` list the series, with that entry's `changes`: appends, prepends
   * and trims then upload only the affected rows, O(k) for k points. Without `changes`, with
   * `changes.replaced`, or with a store other than the last one synced, the whole store is
   * uploaded.
   *
   * The store's `x` must be non-decreasing: the area draws its visible range found by binary
   * search. `x` is uploaded relative to `store.origin`, so large values such as epoch
   * milliseconds keep their precision (Architecture §10).
   *
   * While the context is lost this only records the store: the renderer re-uploads every area in
   * full when the context is restored.
   *
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the area, if the GPU runs out of memory for its
   *   textures. `INVALID_DATA` if the store lacks the upper or lower column. Either way the area
   *   is then emptied and {@link GlArea.failed}.
   */
  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void;
  /**
   * Fills the region between the area's two columns for the points inside `view`'s x domain, plus
   * one point either side, so the fill reaches both plot edges. Finding them costs O(log n). Call
   * it in your `frame` listener. GL state the renderer changes is restored afterwards.
   *
   * Draws nothing while the context is lost, when the area is {@link GlArea.failed}, and below two
   * points, which enclose no area.
   */
  draw(view: GlAreaView, style: GlAreaStyle): void;
  /** Deletes the area's textures. The area can't be used afterwards. Idempotent. */
  dispose(): void;
}

/** Options for {@link createGlAreaRenderer}. */
export interface GlAreaRendererOptions {
  /**
   * Receives the failures of the re-upload that follows a context restore, one per area, such as
   * `DATA_TOO_LARGE`. Pass the plugin's `ctx.reportError`.
   *
   * @defaultValue `undefined`: the restore hook throws the first failure after re-uploading every
   *   other area, and the chart reports it as the plugin's.
   */
  readonly onError?: (error: ChartGLError) => void;
}

/**
 * The GPU area renderer: the building block `areaChart` draws with, for custom chart types that
 * fill regions between columns of ordered columns stores without reimplementing the GPU path
 * (Architecture §9, Surface). From {@link createGlAreaRenderer}. Affine (linear and time) scales
 * only (AD-006).
 *
 * @example
 * ```ts
 * install(ctx) {
 *   const renderer = createGlAreaRenderer(ctx.requestGpu(), { onError: (e) => ctx.reportError(e) });
 *   const areas = new Map<string, GlArea>();
 *   ctx.on('frame', (frame) => {
 *     const view = glAreaView(ctx);
 *     for (const series of ctx.drawnSeries()) {
 *       if (series.store.kind !== 'columns') continue;
 *       let area = areas.get(series.id);
 *       const sync = frame.syncs.find((entry) => entry.series === series);
 *       if (area === undefined) {
 *         // A band between the store's y columns 0 (lower) and 1 (upper).
 *         area = renderer.createArea({ label: `series "${series.id}"`, lower: 0, upper: 1 });
 *         areas.set(series.id, area);
 *         area.sync(series.store);
 *       } else if (sync !== undefined && sync.store.kind === 'columns') {
 *         area.sync(sync.store, sync.changes);
 *       }
 *       const color = ctx.parseColor(series.color); // parse when the colour changes, not every frame
 *       if (view && series.visible && color) area.draw(view, { color, opacity: ctx.theme.fillOpacity });
 *     }
 *   });
 *   // On a `removed` data signal, dispose that series' area.
 *   return { dispose: () => renderer.dispose(), hitTest: () => [], legendItems: () => [] };
 * }
 * ```
 */
export interface GlAreaRenderer {
  /**
   * Creates an empty area. Upload into it with {@link GlArea.sync}.
   *
   * @throws ChartGLError `INVALID_DATA` if `upper` or `lower` isn't a non-negative integer or
   *   `'y0'`, or if the renderer was disposed.
   */
  createArea(options?: GlAreaOptions): GlArea;
  /**
   * Deletes the program and every area's textures, and removes the renderer's restore hook. The
   * renderer and its areas can't be used afterwards. Idempotent.
   */
  dispose(): void;
}

function isAreaColumn(column: unknown): column is GlAreaColumn {
  return column === 'y0' || (typeof column === 'number' && Number.isInteger(column) && column >= 0);
}

function describeAreaColumn(column: GlAreaColumn): string {
  return column === 'y0' ? 'y0' : `y[${column}]`;
}

/** Reads one bounding column, or throws naming it. */
function readColumn(gpu: PluginGpu, label: string, store: ReadonlyColumnsStore, column: GlAreaColumn): Float32Array {
  const values = column === 'y0' ? store.y0 : store.y[column];
  if (values === undefined) {
    throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no column ${describeAreaColumn(column)}.`);
  }
  return values;
}

/**
 * The area's texel: x relative to the store's origin and the upper value, plus the lower value
 * when it's a column. A zero baseline uploads RG32F textures, which the shader reads as 0 there.
 */
function areaTexels(gpu: PluginGpu, label: string, upper: GlAreaColumn, lower: GlAreaColumn | undefined): PointTexelFormat {
  if (lower === undefined) {
    return {
      channels: 2,
      fill(target, store, origin, first, count) {
        const top = readColumn(gpu, label, store, upper);
        const { x } = store;
        const last = store.length - 1;
        for (let texel = 0, position = first; texel < count; texel++, position++) {
          const index = position < 0 ? 0 : position > last ? last : position;
          target[texel * 2] = x[index] - origin;
          target[texel * 2 + 1] = top[index];
        }
      },
    };
  }
  return {
    channels: 4,
    fill(target, store, origin, first, count) {
      const top = readColumn(gpu, label, store, upper);
      const bottom = readColumn(gpu, label, store, lower);
      const { x } = store;
      const last = store.length - 1;
      for (let texel = 0, position = first; texel < count; texel++, position++) {
        const index = position < 0 ? 0 : position > last ? last : position;
        const at = texel * 4;
        target[at] = x[index] - origin;
        target[at + 1] = top[index];
        target[at + 2] = bottom[index];
        target[at + 3] = 0;
      }
    },
  };
}

/** What every area of one renderer shares. */
class RendererState {
  readonly gpu: PluginGpu;
  program: AreaProgram | undefined;
  readonly areas = new Set<GlAreaImpl>();
  readonly scratch = new ScratchBuffer();

  constructor(gpu: PluginGpu) {
    this.gpu = gpu;
  }
}

class GlAreaImpl implements GlArea {
  readonly #state: RendererState;
  readonly #points: PointSegments;
  #disposed = false;

  constructor(state: RendererState, options: GlAreaOptions) {
    this.#state = state;
    const { gpu } = state;
    const label = options.label ?? 'area';
    const upper = options.upper ?? 0;
    const { lower } = options;
    if (!isAreaColumn(upper)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "upper" must be a non-negative integer or "y0".`);
    }
    if (lower !== undefined && !isAreaColumn(lower)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "lower" must be a non-negative integer or "y0".`);
    }
    this.#points = new PointSegments(gpu, areaTexels(gpu, label, upper, lower), label, state.scratch);
  }

  get length(): number {
    return this.#points.length;
  }

  get failed(): boolean {
    return this.#points.failed;
  }

  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void {
    if (this.#disposed) return;
    this.#points.sync(store, changes);
  }

  draw(view: GlAreaView, style: GlAreaStyle): void {
    const { gpu, program } = this.#state;
    const points = this.#points;
    const store = points.drawableStore;
    if (this.#disposed || program === undefined || store === undefined || points.length < 2) return;
    const { width, height, xDomain, yDomain } = view;
    const [left, right] = xDomain;
    const [bottom, top] = yDomain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return;
    const [red, green, blue, colorAlpha] = style.color;
    const alpha = colorAlpha * Math.min(1, Math.max(0, style.opacity));
    if (!(alpha > 0)) return;

    const range = points.visibleRange(store, left, right);
    if (range === undefined) return;
    const { start, end } = range;

    const { gl } = gpu;
    const { locations } = program;
    gl.bindVertexArray(program.vertexArray);
    program.program.use();
    gl.uniform2f(locations.uModelScale, width / (right - left), height / (top - bottom));
    // Computed in double precision: x values are relative to the origin, so the sum stays small.
    gl.uniform2f(locations.uModelTranslate, points.origin - (left + right) / 2, -(bottom + top) / 2);
    gl.uniform2f(locations.uProjectionScale, 2 / width, 2 / height);
    gl.uniform4f(locations.uColor, red * alpha, green * alpha, blue * alpha, alpha);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    // Four vertices per interval, ending with the last point's two: see gl-area-shaders. Segment s
    // draws up to and including the next segment's first point, so the fill spans the boundary.
    points.drawRange(gl.TRIANGLE_STRIP, 4 * start, 4 * end + 2, 4, 2, 3);

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.useProgram(null);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#points.dispose();
    this.#state.areas.delete(this);
  }

  /** Called by the renderer's restore hook: the old textures are gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    this.#points.rebuildAfterRestore();
  }
}

/**
 * Creates a GPU area renderer for one plugin. Call it in `install`, with the plugin's GPU access
 * (`ctx.requestGpu()`), and dispose it in the plugin's `dispose`.
 *
 * The renderer compiles its program now, unless the context is lost, and registers a restore hook
 * that rebuilds it and re-uploads every area from its store after a context loss, with no action
 * from the plugin (FEAT-007). Everything it allocates is registered with `gpu`, so it's deleted
 * with the plugin even without {@link GlAreaRenderer.dispose}.
 *
 * @throws ChartGLError `WEBGL_ERROR` if the program fails to build (checked with `debugWebGL` on).
 */
export function createGlAreaRenderer(gpu: PluginGpu, options: GlAreaRendererOptions = {}): GlAreaRenderer {
  const state = new RendererState(gpu);
  const lifetime = new AbortController();
  if (!gpu.contextLost) state.program = createAreaProgram(gpu);

  gpu.onRestore(
    () => {
      state.program = createAreaProgram(gpu);
      let firstFailure: unknown;
      for (const area of state.areas) {
        try {
          area.rebuildAfterRestore();
        } catch (error) {
          if (options.onError !== undefined && error instanceof ChartGLError) options.onError(error);
          else firstFailure ??= error;
        }
      }
      if (firstFailure !== undefined) throw firstFailure;
    },
    { signal: lifetime.signal },
  );

  let disposed = false;
  return {
    createArea(areaOptions: GlAreaOptions = {}): GlArea {
      if (disposed) throw new ChartGLError('INVALID_DATA', `${gpu.label}: the area renderer was disposed.`);
      const area = new GlAreaImpl(state, areaOptions);
      state.areas.add(area);
      return area;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const area of [...state.areas]) area.dispose();
      if (state.program !== undefined && !gpu.contextLost) releaseAreaProgram(gpu, state.program);
      state.program = undefined;
    },
  };
}

/**
 * The {@link GlAreaView} of a Cartesian chart's current frame: the committed x and y domains and
 * the plot area, from a plugin's context. Read it in your `frame` listener.
 *
 * @returns The view, or `undefined` on a polar chart or while the plot area has no size.
 */
export function glAreaView(ctx: PluginContext): GlAreaView | undefined {
  return cartesianPlotView(ctx);
}
