// The GPU heatmap renderer (FEAT-027, Architecture §8 and §12): a matrix store drawn as a grid of
// cells, each coloured by its value through a colormap lookup texture. The matrix is uploaded once
// as an R32F texture and drawn with one quad per matrix, so neither memory nor draw calls grow with
// a JS object per cell. The colormap, the value domain, the row origin and the opacity are
// uniforms and a lookup texture: changing them never re-uploads the matrix (Architecture §10).
// Building block for chart types: `attentionHeatmap` (charts/attention-heatmap) is the first user.
// New code: time-chart has no heatmap.
import type { ColorLut, Domain, PluginContext, PluginGpu } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyMatrixStore } from '../../data/matrix-store.js';
import { createTexture2D } from '../../gl/resources.js';
import { cartesianPlotView } from '../point-segments/point-segments.js';
import {
  COLORMAP_UNIT,
  createHeatmapProgram,
  MATRIX_UNIT,
  releaseHeatmapProgram,
  type HeatmapProgram,
} from './gl-heatmap-programs.js';

/**
 * Where a heatmap's row 0 is drawn:
 * - `'top'`: at the top, as a printed matrix reads. Row `r` is centred on `y = -r`;
 * - `'bottom'`: at the bottom, as Cartesian y grows. Row `r` is centred on `y = r`.
 *
 * Column `c` is centred on `x = c` either way.
 */
export type GlHeatmapRowOrigin = 'top' | 'bottom';

/**
 * Where a {@link GlHeatmap} is drawn: the visible domains, the plot area's size and the pixel
 * ratio. The renderer draws into the GPU viewport the chart sets before plugins draw, the plot area,
 * so the domains map onto it edge to edge. {@link glHeatmapView} builds it from a plugin's context.
 */
export interface GlHeatmapView {
  /** The visible x domain, `[left, right]`, with `left < right`. */
  readonly xDomain: Domain;
  /** The visible y domain, `[bottom, top]`, with `bottom < top`. */
  readonly yDomain: Domain;
  /** The plot area's width in CSS pixels. Nothing is drawn while it's 0. */
  readonly width: number;
  /** The plot area's height in CSS pixels. Nothing is drawn while it's 0. */
  readonly height: number;
  /** Device pixels per CSS pixel. */
  readonly pixelRatio: number;
}

/**
 * How a {@link GlHeatmap} is drawn. Changing any of it never re-uploads the matrix.
 */
export interface GlHeatmapStyle {
  /**
   * The colormap cells take their colour from, such as `ctx.requestColormapLut()`. Read with
   * linear filtering across its texels. Nothing is drawn while its texture is `null`.
   */
  readonly colormap: ColorLut;
  /**
   * The values mapped onto the colormap's two ends, `[start, end]`: `start` takes the first texel's
   * colour and `end` the last's. Values beyond either end take that end's colour. `start` may
   * exceed `end`, which reverses the colormap. When they're equal, every cell takes the colormap's
   * middle colour.
   */
  readonly domain: Domain;
  /**
   * Where row 0 is drawn. See {@link GlHeatmapRowOrigin}.
   *
   * @defaultValue `'top'`.
   */
  readonly rowOrigin?: GlHeatmapRowOrigin;
  /**
   * Multiplies every cell's alpha, from 0 (invisible) to 1.
   *
   * @defaultValue `1`.
   */
  readonly opacity?: number;
}

/** Options for {@link GlHeatmapRenderer.createHeatmap}. */
export interface GlHeatmapOptions {
  /**
   * Names the heatmap in error messages, after the plugin, such as `series "attention"`. Never put
   * data values or labels in it.
   *
   * @defaultValue `'heatmap'`.
   */
  readonly label?: string;
}

/**
 * The cells of one matrix store: the GPU copy of its values, from
 * {@link GlHeatmapRenderer.createHeatmap}.
 *
 * Its texture is a cache of the store (Architecture §10): one R32F texel per cell, `columns` texels
 * wide and `rows` high, 4 bytes per cell, so 64 MiB for 4096 × 4096. Labels stay in the store.
 */
export interface GlHeatmap {
  /** The number of rows on the GPU, as of the last {@link GlHeatmap.sync}. 0 when empty or failed. */
  readonly rows: number;
  /** The number of columns on the GPU, as of the last {@link GlHeatmap.sync}. 0 when empty or failed. */
  readonly columns: number;
  /**
   * Whether the last upload was rejected: the matrix was larger than the GPU's maximum texture size,
   * or the GPU ran out of memory. The heatmap then holds and draws nothing until a store or a
   * revision that fits is synced.
   */
  readonly failed: boolean;
  /**
   * Brings the GPU copy up to date with `store`: uploads the whole matrix when the store, or its
   * revision, differs from the last one synced, and does nothing otherwise, so calling it every
   * frame costs nothing. A matrix of the same shape as the one on the GPU is written into the
   * existing texture; another shape replaces the texture. A 0-row or 0-column matrix holds nothing.
   *
   * The matrix's shape is checked against the GPU's maximum texture size **before** anything is
   * allocated (Architecture §11).
   *
   * While the context is lost this only records the store: the renderer uploads every heatmap
   * again from its store's current contents when the context is restored.
   *
   * @returns Whether the matrix was uploaded.
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the heatmap, if the matrix has more rows or
   *   columns than the GPU's maximum texture size, or the GPU runs out of memory for it. The
   *   heatmap is then emptied and {@link GlHeatmap.failed}, and the same revision isn't retried.
   */
  sync(store: ReadonlyMatrixStore): boolean;
  /**
   * Draws the cells in `view`, with one draw call. Call it in your `frame` listener. GL state the
   * renderer changes is restored afterwards.
   *
   * Cells whose value is `NaN`, `Infinity` or `-Infinity`, such as masked positions, aren't drawn.
   * Draws nothing while the context is lost, when the heatmap is empty or {@link GlHeatmap.failed},
   * or while the colormap has no texture.
   */
  draw(view: GlHeatmapView, style: GlHeatmapStyle): void;
  /** Deletes the texture. The heatmap can't be used afterwards. Idempotent. */
  dispose(): void;
}

/** Options for {@link createGlHeatmapRenderer}. */
export interface GlHeatmapRendererOptions {
  /**
   * Receives the failures of the re-upload that follows a context restore, one per heatmap, such
   * as `DATA_TOO_LARGE`. Pass the plugin's `ctx.reportError`.
   *
   * @defaultValue `undefined`: the restore hook throws the first failure after re-uploading every
   *   other heatmap, and the chart reports it as the plugin's.
   */
  readonly onError?: (error: ChartGLError) => void;
}

/**
 * The GPU heatmap renderer: the building block `attentionHeatmap` draws with, for custom chart types
 * that draw a matrix as a grid of coloured cells without reimplementing the GPU path (Architecture
 * §9, Surface). From {@link createGlHeatmapRenderer}. Affine (linear and index) scales only
 * (AD-006).
 *
 * Cell (r, c) of a matrix store covers x from `c - 0.5` to `c + 0.5`, and the same band around
 * row r's position on y: `-r` with row 0 at the top, `r` with row 0 at the bottom (see
 * {@link GlHeatmapRowOrigin}). Put both axes in `index` scale mode, and find the cell under the
 * pointer by rounding its data-space position, as `attentionHeatmap`'s `hitTest` does.
 *
 * @example
 * ```ts
 * install(ctx) {
 *   const gpu = ctx.requestGpu();
 *   const renderer = createGlHeatmapRenderer(gpu, { onError: (e) => ctx.reportError(e) });
 *   const colormap = ctx.requestColormapLut('magma');
 *   const heatmaps = new Map<string, GlHeatmap>();
 *   ctx.viewport.setScaleType('x', 'index');
 *   ctx.viewport.setScaleType('y', 'index');
 *   ctx.on('frame', () => {
 *     const view = glHeatmapView(ctx);
 *     for (const series of ctx.drawnSeries()) {
 *       if (series.store.kind !== 'matrix') continue;
 *       let heatmap = heatmaps.get(series.id);
 *       if (heatmap === undefined) {
 *         heatmap = renderer.createHeatmap({ label: `series "${series.id}"` });
 *         heatmaps.set(series.id, heatmap);
 *       }
 *       try {
 *         heatmap.sync(series.store); // uploads only when the matrix changed
 *       } catch (error) {
 *         ctx.reportError(error); // DATA_TOO_LARGE: the heatmap stays empty
 *       }
 *       if (view && series.visible) heatmap.draw(view, { colormap, domain: [0, 1] });
 *     }
 *   });
 *   // On a `removed` data signal, dispose that series' heatmap.
 *   return {
 *     dispose: () => {
 *       renderer.dispose();
 *       colormap.release();
 *     },
 *     hitTest: () => [],
 *     legendItems: () => [],
 *   };
 * }
 * ```
 */
export interface GlHeatmapRenderer {
  /**
   * Creates an empty heatmap. Upload into it with {@link GlHeatmap.sync}.
   *
   * @throws ChartGLError `INVALID_DATA` if the renderer was disposed.
   */
  createHeatmap(options?: GlHeatmapOptions): GlHeatmap;
  /**
   * Deletes the program and every heatmap's texture, and removes the renderer's restore hook. The
   * renderer and its heatmaps can't be used afterwards. Idempotent.
   */
  dispose(): void;
}

/**
 * The row centred on y position `position`, for a row origin: `-position` with row 0 at the top,
 * `position` at the bottom. See {@link GlHeatmapRowOrigin}.
 */
export function heatmapRowAt(position: number, origin: GlHeatmapRowOrigin): number {
  // `0 - position`, not `-position`, so row 0 is +0 rather than -0.
  return origin === 'top' ? 0 - position : position;
}

/**
 * The data-space rectangle a `rows` × `columns` matrix covers: every cell's band, from half a unit
 * before the first row and column to half a unit after the last.
 *
 * @returns `undefined` for a matrix with no cell.
 */
export function heatmapBounds(
  rows: number,
  columns: number,
  origin: GlHeatmapRowOrigin,
): { readonly x: Domain; readonly y: Domain } | undefined {
  if (!(rows > 0 && columns > 0)) return undefined;
  const y: Domain = origin === 'top' ? [0.5 - rows, 0.5] : [-0.5, rows - 0.5];
  return { x: [-0.5, columns - 0.5], y };
}

/** Whether a `rows` × `columns` matrix fits in one texture on this GPU. */
export function fitsHeatmapTexture(gpu: PluginGpu, rows: number, columns: number): boolean {
  const { maxTextureSize } = gpu.limits;
  return rows <= maxTextureSize && columns <= maxTextureSize;
}

/** What every heatmap of one renderer shares. */
class RendererState {
  readonly gpu: PluginGpu;
  program: HeatmapProgram | undefined;
  readonly heatmaps = new Set<GlHeatmapImpl>();

  constructor(gpu: PluginGpu) {
    this.gpu = gpu;
  }
}

class GlHeatmapImpl implements GlHeatmap {
  readonly #state: RendererState;
  readonly #label: string;
  #texture: WebGLTexture | undefined;
  #rows = 0;
  #columns = 0;
  #failed = false;
  /** The store last synced, and its revision then. */
  #store: ReadonlyMatrixStore | undefined;
  #revision = -1;
  #disposed = false;

  constructor(state: RendererState, options: GlHeatmapOptions) {
    this.#state = state;
    this.#label = options.label ?? 'heatmap';
  }

  get rows(): number {
    return this.#rows;
  }

  get columns(): number {
    return this.#columns;
  }

  get failed(): boolean {
    return this.#failed;
  }

  sync(store: ReadonlyMatrixStore): boolean {
    if (this.#disposed) return false;
    if (store === this.#store && store.revision === this.#revision) return false;
    this.#store = store;
    this.#revision = store.revision;
    if (this.#state.gpu.contextLost) return false;
    this.#upload(store);
    return true;
  }

  draw(view: GlHeatmapView, style: GlHeatmapStyle): void {
    const { gpu, program } = this.#state;
    const texture = this.#texture;
    const lut = style.colormap.texture;
    if (this.#disposed || program === undefined || texture === undefined || lut === null) return;
    const { width, height, xDomain, yDomain } = view;
    const [left, right] = xDomain;
    const [bottom, top] = yDomain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return;
    const opacity = style.opacity ?? 1;
    if (!(opacity > 0)) return;
    const [start, end] = style.domain;
    if (!(Number.isFinite(start) && Number.isFinite(end))) return;
    const origin = style.rowOrigin ?? 'top';
    const bounds = heatmapBounds(this.#rows, this.#columns, origin);
    if (bounds === undefined) return;

    // Only the part of the matrix in view is covered, so off-screen cells cost no fragments.
    const quadLeft = Math.max(bounds.x[0], left);
    const quadRight = Math.min(bounds.x[1], right);
    const quadBottom = Math.max(bounds.y[0], bottom);
    const quadTop = Math.min(bounds.y[1], top);
    if (!(quadRight > quadLeft && quadTop > quadBottom)) return;

    const { gl } = gpu;
    const { locations } = program;
    gl.bindVertexArray(program.vertexArray);
    program.program.use();
    gl.uniform4f(locations.uBounds, quadLeft, quadBottom, quadRight, quadTop);
    gl.uniform4f(locations.uView, left, bottom, 2 / (right - left), 2 / (top - bottom));
    gl.uniform2i(locations.uSize, this.#columns, this.#rows);
    gl.uniform1f(locations.uRowSign, origin === 'top' ? -1 : 1);
    // A zero-width domain maps every value to the middle of the colormap.
    if (end !== start) gl.uniform3f(locations.uValueMap, start, 1 / (end - start), 0);
    else gl.uniform3f(locations.uValueMap, start, 0, 0.5);
    gl.uniform1f(locations.uLutSize, Math.max(style.colormap.size, 1));
    gl.uniform1f(locations.uOpacity, Math.min(opacity, 1));
    gl.activeTexture(gl.TEXTURE0 + COLORMAP_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, lut);
    gl.activeTexture(gl.TEXTURE0 + MATRIX_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + COLORMAP_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.useProgram(null);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#releaseTexture();
    this.#store = undefined;
    this.#state.heatmaps.delete(this);
  }

  /** Called by the renderer's restore hook: the old texture is gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    // Forgotten, not deleted: a context loss already dropped it and its registration.
    this.#texture = undefined;
    this.#rows = 0;
    this.#columns = 0;
    const store = this.#store;
    if (store === undefined) return;
    this.#revision = store.revision;
    this.#upload(store);
  }

  #releaseTexture(): void {
    if (this.#texture !== undefined) this.#state.gpu.release(this.#texture);
    this.#texture = undefined;
    this.#rows = 0;
    this.#columns = 0;
  }

  /** Uploads the whole matrix, checking its shape before allocating. */
  #upload(store: ReadonlyMatrixStore): void {
    const { gpu } = this.#state;
    const { gl } = gpu;
    const { rows, columns, values } = store;
    this.#failed = false;
    if (rows === 0 || columns === 0) {
      this.#releaseTexture();
      return;
    }
    if (!fitsHeatmapTexture(gpu, rows, columns)) {
      this.#releaseTexture();
      this.#failed = true;
      const max = gpu.limits.maxTextureSize;
      throw new ChartGLError(
        'DATA_TOO_LARGE',
        `${gpu.label}: ${this.#label}: the ${rows} × ${columns} matrix exceeds the GPU's maximum texture size of ${max} rows or columns; it isn't drawn.`,
      );
    }
    if (this.#texture === undefined || rows !== this.#rows || columns !== this.#columns) {
      // Released before allocating the new one, so the two never hold GPU memory together.
      this.#releaseTexture();
      try {
        this.#texture = createTexture2D(gpu, { width: columns, height: rows, internalFormat: gl.R32F });
      } catch (error) {
        this.#failed = true;
        if (error instanceof ChartGLError && error.code === 'DATA_TOO_LARGE') {
          throw new ChartGLError(
            'DATA_TOO_LARGE',
            `${gpu.label}: ${this.#label}: the GPU ran out of memory for the ${rows} × ${columns} matrix; it isn't drawn.`,
            { cause: error },
          );
        }
        throw error;
      }
      this.#rows = rows;
      this.#columns = columns;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    }
    // Row-major values are texture rows in order: cell (r, c) lands on texel (c, r).
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, columns, rows, gl.RED, gl.FLOAT, values);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}

/**
 * Creates a GPU heatmap renderer for one plugin. Call it in `install`, with the plugin's GPU access
 * (`ctx.requestGpu()`), and dispose it in the plugin's `dispose`.
 *
 * The renderer compiles its program now, unless the context is lost, and registers a restore hook
 * that rebuilds it and re-uploads every heatmap from its store after a context loss, with no action
 * from the plugin (FEAT-007). Everything it allocates is registered with `gpu`, so it's deleted with
 * the plugin even without {@link GlHeatmapRenderer.dispose}.
 *
 * @throws ChartGLError `WEBGL_ERROR` if the program fails to build (checked with `debugWebGL` on).
 */
export function createGlHeatmapRenderer(gpu: PluginGpu, options: GlHeatmapRendererOptions = {}): GlHeatmapRenderer {
  const state = new RendererState(gpu);
  const lifetime = new AbortController();
  if (!gpu.contextLost) state.program = createHeatmapProgram(gpu);

  gpu.onRestore(
    () => {
      state.program = createHeatmapProgram(gpu);
      let firstFailure: unknown;
      for (const heatmap of state.heatmaps) {
        try {
          heatmap.rebuildAfterRestore();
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
    createHeatmap(heatmapOptions: GlHeatmapOptions = {}): GlHeatmap {
      if (disposed) throw new ChartGLError('INVALID_DATA', `${gpu.label}: the heatmap renderer was disposed.`);
      const heatmap = new GlHeatmapImpl(state, heatmapOptions);
      state.heatmaps.add(heatmap);
      return heatmap;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const heatmap of [...state.heatmaps]) heatmap.dispose();
      if (state.program !== undefined && !gpu.contextLost) releaseHeatmapProgram(gpu, state.program);
      state.program = undefined;
    },
  };
}

/**
 * The {@link GlHeatmapView} of a Cartesian chart's current frame: the committed x and y domains, the
 * plot area and the pixel ratio, from a plugin's context. Read it in your `frame` listener.
 *
 * @returns The view, or `undefined` on a polar chart or while the plot area has no size.
 */
export function glHeatmapView(ctx: PluginContext): GlHeatmapView | undefined {
  return cartesianPlotView(ctx);
}
