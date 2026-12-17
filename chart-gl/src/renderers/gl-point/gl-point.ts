// The GPU point renderer (FEAT-023, Architecture §8 and §12): one filled disc per point of a columns
// store, in any order, drawn with instancing so the draw-call count doesn't grow with the data. The
// points live in the texture segments shared with gl-line, gl-area and gl-rect
// (renderers/point-segments), synced from the store's head and tail deltas, so appending k points
// uploads k texels. Colour comes from one colour per draw, a palette lookup texture by category, or
// a colormap lookup texture by colour value, and a point set can hold both columns and switch
// between them per draw (FEAT-025); size from one size per draw or a linear map of a size
// column; per-category visibility from a category mask texture. Changing any of these never
// re-uploads data (Architecture §10). A selection (FEAT-024) dims the points it doesn't hold, through
// a per-point R8 mask laid out like the segments (gl-point-selection.ts, AD-014). Building block for chart types: `tsnePlot` (charts/tsne-plot)
// is the first user; the design-space chart (FEAT-025) and the PCA visualization (FEAT-026) build on
// it.
import type { ColorLut, Domain, PluginContext, PluginGpu, Rgba } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createTexture2D } from '../../gl/resources.js';
import {
  cartesianPlotView,
  PointSegments,
  ScratchBuffer,
  type PointTexelFormat,
} from '../point-segments/point-segments.js';
import {
  CATEGORY_MASK_UNIT,
  COLOR_LUT_UNIT,
  createPointProgram,
  DATA_UNIT,
  EXTRA_UNIT,
  releasePointProgram,
  SELECTION_UNIT,
  type PointProgram,
} from './gl-point-programs.js';
import { SELECTION_MASKED, SELECTION_OFF, SelectionMask } from './gl-point-selection.js';

/** The default {@link GlPointStyle.dimOpacity}: the theme's default `--chartgl-dim-opacity`. */
const DEFAULT_DIM_OPACITY = 0.15;

/**
 * Which per-point column colours a {@link GlPoints}:
 * - `'category'`: the store's `category` column, an index into a palette lookup texture
 *   ({@link GlPointStyle.palette}), whose colours repeat for categories beyond its width. A
 *   {@link GlCategoryMask} can hide categories.
 * - `'color'`: the store's `color` column, a value mapped through {@link GlPointStyle.colorDomain}
 *   onto a colormap lookup texture ({@link GlPointStyle.colormap}).
 */
export type GlPointColorColumn = 'category' | 'color';

/** Options for {@link GlPointRenderer.createPoints}. */
export interface GlPointOptions {
  /**
   * Names the points in error messages, after the plugin, such as `series "embedding"`. Never put
   * data values in it.
   *
   * @defaultValue `'points'`.
   */
  readonly label?: string;
  /**
   * The `y` column holding each point's y.
   *
   * @defaultValue `0`, the first `y` column.
   */
  readonly yColumn?: number;
  /**
   * The per-point column the points are coloured by. See {@link GlPointColorColumn}. Without one,
   * every point of a draw has {@link GlPointStyle.color}.
   *
   * @defaultValue `undefined`: one colour per draw, and no colour column uploaded.
   */
  readonly colorColumn?: GlPointColorColumn;
  /**
   * Every per-point column the points can be coloured by, such as `['color', 'category']` for a
   * chart that switches between colouring by a metric and by category. Each is uploaded once, and
   * {@link GlPointStyle.colorBy} picks the one a draw uses, so switching uploads nothing. With
   * {@link GlPointOptions.colorColumn} too, that column comes first. Repeats are ignored.
   *
   * The first column is held in the points' texels. A second one is held in a companion R32F
   * texture laid out like them: 4 more bytes per point (2 MiB per segment).
   *
   * @defaultValue `undefined`: only {@link GlPointOptions.colorColumn}, if given.
   */
  readonly colorColumns?: readonly GlPointColorColumn[];
  /**
   * Whether the store's `size` column sizes the points, through {@link GlPointStyle.sizeDomain} and
   * {@link GlPointStyle.sizeRange}. Without it, every point of a draw is
   * {@link GlPointStyle.size} across.
   *
   * @defaultValue `false`: one size per draw, and no size column uploaded.
   */
  readonly sizeColumn?: boolean;
}

/**
 * How a {@link GlPoints} is drawn. Changing any of it never re-uploads data: it's uniforms and
 * lookup textures.
 */
export interface GlPointStyle {
  /**
   * Red, green, blue and alpha, each from 0 to 1, not premultiplied: what
   * `PluginContext.parseColor` returns. The colour of every point without a colour column, or when
   * the colour column's lookup texture isn't given.
   */
  readonly color: Rgba;
  /**
   * Which of the point set's colour columns ({@link GlPointOptions.colorColumn} and
   * {@link GlPointOptions.colorColumns}) colours this draw: `'category'` through
   * {@link GlPointStyle.palette}, `'color'` through {@link GlPointStyle.colormap}, or `null` for
   * {@link GlPointStyle.color} on every point. A column the point set doesn't hold colours nothing:
   * every point then takes {@link GlPointStyle.color}. Changing it uploads nothing.
   *
   * @defaultValue `undefined`: the point set's first colour column, or {@link GlPointStyle.color}
   *   without one.
   */
  readonly colorBy?: GlPointColorColumn | null;
  /**
   * Every point's diameter in CSS pixels, without a size column. Points are drawn at least one
   * device pixel across.
   */
  readonly size: number;
  /**
   * Multiplies every point's alpha, from 0 to 1.
   *
   * @defaultValue `1`.
   */
  readonly opacity?: number;
  /**
   * When colouring by `'category'`: the palette, such as `ctx.requestPaletteLut()`. Category `i` takes
   * texel `i % palette.size`, so colours repeat beyond the palette's width.
   *
   * @defaultValue `undefined`: every point takes {@link GlPointStyle.color}.
   */
  readonly palette?: ColorLut;
  /**
   * When colouring by `'category'`: which categories are hidden. Hidden categories' points are
   * dropped on the GPU; nothing is uploaded but the mask's few bytes.
   *
   * @defaultValue `undefined`: every category is shown.
   */
  readonly categoryMask?: GlCategoryMask;
  /**
   * When colouring by `'color'`: the colormap, such as `ctx.requestColormapLut()`.
   *
   * @defaultValue `undefined`: every point takes {@link GlPointStyle.color}.
   */
  readonly colormap?: ColorLut;
  /**
   * When colouring by `'color'`: the colour values mapped to the colormap's two ends, `[start, end]`.
   * Values beyond it take the end colours. `start` may exceed `end`, which reverses the colormap.
   * When `start` equals `end`, every value takes the colormap's middle colour, as a d3 linear scale
   * maps a zero-width domain to the middle of its range.
   *
   * @defaultValue `[0, 1]`.
   */
  readonly colorDomain?: Domain;
  /**
   * For `sizeColumn: true`: the size values mapped to the ends of {@link GlPointStyle.sizeRange},
   * `[start, end]`. Values beyond it take the end sizes. When `start` equals `end`, every point
   * takes the size halfway through the range.
   *
   * @defaultValue `[0, 1]`.
   */
  readonly sizeDomain?: Domain;
  /**
   * For `sizeColumn: true`: the diameters in CSS pixels the ends of
   * {@link GlPointStyle.sizeDomain} map to, linearly in between.
   *
   * @defaultValue `[size, size]`: every point {@link GlPointStyle.size} across.
   */
  readonly sizeRange?: readonly [number, number];
  /**
   * While a selection is set ({@link GlPoints.setSelection}), what the alpha of the points it
   * doesn't hold is multiplied by, from 0 to 1. Pass the selection's style, or the theme's
   * `dimOpacity` (`--chartgl-dim-opacity`).
   *
   * @defaultValue `0.15`, the theme's default.
   */
  readonly dimOpacity?: number;
}

/**
 * Where a {@link GlPoints} is drawn: the visible domains, the plot area's size and the pixel ratio.
 * {@link glPointView} builds it from a plugin's context. A `GlLineView` is one too.
 */
export interface GlPointView {
  /** The visible x domain, `[left, right]`, with `left < right`. */
  readonly xDomain: Domain;
  /** The visible y domain, `[bottom, top]`, with `bottom < top`. */
  readonly yDomain: Domain;
  /** The plot area's width in CSS pixels. Nothing is drawn while it's 0. */
  readonly width: number;
  /** The plot area's height in CSS pixels. Nothing is drawn while it's 0. */
  readonly height: number;
  /** Device pixels per CSS pixel: the smallest point is one device pixel across. */
  readonly pixelRatio: number;
}

/**
 * The points of one columns store: the GPU copy of its `x`, one `y` column and the columns that
 * colour and size them, from {@link GlPointRenderer.createPoints}.
 *
 * Its textures are caches of the store (Architecture §10), in the same 256 × 2048 segments of
 * 524,288 points as `GlLine`: RG32F (about 4 MiB per segment, 8 bytes per point) without colour or
 * size columns, RGBA32F (about 8 MiB per segment) with either, plus an R32F companion (about 2 MiB
 * per segment) with a second colour column. Even a short store holds one segment.
 */
export interface GlPoints {
  /** The number of points on the GPU, as of the last {@link GlPoints.sync}. */
  readonly length: number;
  /**
   * Whether the last full upload failed for lack of GPU memory. The points then hold nothing and
   * draw nothing, ignore head and tail deltas, and try again at the next full sync.
   */
  readonly failed: boolean;
  /**
   * Brings the GPU copy up to date with `store`. Call it in your `frame` listener, before drawing,
   * whenever the frame's `syncs` list the series, with that entry's `changes`: appends, prepends
   * and trims then upload only the affected rows, O(k) for k points. Without `changes`, with
   * `changes.replaced`, or with a store other than the last one synced, the whole store is
   * uploaded. The store's points may be in any order.
   *
   * `x` is uploaded relative to `store.origin`, so large values keep their precision (Architecture
   * §10). A point whose `x` or `y` is `NaN` or ±Infinity isn't drawn. Nor is a point whose `color`
   * or `size` value isn't finite, in a draw that colours or sizes it by that value: coloured by
   * another column, or by {@link GlPointStyle.color}, it's drawn. Category indices are exact up to
   * 2²⁴ (16,777,216).
   *
   * While the context is lost this only records the store: the renderer re-uploads every point set
   * in full when the context is restored.
   *
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the points, if the GPU runs out of memory for
   *   their textures. `INVALID_DATA` if the store lacks a column they read. Either way they're then
   *   emptied and {@link GlPoints.failed}.
   */
  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void;
  /**
   * Draws every point, as a disc centred on it: one instanced draw call per texture segment. Points
   * outside the view are clipped by the GPU. Call it in your `frame` listener. GL state the renderer
   * changes is restored afterwards.
   *
   * Draws nothing while the context is lost, when the points are {@link GlPoints.failed}, or when
   * there are none.
   *
   * @throws ChartGLError `DATA_TOO_LARGE` if `style.categoryMask` hides a category beyond the GPU's
   *   maximum texture width.
   */
  draw(view: GlPointView, style: GlPointStyle): void;
  /**
   * Shows a selection (FEAT-024): from the next draw, points whose index isn't in `indices` are
   * dimmed by {@link GlPointStyle.dimOpacity}, and selected points keep their normal appearance. An
   * empty array dims every point; `null` shows every point normally again.
   *
   * The selection is a per-point R8 mask, 1 byte per point in the segments' layout, uploaded at the
   * next draw only when `indices` is a different array or the points' layout changed: about 512 KiB
   * per 524,288 points, written in full when the selection changes, and only the appended rows
   * when points are appended (AD-014). Positions and categories are never uploaded again. Pass the
   * same array again to keep the selection at no cost. After a context restore the mask is rebuilt
   * from `indices`.
   *
   * @param indices - Store indices, ascending and without repeats, each below the store's length.
   *   Indices that aren't ascending are sorted into a copy. Don't change the array afterwards: set a
   *   new one. Indices refer to the store as it is at the next draw, so after a head trim or a
   *   prepend, set the shifted indices.
   */
  setSelection(indices: Uint32Array | null): void;
  /** Deletes the textures. The points can't be used afterwards. Idempotent. */
  dispose(): void;
}

/**
 * Which categories a point set's draw hides, from {@link GlPointRenderer.createCategoryMask}: a
 * small R8 texture with one texel per category up to the highest hidden one, uploaded at the next
 * draw after a change. Every category is shown until {@link GlCategoryMask.setVisible} hides it.
 * One mask can serve every point set of the renderer, so a legend toggle hides a category across
 * every series. Its state is CPU-side and survives a context loss: the texture is rebuilt from it.
 */
export interface GlCategoryMask {
  /** Whether the category is shown. */
  isVisible(category: number): boolean;
  /**
   * Shows or hides one category.
   *
   * @throws ChartGLError `INVALID_DATA` if `category` isn't a non-negative integer.
   */
  setVisible(category: number, visible: boolean): void;
  /** Shows every category. */
  showAll(): void;
  /** The hidden categories, ascending. */
  hiddenCategories(): readonly number[];
  /** Deletes the texture. The mask can't be used afterwards. Idempotent. */
  dispose(): void;
}

/** Options for {@link createGlPointRenderer}. */
export interface GlPointRendererOptions {
  /**
   * Receives the failures of the re-upload that follows a context restore, one per point set, such
   * as `DATA_TOO_LARGE`. Pass the plugin's `ctx.reportError`.
   *
   * @defaultValue `undefined`: the restore hook throws the first failure after re-uploading every
   *   other point set, and the chart reports it as the plugin's.
   */
  readonly onError?: (error: ChartGLError) => void;
}

/**
 * The GPU point renderer: the building block `tsnePlot` draws with, for custom chart types that draw
 * one disc per point of a columns store, such as scatter plots and embeddings, without
 * reimplementing the GPU path (Architecture §9, Surface). From {@link createGlPointRenderer}. Affine
 * (linear and time) scales only (AD-006).
 *
 * @example
 * ```ts
 * install(ctx) {
 *   const gpu = ctx.requestGpu();
 *   const renderer = createGlPointRenderer(gpu, { onError: (e) => ctx.reportError(e) });
 *   const palette = ctx.requestPaletteLut(); // follows the theme's palette
 *   const mask = renderer.createCategoryMask();
 *   const clouds = new Map<string, GlPoints>();
 *   ctx.on('frame', (frame) => {
 *     const view = glPointView(ctx);
 *     for (const series of ctx.drawnSeries()) {
 *       if (series.store.kind !== 'columns') continue;
 *       let points = clouds.get(series.id);
 *       const sync = frame.syncs.find((entry) => entry.series === series);
 *       if (points === undefined) {
 *         points = renderer.createPoints({ label: `series "${series.id}"`, colorColumn: 'category' });
 *         clouds.set(series.id, points);
 *         points.sync(series.store);
 *       } else if (sync !== undefined && sync.store.kind === 'columns') {
 *         points.sync(sync.store, sync.changes);
 *       }
 *       const color = ctx.parseColor(series.color); // parse when the colour changes, not every frame
 *       if (view && series.visible && color) points.draw(view, { color, size: 3, palette, categoryMask: mask });
 *     }
 *   });
 *   // On a `removed` data signal, dispose that series' points.
 *   return { dispose: () => renderer.dispose(), hitTest: () => [], legendItems: () => [] };
 * }
 * ```
 */
export interface GlPointRenderer {
  /**
   * Creates an empty point set. Upload into it with {@link GlPoints.sync}.
   *
   * @throws ChartGLError `INVALID_DATA` if `yColumn` isn't a non-negative integer, `colorColumn`
   *   isn't `'category'`, `'color'` or `undefined`, `colorColumns` isn't an array of those two, or
   *   the renderer was disposed.
   */
  createPoints(options?: GlPointOptions): GlPoints;
  /**
   * Creates a category mask with every category shown. See {@link GlCategoryMask}.
   *
   * @throws ChartGLError `INVALID_DATA` if the renderer was disposed.
   */
  createCategoryMask(): GlCategoryMask;
  /**
   * Deletes the program, every point set's textures and every mask's texture, and removes the
   * renderer's restore hook. The renderer and what it made can't be used afterwards. Idempotent.
   */
  dispose(): void;
}

/**
 * What a point that mustn't be drawn holds in x and y: the shader draws no point beyond the largest
 * finite Float32.
 */
const UNDRAWN = Infinity;

/** A value as a point's texel holds it: itself when finite, else {@link UNDRAWN}, which the shader tests for. */
function texelValue(value: number): number {
  return value - value === 0 ? value : UNDRAWN;
}

/** The store's column `column`, or an `INVALID_DATA` naming the points. */
function readColorColumn(
  gpu: PluginGpu,
  label: string,
  store: ReadonlyColumnsStore,
  column: GlPointColorColumn,
): ArrayLike<number> {
  const values = column === 'category' ? store.category : store.color;
  if (values === undefined) {
    throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no column "${column}".`);
  }
  return values;
}

/**
 * The companion texel of a point set with a second colour column: that column's value alone, laid
 * out like the points' texels.
 */
function companionTexels(gpu: PluginGpu, label: string, column: GlPointColorColumn): PointTexelFormat {
  return {
    channels: 1,
    fill(target, store, _origin, first, count) {
      const source = readColorColumn(gpu, label, store, column);
      const last = store.length - 1;
      for (let texel = 0, position = first; texel < count; texel++, position++) {
        const index = position < 0 ? 0 : position > last ? last : position;
        target[texel] = texelValue(source[index]);
      }
    },
  };
}

/** The point's texel: x and y, plus the colour source and the size value when either is a column. */
function pointTexels(
  gpu: PluginGpu,
  label: string,
  yColumn: number,
  colorColumn: GlPointColorColumn | undefined,
  sizeColumn: boolean,
): PointTexelFormat {
  const readY = (store: ReadonlyColumnsStore): Float32Array => {
    const values = store.y[yColumn];
    if (values === undefined) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no column y[${yColumn}].`);
    }
    return values;
  };
  if (colorColumn === undefined && !sizeColumn) {
    return {
      channels: 2,
      fill(target, store, origin, first, count) {
        const y = readY(store);
        const { x } = store;
        const last = store.length - 1;
        for (let texel = 0, position = first; texel < count; texel++, position++) {
          const index = position < 0 ? 0 : position > last ? last : position;
          const px = x[index] - origin;
          const py = y[index];
          const drawn = px - px === 0 && py - py === 0;
          target[texel * 2] = drawn ? px : UNDRAWN;
          target[texel * 2 + 1] = drawn ? py : UNDRAWN;
        }
      },
    };
  }
  return {
    channels: 4,
    fill(target, store, origin, first, count) {
      const y = readY(store);
      const source = colorColumn === undefined ? undefined : readColorColumn(gpu, label, store, colorColumn);
      const sizes = sizeColumn ? store.size : undefined;
      if (sizeColumn && sizes === undefined) {
        throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: the store has no column "size".`);
      }
      const { x } = store;
      const last = store.length - 1;
      for (let texel = 0, position = first; texel < count; texel++, position++) {
        const index = position < 0 ? 0 : position > last ? last : position;
        const at = texel * 4;
        const px = x[index] - origin;
        const py = y[index];
        const drawn = px - px === 0 && py - py === 0;
        target[at] = drawn ? px : UNDRAWN;
        target[at + 1] = drawn ? py : UNDRAWN;
        // A non-finite colour or size value hides the point only in draws that use it.
        target[at + 2] = source === undefined ? 0 : texelValue(source[index]);
        target[at + 3] = sizes === undefined ? 0 : texelValue(sizes[index]);
      }
    },
  };
}

/** What every point set and mask of one renderer shares. */
class RendererState {
  readonly gpu: PluginGpu;
  program: PointProgram | undefined;
  readonly sets = new Set<GlPointsImpl>();
  readonly masks = new Set<GlCategoryMaskImpl>();
  readonly scratch = new ScratchBuffer();

  constructor(gpu: PluginGpu) {
    this.gpu = gpu;
  }
}

class GlCategoryMaskImpl implements GlCategoryMask {
  readonly #state: RendererState;
  readonly #hidden = new Set<number>();
  #texture: WebGLTexture | undefined;
  /** The texture's width: categories at or beyond it are shown. 0 without a texture. */
  #size = 0;
  #dirty = false;
  #disposed = false;

  constructor(state: RendererState) {
    this.#state = state;
  }

  isVisible(category: number): boolean {
    return !this.#hidden.has(category);
  }

  setVisible(category: number, visible: boolean): void {
    if (!(Number.isInteger(category) && category >= 0)) {
      throw new ChartGLError('INVALID_DATA', `${this.#state.gpu.label}: a category must be a non-negative integer.`);
    }
    if (visible === !this.#hidden.has(category)) return;
    if (visible) this.#hidden.delete(category);
    else this.#hidden.add(category);
    this.#dirty = true;
  }

  showAll(): void {
    if (this.#hidden.size === 0) return;
    this.#hidden.clear();
    this.#dirty = true;
  }

  hiddenCategories(): readonly number[] {
    return [...this.#hidden].sort((a, b) => a - b);
  }

  /**
   * Uploads the mask if it changed and binds it to its unit. Returns its width: 0 when nothing is
   * hidden, which shows every category without a texture.
   */
  bind(): number {
    const { gpu } = this.#state;
    const { gl } = gpu;
    if (this.#disposed) return 0;
    if (this.#dirty || (this.#texture === undefined && this.#hidden.size > 0)) this.#rebuild();
    gl.activeTexture(gl.TEXTURE0 + CATEGORY_MASK_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.#texture ?? null);
    return this.#texture === undefined ? 0 : this.#size;
  }

  /** Called by the renderer's restore hook: the old texture is gone with the old context. */
  forgetTexture(): void {
    this.#texture = undefined;
    this.#size = 0;
    this.#dirty = true;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#release();
    this.#state.masks.delete(this);
  }

  #release(): void {
    const { gpu } = this.#state;
    if (this.#texture !== undefined && !gpu.contextLost) gpu.release(this.#texture);
    this.#texture = undefined;
    this.#size = 0;
  }

  #rebuild(): void {
    this.#dirty = false;
    if (this.#hidden.size === 0) {
      this.#release();
      return;
    }
    let highest = 0;
    for (const category of this.#hidden) if (category > highest) highest = category;
    // A power of two, at least 4, so rows need no unpack alignment and toggles rarely resize it.
    let size = 4;
    while (size <= highest) size *= 2;
    const { gpu } = this.#state;
    const { gl } = gpu;
    const bytes = new Uint8Array(size).fill(255);
    for (const category of this.#hidden) bytes[category] = 0;
    gl.activeTexture(gl.TEXTURE0 + CATEGORY_MASK_UNIT);
    // Allocated before the old one is released, so a failure keeps the old mask.
    const texture = createTexture2D(gpu, { width: size, height: 1, internalFormat: gl.R8 });
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, 1, gl.RED, gl.UNSIGNED_BYTE, bytes);
    this.#release();
    this.#texture = texture;
    this.#size = size;
  }
}

class GlPointsImpl implements GlPoints {
  readonly #state: RendererState;
  readonly #points: PointSegments;
  /** The second colour column's values, laid out like {@link GlPointsImpl.#points}, when there is one. */
  readonly #companion: PointSegments | undefined;
  /** The colour columns held: the first in the points' texels, the second in the companion. */
  readonly #colorColumns: readonly GlPointColorColumn[];
  readonly #sizeColumn: boolean;
  readonly #selection: SelectionMask;
  #disposed = false;

  constructor(state: RendererState, options: GlPointOptions) {
    this.#state = state;
    const { gpu } = state;
    this.#selection = new SelectionMask(gpu);
    const label = options.label ?? 'points';
    const yColumn = options.yColumn ?? 0;
    const { colorColumn, colorColumns } = options;
    if (!(Number.isInteger(yColumn) && yColumn >= 0)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "yColumn" must be a non-negative integer.`);
    }
    const isColorColumn = (value: unknown): value is GlPointColorColumn => value === 'category' || value === 'color';
    if (colorColumn !== undefined && !isColorColumn(colorColumn)) {
      throw new ChartGLError('INVALID_DATA', `${gpu.label}: ${label}: "colorColumn" must be "category" or "color".`);
    }
    if (colorColumns !== undefined && !(Array.isArray(colorColumns) && colorColumns.every(isColorColumn))) {
      throw new ChartGLError(
        'INVALID_DATA',
        `${gpu.label}: ${label}: "colorColumns" must be an array of "category" and "color".`,
      );
    }
    const columns: GlPointColorColumn[] = colorColumn === undefined ? [] : [colorColumn];
    for (const column of colorColumns ?? []) if (!columns.includes(column)) columns.push(column);
    this.#colorColumns = columns;
    this.#sizeColumn = options.sizeColumn === true;
    this.#points = new PointSegments(
      gpu,
      pointTexels(gpu, label, yColumn, columns[0], this.#sizeColumn),
      label,
      state.scratch,
    );
    this.#companion =
      columns.length > 1 ? new PointSegments(gpu, companionTexels(gpu, label, columns[1]), label, state.scratch) : undefined;
  }

  get length(): number {
    return this.#points.length;
  }

  get failed(): boolean {
    return this.#points.failed || this.#companion?.failed === true;
  }

  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void {
    if (this.#disposed) return;
    const companion = this.#companion;
    if (companion === undefined) {
      this.#points.sync(store, changes);
      return;
    }
    // Both copies take the same calls, so they keep the same layout; the first failure is thrown
    // once both have synced.
    let failure: unknown;
    for (const copy of [this.#points, companion]) {
      try {
        copy.sync(store, changes);
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
  }

  draw(view: GlPointView, style: GlPointStyle): void {
    const { gpu, program } = this.#state;
    const points = this.#points;
    const store = points.drawableStore;
    if (this.#disposed || program === undefined || store === undefined) return;
    const companion = this.#companion;
    // A companion that failed, or lags its points, holds no usable colours: draw nothing.
    if (companion !== undefined && (companion.failed || companion.drawableStore !== store)) return;
    const { width, height, xDomain, yDomain, pixelRatio } = view;
    const [left, right] = xDomain;
    const [bottom, top] = yDomain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return;
    const opacity = style.opacity ?? 1;
    if (!(opacity > 0) || !(style.size >= 0)) return;
    const range = points.fullRange();
    if (range === undefined) return;

    // The selection mask first: writing it changes texture bindings. A failure draws without the
    // highlight, and is thrown once the points are drawn.
    let selectionMode = SELECTION_OFF;
    let selectionFailure: unknown;
    try {
      selectionMode = this.#selection.prepare(points);
    } catch (error) {
      selectionFailure = error;
    }

    const { gl } = gpu;
    const { locations } = program;
    const pixel = 1 / (pixelRatio > 0 ? pixelRatio : 1);
    gl.bindVertexArray(program.vertexArray);
    program.program.use();
    gl.uniform2f(locations.uModelScale, width / (right - left), height / (top - bottom));
    // Computed in double precision: x values are relative to the origin, so the sum stays small.
    gl.uniform2f(locations.uModelTranslate, points.origin - (left + right) / 2, -(bottom + top) / 2);
    gl.uniform2f(locations.uProjectionScale, 2 / width, 2 / height);
    gl.uniform1f(locations.uPixel, pixel);
    gl.uniform1f(locations.uOpacity, Math.min(opacity, 1));
    const [red, green, blue, alpha] = style.color;
    gl.uniform4f(locations.uColor, red, green, blue, alpha);
    gl.uniform1f(locations.uSize, style.size);

    // The colour: a lookup texture on its unit, read at one of the colour columns, or the uniform
    // colour.
    const colorBy = style.colorBy === undefined ? this.#colorColumns[0] : style.colorBy;
    const source = colorBy === null || colorBy === undefined ? -1 : this.#colorColumns.indexOf(colorBy);
    let colorMode = 0;
    let lut: ColorLut | undefined;
    if (source >= 0 && colorBy === 'category' && style.palette?.texture) {
      colorMode = 1;
      lut = style.palette;
    } else if (source >= 0 && colorBy === 'color' && style.colormap?.texture) {
      colorMode = 2;
      lut = style.colormap;
    }
    const readsCompanion = colorMode !== 0 && source === 1;
    gl.uniform1i(locations.uColorMode, colorMode);
    gl.uniform1i(locations.uColorSource, readsCompanion ? 1 : 0);
    gl.uniform1i(locations.uLutSize, Math.max(lut?.size ?? 1, 1));
    const [colorStart, colorEnd] = style.colorDomain ?? [0, 1];
    // A zero-width domain maps every value to the middle of the colormap.
    if (colorEnd !== colorStart) gl.uniform3f(locations.uColorMap, colorStart, 1 / (colorEnd - colorStart), 0);
    else gl.uniform3f(locations.uColorMap, colorStart, 0, 0.5);
    gl.activeTexture(gl.TEXTURE0 + COLOR_LUT_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, lut?.texture ?? null);
    // The mask applies to categories only.
    let maskSize = 0;
    if (colorMode === 1 && style.categoryMask instanceof GlCategoryMaskImpl) {
      maskSize = style.categoryMask.bind();
    } else {
      gl.activeTexture(gl.TEXTURE0 + CATEGORY_MASK_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.uniform1i(locations.uMaskSize, maskSize);

    // The size: one per draw, or the size column mapped linearly.
    const sizeMode = this.#sizeColumn ? 1 : 0;
    const [sizeStart, sizeEnd] = style.sizeDomain ?? [0, 1];
    const [smallest, largest] = style.sizeRange ?? [style.size, style.size];
    gl.uniform1i(locations.uSizeMode, sizeMode);
    if (sizeEnd !== sizeStart) {
      gl.uniform4f(locations.uSizeMap, sizeStart, 1 / (sizeEnd - sizeStart), smallest, largest);
    } else {
      // A zero-width domain gives every point the size halfway through the range.
      const middle = (smallest + largest) / 2;
      gl.uniform4f(locations.uSizeMap, sizeStart, 0, middle, middle);
    }

    // The selection: which points the mask dims, or all of them.
    const dimOpacity = style.dimOpacity ?? DEFAULT_DIM_OPACITY;
    gl.uniform1i(locations.uSelectionMode, selectionMode);
    gl.uniform1f(locations.uDimOpacity, dimOpacity >= 0 ? Math.min(dimOpacity, 1) : 0);
    gl.activeTexture(gl.TEXTURE0 + SELECTION_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + EXTRA_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0 + DATA_UNIT);
    const selection = this.#selection;
    const masked = selectionMode === SELECTION_MASKED;
    // Textures laid out like the data segment, bound beside it for each segment's draw.
    const bindCompanion = (segment: number): void => {
      gl.activeTexture(gl.TEXTURE0 + EXTRA_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, companion?.segmentTexture(segment) ?? null);
      gl.activeTexture(gl.TEXTURE0 + DATA_UNIT);
    };
    let beforeSegment: ((segment: number) => void) | undefined;
    if (masked && readsCompanion) {
      beforeSegment = (segment) => {
        selection.bind(segment);
        bindCompanion(segment);
      };
    } else if (masked) {
      beforeSegment = (segment) => selection.bind(segment);
    } else if (readsCompanion) {
      beforeSegment = bindCompanion;
    }
    points.drawInstances(gl.TRIANGLE_STRIP, range.start, range.end, 4, locations.uFirst, beforeSegment);

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + COLOR_LUT_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + CATEGORY_MASK_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + SELECTION_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + EXTRA_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.useProgram(null);
    gl.bindVertexArray(null);
    if (selectionFailure !== undefined) throw selectionFailure;
  }

  setSelection(indices: Uint32Array | null): void {
    if (this.#disposed) return;
    this.#selection.set(indices);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#points.dispose();
    this.#companion?.dispose();
    this.#selection.dispose();
    this.#state.sets.delete(this);
  }

  /** Called by the renderer's restore hook: the old textures are gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    this.#selection.forgetTextures();
    let failure: unknown;
    for (const copy of [this.#points, this.#companion]) {
      try {
        copy?.rebuildAfterRestore();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
  }
}

/**
 * Creates a GPU point renderer for one plugin. Call it in `install`, with the plugin's GPU access
 * (`ctx.requestGpu()`), and dispose it in the plugin's `dispose`.
 *
 * The renderer compiles its program now, unless the context is lost, and registers a restore hook
 * that rebuilds it, re-uploads every point set from its store and rebuilds every category mask from
 * its state after a context loss, and every point set's selection mask from its selection at the
 * next draw, with no action from the plugin (FEAT-007, FEAT-024). Everything it allocates
 * is registered with `gpu`, so it's deleted with the plugin even without
 * {@link GlPointRenderer.dispose}. Lookup textures passed in a style belong to whoever requested
 * them.
 *
 * @throws ChartGLError `WEBGL_ERROR` if the program fails to build (checked with `debugWebGL` on).
 */
export function createGlPointRenderer(gpu: PluginGpu, options: GlPointRendererOptions = {}): GlPointRenderer {
  const state = new RendererState(gpu);
  const lifetime = new AbortController();
  if (!gpu.contextLost) state.program = createPointProgram(gpu);

  gpu.onRestore(
    () => {
      state.program = createPointProgram(gpu);
      for (const mask of state.masks) mask.forgetTexture();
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
  const assertLive = () => {
    if (disposed) throw new ChartGLError('INVALID_DATA', `${gpu.label}: the point renderer was disposed.`);
  };
  return {
    createPoints(pointOptions: GlPointOptions = {}): GlPoints {
      assertLive();
      const set = new GlPointsImpl(state, pointOptions);
      state.sets.add(set);
      return set;
    },
    createCategoryMask(): GlCategoryMask {
      assertLive();
      const mask = new GlCategoryMaskImpl(state);
      state.masks.add(mask);
      return mask;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      for (const set of [...state.sets]) set.dispose();
      for (const mask of [...state.masks]) mask.dispose();
      if (state.program !== undefined && !gpu.contextLost) releasePointProgram(gpu, state.program);
      state.program = undefined;
    },
  };
}

/**
 * The {@link GlPointView} of a Cartesian chart's current frame: the committed x and y domains, the
 * plot area and the pixel ratio, from a plugin's context. Read it in your `frame` listener.
 *
 * @returns The view, or `undefined` on a polar chart or while the plot area has no size.
 */
export function glPointView(ctx: PluginContext): GlPointView | undefined {
  return cartesianPlotView(ctx);
}
