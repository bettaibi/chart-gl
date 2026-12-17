// The GPU rectangle renderer (FEAT-019, Architecture §8 and §12): axis-aligned rectangles, one per
// point of an ordered columns store, drawn with instancing so the draw-call count doesn't grow with
// the data. Synced from the store's head and tail deltas and drawn over the visible index range,
// with the texture segments shared with gl-line and gl-area (renderers/point-segments). Building
// block for chart types: `barChart` (charts/bar-chart) is the first user; the stacked bar chart
// (FEAT-020) and the histogram (FEAT-021) build on it.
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
import { createRectProgram, releaseRectProgram, type RectProgram } from './gl-rect-programs.js';

/**
 * Names a column of a columns store that a rectangle reads: a number is the index of a `y` column,
 * and `'y0'` is the store's baseline column.
 */
export type GlRectColumn = number | 'y0';

/**
 * How a {@link GlRects} is drawn: its colour and where each rectangle's left and right edges sit
 * relative to its point. Changing any of it never re-uploads data.
 *
 * Rectangle `i` spans x from `x[i] + width[i] * xStart` to `x[i] + width[i] * xEnd`, where
 * `width` is the {@link GlRectOptions.width} column, or 1 without one. A bar chart, whose points
 * sit at whole category indices, passes the bar's offsets within the category, such as `-0.4` and
 * `0.4`; a histogram, whose points are bin lower edges with a width column, passes `0` and `1`.
 */
export interface GlRectStyle {
  /**
   * Red, green, blue and alpha, each from 0 to 1, not premultiplied: what
   * `PluginContext.parseColor` returns.
   */
  readonly color: Rgba;
  /** The left edge, as a multiple of the rectangle's width added to its x. */
  readonly xStart: number;
  /** The right edge, as a multiple of the rectangle's width added to its x. */
  readonly xEnd: number;
}

/**
 * Where a {@link GlRects} is drawn: the visible domains, the plot area's size and the pixel ratio.
 * The renderer draws into the GPU viewport the chart sets before plugins draw, the plot area, so
 * the domains map onto it edge to edge. {@link glRectView} builds it from a plugin's context. A
 * `GlLineView` is one too.
 */
export interface GlRectView {
  /** The visible x domain, `[left, right]`, with `left < right`. */
  readonly xDomain: Domain;
  /** The visible y domain, `[bottom, top]`, with `bottom < top`. */
  readonly yDomain: Domain;
  /** The plot area's width in CSS pixels. Nothing is drawn while it's 0. */
  readonly width: number;
  /** The plot area's height in CSS pixels. Nothing is drawn while it's 0. */
  readonly height: number;
  /**
   * Device pixels per CSS pixel. Rectangles are drawn at least one device pixel wide, so that a
   * million bars in view still show instead of falling between pixels.
   */
  readonly pixelRatio: number;
}

/** Options for {@link GlRectRenderer.createRects}. */
export interface GlRectOptions {
  /**
   * Names the rectangles in error messages, after the plugin, such as `series "sales"`. Never put
   * data values in it.
   *
   * @defaultValue `'rects'`.
   */
  readonly label?: string;
  /**
   * The column each rectangle's upper edge follows: a `y` column's index, or `'y0'`.
   *
   * @defaultValue `0`, the first `y` column.
   */
  readonly upper?: GlRectColumn;
  /**
   * The column each rectangle's lower edge follows: a `y` column's index, or `'y0'`. A stacked bar
   * chart passes the stack's lower bounds here. "Upper" and "lower" only name the two edges: where
   * the upper value is below the lower one, the rectangle is drawn between them all the same, as a
   * negative bar is.
   *
   * @defaultValue `undefined`: a constant 0, which uploads no lower column.
   */
  readonly lower?: GlRectColumn;
  /**
   * The column holding each rectangle's width in x units, which {@link GlRectStyle.xStart} and
   * {@link GlRectStyle.xEnd} multiply: a histogram passes its bins' widths here.
   *
   * @defaultValue `undefined`: a width of 1 for every rectangle, which uploads no width column.
   */
  readonly width?: GlRectColumn;
}

/**
 * The rectangles of one ordered columns store, one per point: the GPU copy of its `x` and the
 * columns that bound them, from {@link GlRectRenderer.createRects}.
 *
 * Its textures are caches of the store (Architecture §10), in the same 256 × 2048 segments of
 * 524,288 points as `GlLine`: RG32F (about 4 MiB per segment) when only the upper edge is a column,
 * and RGBA32F (about 8 MiB per segment) with a lower or width column. Even a short store holds one
 * segment.
 */
export interface GlRects {
  /** The number of rectangles on the GPU, as of the last {@link GlRects.sync}. */
  readonly length: number;
  /**
   * Whether the last full upload failed for lack of GPU memory. The rectangles then hold nothing
   * and draw nothing, ignore head and tail deltas, and try again at the next full sync.
   */
  readonly failed: boolean;
  /**
   * Brings the GPU copy up to date with `store`. Call it in your `frame` listener, before drawing,
   * whenever the frame's `syncs` list the series, with that entry's `changes`: appends, prepends
   * and trims then upload only the affected rows, O(k) for k points. Without `changes`, with
   * `changes.replaced`, or with a store other than the last one synced, the whole store is
   * uploaded.
   *
   * The store's `x` must be non-decreasing: only the rectangles in view are drawn, found by binary
   * search. `x` is uploaded relative to `store.origin`, so large values keep their precision
   * (Architecture §10).
   *
   * While the context is lost this only records the store: the renderer re-uploads every set of
   * rectangles in full when the context is restored.
   *
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the rectangles, if the GPU runs out of memory for
   *   their textures. `INVALID_DATA` if the store lacks a column they read. Either way they're then
   *   emptied and {@link GlRects.failed}.
   */
  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void;
  /**
   * Draws the rectangles whose x is inside `view`'s x domain, widened by `style`'s edges as if
   * every width were 1, plus one rectangle either side. Finding them costs O(log n), and drawing
   * them takes one instanced draw call per texture segment. Rectangles wider than 1 x unit, from a
   * width column, are found the same way: the one rectangle before the view is drawn, which covers
   * the left edge for rectangles that don't overlap, such as histogram bins. Call it in your
   * `frame` listener. GL state the renderer changes is restored afterwards.
   *
   * Draws nothing while the context is lost, when the rectangles are {@link GlRects.failed}, or
   * when there are none.
   */
  draw(view: GlRectView, style: GlRectStyle): void;
  /** Deletes the textures. The rectangles can't be used afterwards. Idempotent. */
  dispose(): void;
}

/** Options for {@link createGlRectRenderer}. */
export interface GlRectRendererOptions {
  /**
   * Receives the failures of the re-upload that follows a context restore, one per set of
   * rectangles, such as `DATA_TOO_LARGE`. Pass the plugin's `ctx.reportError`.
   *
   * @defaultValue `undefined`: the restore hook throws the first failure after re-uploading every
   *   other set, and the chart reports it as the plugin's.
   */
  readonly onError?: (error: ChartGLError) => void;
}

/**
 * The GPU rectangle renderer: the building block `barChart` draws with, for custom chart types
 * that draw one axis-aligned rectangle per point of an ordered columns store without
 * reimplementing the GPU path (Architecture §9, Surface). From {@link createGlRectRenderer}.
 * Affine (linear, time and index) scales only (AD-006).
 *
 * Each rectangle's y extent comes from columns of the store, its upper and lower edges, and its
 * x extent from the store's `x`, an optional width column and the draw's {@link GlRectStyle}
 * offsets. The colour is per draw, so per set of rectangles: one series, one colour.
 *
 * @example
 * ```ts
 * install(ctx) {
 *   const renderer = createGlRectRenderer(ctx.requestGpu(), { onError: (e) => ctx.reportError(e) });
 *   const bars = new Map<string, GlRects>();
 *   ctx.on('frame', (frame) => {
 *     const view = glRectView(ctx);
 *     for (const series of ctx.drawnSeries()) {
 *       if (series.store.kind !== 'columns') continue;
 *       let rects = bars.get(series.id);
 *       const sync = frame.syncs.find((entry) => entry.series === series);
 *       if (rects === undefined) {
 *         // One bar per point, from 0 to the first y column.
 *         rects = renderer.createRects({ label: `series "${series.id}"` });
 *         bars.set(series.id, rects);
 *         rects.sync(series.store);
 *       } else if (sync !== undefined && sync.store.kind === 'columns') {
 *         rects.sync(sync.store, sync.changes);
 *       }
 *       const color = ctx.parseColor(series.color); // parse when the colour changes, not every frame
 *       if (view && series.visible && color) rects.draw(view, { color, xStart: -0.4, xEnd: 0.4 });
 *     }
 *   });
 *   // On a `removed` data signal, dispose that series' rectangles.
 *   return { dispose: () => renderer.dispose(), hitTest: () => [], legendItems: () => [] };
 * }
 * ```
 */
export interface GlRectRenderer {
  /**
   * Creates an empty set of rectangles. Upload into it with {@link GlRects.sync}.
   *
   * @throws ChartGLError `INVALID_DATA` if `upper`, `lower` or `width` isn't a non-negative
   *   integer or `'y0'`, or if the renderer was disposed.
   */
  createRects(options?: GlRectOptions): GlRects;
  /**
   * Deletes the program and every set of rectangles' textures, and removes the renderer's restore
   * hook. The renderer and its rectangles can't be used afterwards. Idempotent.
   */
  dispose(): void;
}

function isRectColumn(column: unknown): column is GlRectColumn {
  return column === 'y0' || (typeof column === 'number' && Number.isInteger(column) && column >= 0);
}

function describeRectColumn(column: GlRectColumn): string {
  return column === 'y0' ? 'y0' : `y[${column}]`;
}

/** Reads one column, or throws naming it. */
function readColumn(gpu: PluginGpu, label: string, store: ReadonlyColumnsStore, column: GlRectColumn): Float32Array {
  const values = column === 'y0' ? store.y0 : store.y[column];
  if (values === undefined) {
    throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no column ${describeRectColumn(column)}.`);
  }
  return values;
}

/**
 * The rectangle's texel: x relative to the store's origin and the upper value, plus the lower value
 * and the width when either is a column. Otherwise it uploads RG32F textures, which the shader
 * reads as a lower value of 0 and a width of 1.
 */
function rectTexels(
  gpu: PluginGpu,
  label: string,
  upper: GlRectColumn,
  lower: GlRectColumn | undefined,
  width: GlRectColumn | undefined,
): PointTexelFormat {
  if (lower === undefined && width === undefined) {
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
      const bottom = lower === undefined ? undefined : readColumn(gpu, label, store, lower);
      const widths = width === undefined ? undefined : readColumn(gpu, label, store, width);
      const { x } = store;
      const last = store.length - 1;
      for (let texel = 0, position = first; texel < count; texel++, position++) {
        const index = position < 0 ? 0 : position > last ? last : position;
        const at = texel * 4;
        target[at] = x[index] - origin;
        target[at + 1] = top[index];
        target[at + 2] = bottom === undefined ? 0 : bottom[index];
        target[at + 3] = widths === undefined ? 1 : widths[index];
      }
    },
  };
}

/** What every set of rectangles of one renderer shares. */
class RendererState {
  readonly gpu: PluginGpu;
  program: RectProgram | undefined;
  readonly sets = new Set<GlRectsImpl>();
  readonly scratch = new ScratchBuffer();

  constructor(gpu: PluginGpu) {
    this.gpu = gpu;
  }
}

class GlRectsImpl implements GlRects {
  readonly #state: RendererState;
  readonly #points: PointSegments;
  #disposed = false;

  constructor(state: RendererState, options: GlRectOptions) {
    this.#state = state;
    const { gpu } = state;
    const label = options.label ?? 'rects';
    const upper = options.upper ?? 0;
    const { lower, width } = options;
    if (!isRectColumn(upper)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "upper" must be a non-negative integer or "y0".`);
    }
    if (lower !== undefined && !isRectColumn(lower)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "lower" must be a non-negative integer or "y0".`);
    }
    if (width !== undefined && !isRectColumn(width)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "width" must be a non-negative integer or "y0".`);
    }
    this.#points = new PointSegments(gpu, rectTexels(gpu, label, upper, lower, width), label, state.scratch);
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

  draw(view: GlRectView, style: GlRectStyle): void {
    const { gpu, program } = this.#state;
    const points = this.#points;
    const store = points.drawableStore;
    if (this.#disposed || program === undefined || store === undefined) return;
    const { width, height, xDomain, yDomain, pixelRatio } = view;
    const [left, right] = xDomain;
    const [bottom, top] = yDomain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return;
    const { xStart, xEnd } = style;
    if (!(Number.isFinite(xStart) && Number.isFinite(xEnd))) return;
    const [red, green, blue, alpha] = style.color;
    if (!(alpha > 0)) return;

    // A rectangle at x reaches x + min(xStart, xEnd) to x + max(xStart, xEnd), for a width of 1.
    const reachLeft = Math.min(xStart, xEnd, 0);
    const reachRight = Math.max(xStart, xEnd, 0);
    const range = points.visibleRange(store, left - reachRight, right - reachLeft);
    if (range === undefined) return;

    const { gl } = gpu;
    const { locations } = program;
    gl.bindVertexArray(program.vertexArray);
    program.program.use();
    gl.uniform2f(locations.uModelScale, width / (right - left), height / (top - bottom));
    // Computed in double precision: x values are relative to the origin, so the sum stays small.
    gl.uniform2f(locations.uModelTranslate, points.origin - (left + right) / 2, -(bottom + top) / 2);
    gl.uniform2f(locations.uProjectionScale, 2 / width, 2 / height);
    gl.uniform2f(locations.uXEdges, xStart, xEnd);
    gl.uniform1f(locations.uMinWidth, 1 / (pixelRatio > 0 ? pixelRatio : 1));
    gl.uniform4f(locations.uColor, red * alpha, green * alpha, blue * alpha, alpha);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    points.drawInstances(gl.TRIANGLE_STRIP, range.start, range.end, 4, locations.uFirst);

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
    this.#state.sets.delete(this);
  }

  /** Called by the renderer's restore hook: the old textures are gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    this.#points.rebuildAfterRestore();
  }
}

/**
 * Creates a GPU rectangle renderer for one plugin. Call it in `install`, with the plugin's GPU
 * access (`ctx.requestGpu()`), and dispose it in the plugin's `dispose`.
 *
 * The renderer compiles its program now, unless the context is lost, and registers a restore hook
 * that rebuilds it and re-uploads every set of rectangles from its store after a context loss, with
 * no action from the plugin (FEAT-007). Everything it allocates is registered with `gpu`, so it's
 * deleted with the plugin even without {@link GlRectRenderer.dispose}.
 *
 * @throws ChartGLError `WEBGL_ERROR` if the program fails to build (checked with `debugWebGL` on).
 */
export function createGlRectRenderer(gpu: PluginGpu, options: GlRectRendererOptions = {}): GlRectRenderer {
  const state = new RendererState(gpu);
  const lifetime = new AbortController();
  if (!gpu.contextLost) state.program = createRectProgram(gpu);

  gpu.onRestore(
    () => {
      state.program = createRectProgram(gpu);
      let firstFailure: unknown;
      for (const set of state.sets) {
        try {
          set.rebuildAfterRestore();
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
    createRects(rectOptions: GlRectOptions = {}): GlRects {
      if (disposed) throw new ChartGLError('INVALID_DATA', `${gpu.label}: the rectangle renderer was disposed.`);
      const set = new GlRectsImpl(state, rectOptions);
      state.sets.add(set);
      return set;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const set of [...state.sets]) set.dispose();
      if (state.program !== undefined && !gpu.contextLost) releaseRectProgram(gpu, state.program);
      state.program = undefined;
    },
  };
}

/**
 * The {@link GlRectView} of a Cartesian chart's current frame: the committed x and y domains, the
 * plot area and the pixel ratio, from a plugin's context. Read it in your `frame` listener.
 *
 * @returns The view, or `undefined` on a polar chart or while the plot area has no size.
 */
export function glRectView(ctx: PluginContext): GlRectView | undefined {
  return cartesianPlotView(ctx);
}
