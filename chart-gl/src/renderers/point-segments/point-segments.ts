// The GPU copy of an ordered columns store that the gl-line, gl-area and gl-rect renderers share,
// extracted from gl-line (FEAT-010) for gl-area (FEAT-017), and reused by gl-rect (FEAT-019) through
// its instanced draw: points in float texture segments, synced from the store's head and tail
// deltas, with the visible index range found by binary search (Architecture §10, §12). gl-point
// (FEAT-023) reuses it for unordered stores, drawing every point (`fullRange`) instead of searching.
// Internal to the renderers: it is not part of the package's public API.
//
// Layout (time-chart's, kept): 256 × 2048 texel segments of 524,288 points. Consecutive segments
// overlap by two points, so a draw split across segments stays continuous. Each texel holds one
// point: x relative to the store's origin first, then the renderer's other values. The positions
// either side of the data repeat the first and last points (padding), so shaders can read one point
// past either end.
import type { Domain, PluginContext, PluginGpu } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { lowerBound } from '../../data/domain-search.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';
import { createTexture2D } from '../../gl/resources.js';

/** Texels per row of a segment texture. */
export const SEGMENT_WIDTH = 256;
/** Rows of a segment texture. */
export const SEGMENT_HEIGHT = 2048;
/** Points one segment texture holds: 524,288. */
export const SEGMENT_CAPACITY = SEGMENT_WIDTH * SEGMENT_HEIGHT;
/**
 * How far apart consecutive segments start, in points. Consecutive segments overlap by two
 * points, so each can draw the joint into the next one.
 */
export const SEGMENT_STRIDE = SEGMENT_CAPACITY - 2;

/** Rows per texSubImage2D call while uploading: bounds the scratch buffer to 256 × 256 texels. */
const ROWS_PER_UPLOAD = 256;

/** What one texel holds, and how it's filled from a store. */
export interface PointTexelFormat {
  /**
   * Floats per texel: 2 for an RG32F texture, 4 for an RGBA32F one, or 1 for an R32F companion
   * that holds one more value per point beside another copy's texels, laid out like them.
   */
  readonly channels: 1 | 2 | 4;
  /**
   * Writes `count` texels into `target`, `channels` floats each: the points at store indices
   * `first` to `first + count - 1`, each index clamped to `[0, store.length - 1]` so the padding
   * repeats the end points. The first float of each texel is `x - origin`, except in a one-channel
   * companion, whose only float is the value it holds.
   *
   * @throws ChartGLError `INVALID_DATA` if the store lacks a column the format reads.
   */
  fill(target: Float32Array, store: ReadonlyColumnsStore, origin: number, first: number, count: number): void;
}

/** A float buffer reused across uploads, shared by every point copy of one renderer. */
export class ScratchBuffer {
  #buffer = new Float32Array(0);

  /** A buffer of at least `length` floats. Its contents are undefined. */
  get(length: number): Float32Array {
    if (this.#buffer.length < length) this.#buffer = new Float32Array(length);
    return this.#buffer;
  }
}

/** The visible points of a draw, as texture positions: `start` and `end` both included. */
export interface PositionRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The plot a renderer draws into: the visible domains and the plot area's size in CSS pixels, plus
 * the pixel ratio. Built by {@link cartesianPlotView}.
 */
export interface CartesianPlotView {
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
}

/**
 * The view of a Cartesian chart's current frame, from a plugin's context: the committed x and y
 * domains, the plot area and the pixel ratio. `undefined` on a polar chart or while the plot area
 * has no size.
 */
export function cartesianPlotView(ctx: PluginContext): CartesianPlotView | undefined {
  const state = ctx.viewport.state;
  if (state.coordinateSystem !== 'cartesian') return undefined;
  const { plotArea, pixelRatio } = ctx.layout;
  if (!(plotArea.width > 0 && plotArea.height > 0)) return undefined;
  return {
    xDomain: state.x.domain,
    yDomain: state.y.domain,
    width: plotArea.width,
    height: plotArea.height,
    pixelRatio,
  };
}

/**
 * One store's points on the GPU. The owning renderer creates one per line or area, passes it the
 * frame's syncs, asks it for the visible range and draws its segments with its own program.
 */
export class PointSegments {
  readonly #gpu: PluginGpu;
  readonly #format: PointTexelFormat;
  readonly #label: string;
  readonly #scratch: ScratchBuffer;
  #store: ReadonlyColumnsStore | undefined;
  /** Segment textures. Segment `s` holds positions `[s * STRIDE, s * STRIDE + CAPACITY)`. */
  #segments: WebGLTexture[] = [];
  /** The position of the store's point 0. At least 1: position `offset - 1` pads the head. */
  #offset = 1;
  #length = 0;
  /** The store origin the uploaded x values are relative to. */
  #origin = 0;
  /** The store's revision at the last upload. */
  #revision = -1;
  /** Uploaded outside the frame's sync, by a restore: the next deltas may already be included. */
  #outOfBand = false;
  #failed = false;
  #disposed = false;

  /**
   * @param label - Names the owner in error messages, such as `series "loss"`. Never data values.
   */
  constructor(gpu: PluginGpu, format: PointTexelFormat, label: string, scratch: ScratchBuffer) {
    this.#gpu = gpu;
    this.#format = format;
    this.#label = label;
    this.#scratch = scratch;
  }

  /** The number of points on the GPU, as of the last sync. */
  get length(): number {
    return this.#length;
  }

  /** Whether the last full upload failed for lack of GPU memory. */
  get failed(): boolean {
    return this.#failed;
  }

  /** The store origin the uploaded x values are relative to. */
  get origin(): number {
    return this.#origin;
  }

  /**
   * The texture position of the store's point 0: point `i` is at position `firstPosition + i`, in
   * segment `floor(position / SEGMENT_STRIDE)`. Changes with prepends and head trims.
   */
  get firstPosition(): number {
    return this.#offset;
  }

  /** The number of segment textures. */
  get segmentCount(): number {
    return this.#segments.length;
  }

  /**
   * Segment `segment`'s texture, such as to bind a companion copy's segment beside this one's, or
   * `undefined` beyond the last segment.
   */
  segmentTexture(segment: number): WebGLTexture | undefined {
    return this.#segments[segment];
  }

  /**
   * The store last synced, when its points on the GPU are current and drawable: `undefined` after
   * dispose, while the context is lost, with nothing uploaded, or when the store changed since the
   * sync (by a hook later in this frame: the next frame re-syncs it).
   */
  get drawableStore(): ReadonlyColumnsStore | undefined {
    const store = this.#store;
    if (this.#disposed || this.#gpu.contextLost || store === undefined || this.#length === 0) return undefined;
    return store.length === this.#length ? store : undefined;
  }

  /**
   * Brings the GPU copy up to date with `store`: with `changes`, uploads only the rows the head and
   * tail deltas touch; without them, with `changes.replaced`, or for another store, uploads all.
   * While the context is lost it only records the store, for {@link PointSegments.rebuildAfterRestore}.
   *
   * @throws ChartGLError `DATA_TOO_LARGE`, naming the label, if the GPU runs out of memory. The
   *   copy is then emptied and {@link PointSegments.failed}.
   */
  sync(store: ReadonlyColumnsStore, changes?: ColumnsPendingChanges): void {
    if (this.#disposed) return;
    const sameStore = store === this.#store;
    this.#store = store;
    if (this.#gpu.contextLost) {
      // The textures died with the context; the restore hook uploads everything again.
      this.#segments = [];
      this.#length = 0;
      return;
    }
    if (!sameStore || changes === undefined || changes.replaced) {
      this.#uploadAll();
      return;
    }
    if (this.#outOfBand) {
      this.#outOfBand = false;
      if (store.revision !== this.#revision) this.#uploadAll();
      return;
    }
    if (this.#failed) return;
    this.#applyDeltas(store, changes);
  }

  /**
   * The positions of the points with x in `[min, max]`, plus one point either side, so a mark
   * crossing the plot edge reaches it. O(log n). `undefined` when no point is in range. Call it
   * only with the store {@link PointSegments.drawableStore} returned.
   */
  visibleRange(store: ReadonlyColumnsStore, min: number, max: number): PositionRange | undefined {
    const length = this.#length;
    const { x } = store;
    if (x[0] > max || x[length - 1] < min) return undefined;
    // The point before the first one inside the domain, and the first one at or after its end.
    const first = Math.max(lowerBound(x, min, 1, length) - 1, 0);
    const last = lowerBound(x, max, first, length - 1);
    return { start: first + this.#offset, end: last + this.#offset };
  }

  /**
   * The positions of every point on the GPU, for marks drawn whatever their x, such as the points
   * of an unordered store, which can't be searched. O(1). `undefined` when there are none. Call it
   * only with a store {@link PointSegments.drawableStore} returned.
   */
  fullRange(): PositionRange | undefined {
    if (this.#length === 0) return undefined;
    return { start: this.#offset, end: this.#offset + this.#length - 1 };
  }

  /**
   * Draws vertices `[from, to)` with `mode`, split across the segments, each bound to
   * `TEXTURE_2D` on the active unit in turn. Vertex `v` belongs to position `floor(v / perPoint)`.
   * Segment s draws its share of them, from its first vertex up to `perPoint` vertices per
   * position past it plus `overlap` more, when at least `minimum` fall in it. Leaves a segment
   * bound.
   */
  drawRange(mode: number, from: number, to: number, perPoint: number, overlap: number, minimum: number): void {
    const { gl } = this.#gpu;
    const perSegment = SEGMENT_STRIDE * perPoint;
    for (let segment = 0; segment < this.#segments.length; segment++) {
      const segmentStart = segment * perSegment;
      const first = Math.max(from, segmentStart);
      const last = Math.min(to, segmentStart + perSegment + overlap);
      if (last - first < minimum) continue;
      gl.bindTexture(gl.TEXTURE_2D, this.#segments[segment]);
      gl.drawArrays(mode, first - segmentStart, last - first);
    }
  }

  /**
   * Draws one instance of `vertices` vertices with `mode` per position in `[start, end]`, both
   * included, split across the segments. Each position is drawn once, from the segment it falls in
   * by stride, never again from the overlap at the end of the segment before. Before each segment's
   * draw, binds the segment to `TEXTURE_2D` on the active unit and sets `firstLocation`, an `int`
   * uniform, to the segment-local position of its first instance: instance `i` reads the texel at
   * that position plus `i`. Leaves a segment bound.
   *
   * `beforeSegment`, when given, runs before each segment's draw with the segment's number, such as
   * to bind a companion texture laid out like the segment on another unit. It must leave the active
   * texture unit as it found it.
   */
  drawInstances(
    mode: number,
    start: number,
    end: number,
    vertices: number,
    firstLocation: WebGLUniformLocation | null,
    beforeSegment?: (segment: number) => void,
  ): void {
    const { gl } = this.#gpu;
    for (let segment = 0; segment < this.#segments.length; segment++) {
      const segmentStart = segment * SEGMENT_STRIDE;
      const first = Math.max(start, segmentStart);
      const last = Math.min(end, segmentStart + SEGMENT_STRIDE - 1);
      if (last < first) continue;
      beforeSegment?.(segment);
      gl.bindTexture(gl.TEXTURE_2D, this.#segments[segment]);
      gl.uniform1i(firstLocation, first - segmentStart);
      gl.drawArraysInstanced(mode, 0, vertices, last - first + 1);
    }
  }

  /** Called by the renderer's restore hook: the old textures are gone with the old context. */
  rebuildAfterRestore(): void {
    if (this.#disposed) return;
    this.#segments = [];
    this.#length = 0;
    const store = this.#store;
    if (store === undefined) return;
    this.#uploadAll();
    // The upload holds the store as it is now. Changes the chart hasn't acknowledged yet still
    // reach the next frame's sync, which must then not apply them a second time.
    const pending = store.pendingChanges;
    this.#outOfBand =
      pending.replaced ||
      pending.addedAtHead > 0 ||
      pending.addedAtTail > 0 ||
      pending.removedFromHead > 0 ||
      pending.removedFromTail > 0;
  }

  /** Deletes the textures. The copy can't be used afterwards. Idempotent. */
  dispose(): void {
    if (this.#disposed) return;
    this.#releaseSegments();
    this.#disposed = true;
    this.#store = undefined;
  }

  /** Uploads the whole store again. */
  #uploadAll(): void {
    this.#releaseSegments();
    this.#failed = false;
    this.#outOfBand = false;
    const store = this.#store;
    if (store === undefined) return;
    this.#origin = store.origin;
    this.#revision = store.revision;
    this.#offset = 1;
    const length = store.length;
    if (length === 0) return;
    try {
      const count = Math.floor((this.#offset + length - 1) / SEGMENT_STRIDE) + 1;
      for (let segment = 0; segment < count; segment++) this.#segments.push(this.#allocateSegment());
      this.#length = length;
      this.#write(this.#offset - 1, this.#offset + length);
    } catch (error) {
      this.#fail(error);
    }
  }

  /** Applies a frame's head and tail deltas: uploads only the rows they touch. */
  #applyDeltas(store: ReadonlyColumnsStore, changes: ColumnsPendingChanges): void {
    const { addedAtHead, addedAtTail, removedFromHead, removedFromTail } = changes;
    const surviving = this.#length - removedFromHead - removedFromTail;
    const length = store.length;
    // Nothing left to anchor the deltas on, or they don't add up: start over.
    if (surviving <= 0 || surviving + addedAtHead + addedAtTail !== length || store.origin !== this.#origin) {
      this.#uploadAll();
      return;
    }
    this.#revision = store.revision;
    if (addedAtHead === 0 && addedAtTail === 0 && removedFromHead === 0 && removedFromTail === 0) return;

    let offset = this.#offset + removedFromHead - addedAtHead;
    const segments = this.#segments;
    const gpu = this.#gpu;
    // Segments the positions [offset - 1, offset + length] need, padding included.
    let firstSegment = Math.floor((offset - 1) / SEGMENT_STRIDE);
    let lastSegment = Math.floor((offset + length - 1) / SEGMENT_STRIDE);
    const fresh: number[] = [];
    try {
      if (firstSegment > 0) {
        for (const texture of segments.splice(0, firstSegment)) gpu.release(texture);
        offset -= firstSegment * SEGMENT_STRIDE;
        lastSegment -= firstSegment;
        firstSegment = 0;
      }
      while (firstSegment < 0) {
        segments.unshift(this.#allocateSegment());
        offset += SEGMENT_STRIDE;
        lastSegment += 1;
        firstSegment += 1;
        for (let index = 0; index < fresh.length; index++) fresh[index] += 1;
        fresh.push(0);
      }
      while (segments.length - 1 > lastSegment) gpu.release(segments.pop()!);
      while (segments.length - 1 < lastSegment) {
        fresh.push(segments.length);
        segments.push(this.#allocateSegment());
      }
      this.#offset = offset;
      this.#length = length;

      // A new segment also needs the two points it shares with each neighbour, which may be points
      // kept from before. Only those: the writes below cover the new points.
      const needed = (from: number, to: number) => {
        const low = Math.max(from, offset - 1);
        const high = Math.min(to, offset + length);
        if (low <= high) this.#write(low, high);
      };
      for (const segment of fresh) {
        const segmentStart = segment * SEGMENT_STRIDE;
        needed(segmentStart, segmentStart + 1);
        needed(segmentStart + SEGMENT_STRIDE, segmentStart + SEGMENT_CAPACITY - 1);
      }
      // Each end's new points with the padding beyond them, or the new padding after a trim.
      if (addedAtHead > 0) this.#write(offset - 1, offset + addedAtHead - 1);
      else if (removedFromHead > 0) this.#write(offset - 1, offset - 1);
      if (addedAtTail > 0) this.#write(offset + length - addedAtTail, offset + length);
      else if (removedFromTail > 0) this.#write(offset + length, offset + length);
    } catch (error) {
      this.#fail(error);
    }
  }

  /**
   * Uploads positions `[from, to]` into every segment holding them, whole rows at a time. Each
   * texel holds the point at its position, clamped to the store's ends.
   */
  #write(from: number, to: number): void {
    const { gl } = this.#gpu;
    const store = this.#store!;
    const { channels } = this.#format;
    const format = channels === 1 ? gl.RED : channels === 2 ? gl.RG : gl.RGBA;
    for (let segment = 0; segment < this.#segments.length; segment++) {
      const segmentStart = segment * SEGMENT_STRIDE;
      const low = Math.max(from, segmentStart);
      const high = Math.min(to, segmentStart + SEGMENT_CAPACITY - 1);
      if (low > high) continue;
      gl.bindTexture(gl.TEXTURE_2D, this.#segments[segment]);
      const lastRow = Math.floor((high - segmentStart) / SEGMENT_WIDTH);
      for (let row = Math.floor((low - segmentStart) / SEGMENT_WIDTH); row <= lastRow; row += ROWS_PER_UPLOAD) {
        const rows = Math.min(ROWS_PER_UPLOAD, lastRow - row + 1);
        const texels = rows * SEGMENT_WIDTH;
        const buffer = this.#scratch.get(texels * channels);
        this.#format.fill(buffer, store, this.#origin, segmentStart + row * SEGMENT_WIDTH - this.#offset, texels);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, SEGMENT_WIDTH, rows, format, gl.FLOAT, buffer.subarray(0, texels * channels));
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  #allocateSegment(): WebGLTexture {
    const gpu = this.#gpu;
    const { channels } = this.#format;
    const internalFormat = channels === 1 ? gpu.gl.R32F : channels === 2 ? gpu.gl.RG32F : gpu.gl.RGBA32F;
    return createTexture2D(gpu, { width: SEGMENT_WIDTH, height: SEGMENT_HEIGHT, internalFormat });
  }

  #releaseSegments(): void {
    const gpu = this.#gpu;
    // A lost context took the textures with it, and forgot their registrations.
    if (!gpu.contextLost) for (const texture of this.#segments) gpu.release(texture);
    this.#segments = [];
    this.#length = 0;
  }

  /** Empties the copy after a failed upload, and throws the failure, naming the label. */
  #fail(error: unknown): never {
    this.#releaseSegments();
    this.#failed = true;
    if (error instanceof ChartGLError && error.code === 'DATA_TOO_LARGE') {
      throw new ChartGLError(
        'DATA_TOO_LARGE',
        `${this.#gpu.label}: ${this.#label}: its points don't fit in GPU memory, so it isn't drawn.`,
        { cause: error },
      );
    }
    throw error;
  }
}
