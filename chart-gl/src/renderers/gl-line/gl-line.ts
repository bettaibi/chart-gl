// The GPU line renderer, extracted from time-chart's `plugins/lineChart.ts` (FEAT-010, Architecture
// §7 and §12): ordered points in RG32F texture segments, synced from a columns store's head and
// tail deltas, drawn over the visible index range as a line, steps, a native line strip or native
// points. Building block for chart types; `lineChart` (charts/line-chart) is the first user. The
// texture segments and their sync are shared with gl-area (renderers/point-segments).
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
import { createLinePrograms, releaseLinePrograms, type LinePrograms } from './gl-line-programs.js';
import { THICK_LINE_TYPE } from './gl-line-shaders.js';

/**
 * How a line connects its points:
 * - `'line'`: a continuous polyline of the line width, in CSS pixels, at any pixel ratio;
 * - `'step'`: horizontal then vertical segments, the vertical one at the step location's fraction
 *   of each interval;
 * - `'native-line'`: the GPU's own line primitive (`LINE_STRIP`). Most platforms draw it 1 device
 *   pixel wide whatever the line width;
 * - `'native-point'`: one GPU point per data point (`POINTS`), a square of line width × pixel ratio
 *   device pixels, with no connecting line.
 */
export type LineType = 'line' | 'step' | 'native-line' | 'native-point';

/** How a {@link GlLine} is drawn. Changing it never re-uploads data. */
export interface GlLineStyle {
  /**
   * Red, green, blue and alpha, each from 0 to 1, not premultiplied: what
   * `PluginContext.parseColor` returns.
   */
  readonly color: Rgba;
  /**
   * The line width in CSS pixels, greater than 0. For `'native-point'` it's the point size, and
   * `'native-line'` passes it to `gl.lineWidth`, which most platforms ignore.
   */
  readonly lineWidth: number;
  /** How the points are connected. See {@link LineType}. */
  readonly lineType: LineType;
  /**
   * For `'step'` only: where the vertical transition sits within each interval, from 0 (at the
   * interval's first point) to 1 (at its next point).
   */
  readonly stepLocation: number;
}

/**
 * Where a {@link GlLine} is drawn: the visible domains and the plot area's size. The renderer
 * draws into the GPU viewport the chart sets before plugins draw, the plot area, so the domains
 * map onto it edge to edge. {@link glLineView} builds it from a plugin's context.
 */
export interface GlLineView {
  /** The visible x domain, `[left, right]`, with `left < right`. */
  readonly xDomain: Domain;
  /** The visible y domain, `[bottom, top]`, with `bottom < top`. */
  readonly yDomain: Domain;
  /** The plot area's width in CSS pixels. Nothing is drawn while it's 0. */
  readonly width: number;
  /** The plot area's height in CSS pixels. Nothing is drawn while it's 0. */
  readonly height: number;
  /** Device pixels per CSS pixel: sizes native points and native lines. */
  readonly pixelRatio: number;
}

/** Options for {@link GlLineRenderer.createLine}. */
export interface GlLineOptions {
  /**
   * Names the line in error messages, after the plugin, such as `series "loss"`. Never put data
   * values in it.
   *
   * @defaultValue `'line'`.
   */
  readonly label?: string;
  /**
   * Which of the store's `y` columns to draw, for stores with several.
   *
   * @defaultValue `0`.
   */
  readonly yColumn?: number;
}

/**
 * One line: the GPU copy of one ordered columns store's `x` and one `y` column, from
 * {@link GlLineRenderer.createLine}.
 *
 * Its textures are caches of the store (Architecture §10): 256 × 2048 RG32F texture segments of
 * 524,288 points each, about 4 MiB per segment, so even a short line holds one segment. Consecutive
 * segments overlap by two points, so the line stays continuous across them.
 */
export interface GlLine {
  /** The number of points on the GPU, as of the last {@link GlLine.sync}. */
  readonly length: number;
  /**
   * Whether the last full upload failed for lack of GPU memory. The line then holds nothing and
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
   * The store's `x` must be non-decreasing: the line draws its visible range found by binary
   * search. `x` is uploaded relative to `store.origin`, so large values such as epoch
   * milliseconds keep their precision (Architecture §10).
   *
   * While the context is lost this only records the store: the renderer re-uploads every line in
   * full when the context is restored.
   *
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the line, if the GPU runs out of memory for its
   *   textures. The line is then emptied and {@link GlLine.failed}.
   */
  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void;
  /**
   * Draws the line's points inside `view`'s x domain, plus one point either side and a margin of
   * half the line width, so a line crossing the plot edge reaches it. Finding them costs O(log n).
   * Call it in your `frame` listener. GL state the renderer changes is restored afterwards.
   *
   * Draws nothing while the context is lost, when the line is {@link GlLine.failed}, and below
   * two points, except a `'native-point'` line, which draws a single point.
   */
  draw(view: GlLineView, style: GlLineStyle): void;
  /** Deletes the line's textures. The line can't be used afterwards. Idempotent. */
  dispose(): void;
}

/** Options for {@link createGlLineRenderer}. */
export interface GlLineRendererOptions {
  /**
   * Receives the failures of the re-upload that follows a context restore, one per line, such as
   * `DATA_TOO_LARGE`. Pass the plugin's `ctx.reportError`.
   *
   * @defaultValue `undefined`: the restore hook throws the first failure after re-uploading every
   *   other line, and the chart reports it as the plugin's.
   */
  readonly onError?: (error: ChartGLError) => void;
}

/**
 * The GPU line renderer: the building block `lineChart` draws with, for custom chart types that
 * draw lines from ordered columns stores without reimplementing the GPU path (Architecture §9,
 * Surface). From {@link createGlLineRenderer}.
 *
 * @example
 * ```ts
 * install(ctx) {
 *   const renderer = createGlLineRenderer(ctx.requestGpu(), { onError: (e) => ctx.reportError(e) });
 *   const lines = new Map<string, GlLine>();
 *   ctx.on('frame', (frame) => {
 *     const view = glLineView(ctx);
 *     for (const series of ctx.drawnSeries()) {
 *       if (series.store.kind !== 'columns') continue;
 *       let line = lines.get(series.id);
 *       const sync = frame.syncs.find((entry) => entry.series === series);
 *       if (line === undefined) {
 *         line = renderer.createLine({ label: `series "${series.id}"` });
 *         lines.set(series.id, line);
 *         line.sync(series.store);
 *       } else if (sync !== undefined && sync.store.kind === 'columns') {
 *         line.sync(sync.store, sync.changes);
 *       }
 *       const color = ctx.parseColor(series.color); // parse when the colour changes, not every frame
 *       if (view && series.visible && color) {
 *         line.draw(view, { color, lineWidth: 1, lineType: 'line', stepLocation: 1 });
 *       }
 *     }
 *   });
 *   // On a `removed` data signal, dispose that series' line.
 *   return { dispose: () => renderer.dispose(), hitTest: () => [], legendItems: () => [] };
 * }
 * ```
 */
export interface GlLineRenderer {
  /** Creates an empty line. Upload into it with {@link GlLine.sync}. */
  createLine(options?: GlLineOptions): GlLine;
  /**
   * Deletes the programs and every line's textures, and removes the renderer's restore hook. The
   * renderer and its lines can't be used afterwards. Idempotent.
   */
  dispose(): void;
}

/** The line's texel: x relative to the store's origin, and the y column it draws. */
function lineTexels(gpu: PluginGpu, label: string, yColumn: number): PointTexelFormat {
  return {
    channels: 2,
    fill(target, store, origin, first, count) {
      const y = store.y[yColumn];
      if (y === undefined) {
        throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no y column ${yColumn}.`);
      }
      const { x } = store;
      const last = store.length - 1;
      for (let texel = 0, position = first; texel < count; texel++, position++) {
        const index = position < 0 ? 0 : position > last ? last : position;
        target[texel * 2] = x[index] - origin;
        target[texel * 2 + 1] = y[index];
      }
    },
  };
}

/** What every line of one renderer shares. */
class RendererState {
  readonly gpu: PluginGpu;
  programs: LinePrograms | undefined;
  readonly lines = new Set<GlLineImpl>();
  readonly scratch = new ScratchBuffer();

  constructor(gpu: PluginGpu) {
    this.gpu = gpu;
  }
}

class GlLineImpl implements GlLine {
  readonly #state: RendererState;
  readonly #points: PointSegments;
  #disposed = false;

  constructor(state: RendererState, options: GlLineOptions) {
    this.#state = state;
    const label = options.label ?? 'line';
    const yColumn = options.yColumn ?? 0;
    if (!Number.isInteger(yColumn) || yColumn < 0) {
      throw new ChartGLError('INVALID_DATA', `${state.gpu.label}: ${label}: "yColumn" must be a non-negative integer.`);
    }
    this.#points = new PointSegments(state.gpu, lineTexels(state.gpu, label, yColumn), label, state.scratch);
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

  draw(view: GlLineView, style: GlLineStyle): void {
    const { gpu, programs } = this.#state;
    const points = this.#points;
    const store = points.drawableStore;
    if (this.#disposed || programs === undefined || store === undefined) return;
    if (points.length < 2 && style.lineType !== 'native-point') return;
    const { width, height, xDomain, yDomain } = view;
    const [left, right] = xDomain;
    const [bottom, top] = yDomain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return;

    const scaleX = width / (right - left);
    const scaleY = height / (top - bottom);
    // Half the line width, in x units, so lines crossing the plot edge reach it.
    const margin = style.lineWidth / 2 / scaleX;
    const range = points.visibleRange(store, left - margin, right + margin);
    if (range === undefined) return;
    const { start, end } = range;

    const { gl } = gpu;
    const thick = style.lineType === 'line' || style.lineType === 'step';
    const { program, locations } = thick ? programs.thick : programs.native;
    gl.bindVertexArray(programs.vertexArray);
    program.use();
    gl.uniform2f(locations.uModelScale, scaleX, scaleY);
    // Computed in double precision: x values are relative to the origin, so the sum stays small.
    gl.uniform2f(locations.uModelTranslate, points.origin - (left + right) / 2, -(bottom + top) / 2);
    gl.uniform2f(locations.uProjectionScale, 2 / width, 2 / height);
    const [red, green, blue, alpha] = style.color;
    gl.uniform4f(locations.uColor, red * alpha, green * alpha, blue * alpha, alpha);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);

    if (thick) {
      const thickLocations = programs.thick.locations;
      gl.uniform1i(thickLocations.uLineType, THICK_LINE_TYPE[style.lineType as 'line' | 'step']);
      gl.uniform1f(thickLocations.uLineWidth, style.lineWidth / 2);
      gl.uniform1f(thickLocations.uStepLocation, style.stepLocation);
      // Four vertices per interval. Steps add the half interval before the first point and after
      // the last one: their horizontal runs. Segment s can draw its vertices up to and including
      // the next segment's first two, so the strip's joint triangles span the boundary.
      const lead = style.lineType === 'step' ? 2 : 0;
      points.drawRange(gl.TRIANGLE_STRIP, 4 * start - lead, 4 * end + lead, 4, 2, 3);
    } else {
      const pointSize = style.lineWidth * view.pixelRatio;
      if (style.lineType === 'native-line') {
        gl.lineWidth(pointSize);
        points.drawRange(gl.LINE_STRIP, start, end + 1, 1, 1, 2);
        gl.lineWidth(1);
      } else {
        gl.uniform1f(programs.native.locations.uPointSize, pointSize);
        points.drawRange(gl.POINTS, start, end + 1, 1, 0, 1);
      }
    }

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
    this.#state.lines.delete(this);
  }

  /** Called by the renderer's restore hook: the old textures are gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    this.#points.rebuildAfterRestore();
  }
}

/**
 * Creates a GPU line renderer for one plugin. Call it in `install`, with the plugin's GPU access
 * (`ctx.requestGpu()`), and dispose it in the plugin's `dispose`.
 *
 * The renderer compiles its two programs now, unless the context is lost, and registers a restore
 * hook that rebuilds them and re-uploads every line from its store after a context loss, with no
 * action from the plugin (FEAT-007). Everything it allocates is registered with `gpu`, so it's
 * deleted with the plugin even without {@link GlLineRenderer.dispose}.
 *
 * @throws ChartGLError `WEBGL_ERROR` if a program fails to build (checked with `debugWebGL` on).
 */
export function createGlLineRenderer(gpu: PluginGpu, options: GlLineRendererOptions = {}): GlLineRenderer {
  const state = new RendererState(gpu);
  const lifetime = new AbortController();
  if (!gpu.contextLost) state.programs = createLinePrograms(gpu);

  gpu.onRestore(
    () => {
      state.programs = createLinePrograms(gpu);
      let firstFailure: unknown;
      for (const line of state.lines) {
        try {
          line.rebuildAfterRestore();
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
    createLine(lineOptions: GlLineOptions = {}): GlLine {
      if (disposed) throw new ChartGLError('INVALID_DATA', `${gpu.label}: the line renderer was disposed.`);
      const line = new GlLineImpl(state, lineOptions);
      state.lines.add(line);
      return line;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const line of [...state.lines]) line.dispose();
      if (state.programs !== undefined && !gpu.contextLost) releaseLinePrograms(gpu, state.programs);
      state.programs = undefined;
    },
  };
}

/**
 * The {@link GlLineView} of a Cartesian chart's current frame: the committed x and y domains and
 * the plot area, from a plugin's context. Read it in your `frame` listener.
 *
 * @returns The view, or `undefined` on a polar chart or while the plot area has no size.
 */
export function glLineView(ctx: PluginContext): GlLineView | undefined {
  return cartesianPlotView(ctx);
}
