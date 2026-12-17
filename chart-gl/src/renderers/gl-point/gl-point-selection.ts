// The selection highlight of one point set (FEAT-024, AD-014): which points are selected, as a
// per-point R8 mask texture laid out like the point segments, so the vertex shader reads a point's
// mask texel at the same segment-local position as its data texel. It's the one per-point visual
// state the renderer uploads (Architecture §10's documented exception): 1 byte per point, written
// only when the selection changes, and for appended points only their rows. Positions and
// categories are never uploaded for it. The CPU-side index set is the source of truth: after a
// context restore the textures are rebuilt from it.
import type { PluginGpu } from '../../core/plugin-api.js';
import { createTexture2D } from '../../gl/resources.js';
import {
  SEGMENT_HEIGHT,
  SEGMENT_STRIDE,
  SEGMENT_WIDTH,
  type PointSegments,
} from '../point-segments/point-segments.js';
import { DATA_UNIT, SELECTION_UNIT } from './gl-point-programs.js';

/** No selection: every point is drawn normally. */
export const SELECTION_OFF = 0;
/** The mask texture says which points are selected: texel 0 dims a point. */
export const SELECTION_MASKED = 1;
/** A selection without any of this set's points: every point is dimmed, no texture needed. */
export const SELECTION_ALL_DIMMED = 2;

/** Rows per texSubImage2D call: bounds the scratch buffer to 64 KiB. */
const ROWS_PER_UPLOAD = 256;
/** A selected point's mask texel. */
const SELECTED = 255;

/** Whether `indices` is strictly ascending. O(k). */
function isAscendingUnique(indices: Uint32Array): boolean {
  for (let index = 1; index < indices.length; index++) if (indices[index] <= indices[index - 1]) return false;
  return true;
}

/** A sorted copy of `indices` without repeats. */
function ascendingUnique(indices: Uint32Array): Uint32Array {
  const sorted = indices.slice().sort();
  let written = 0;
  for (let index = 0; index < sorted.length; index++) {
    if (written === 0 || sorted[index] !== sorted[written - 1]) sorted[written++] = sorted[index];
  }
  return sorted.slice(0, written);
}

/** The first position in ascending `indices` holding a value of at least `value`. */
function lowerBound(indices: Uint32Array, value: number): number {
  let low = 0;
  let high = indices.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (indices[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * One point set's selection and its mask textures, one 256 × 2048 R8 texture per point segment.
 * Owned by a `GlPoints`, which calls {@link SelectionMask.prepare} before drawing.
 */
export class SelectionMask {
  readonly #gpu: PluginGpu;
  /** The array last passed to `set`, compared by identity so re-setting it costs nothing. */
  #source: Uint32Array | null = null;
  /** The selection, ascending and unique. */
  #indices: Uint32Array | null = null;
  #textures: WebGLTexture[] = [];
  /** Whether each texture may hold a selected texel; a texture that can't needs no clearing. */
  #written: boolean[] = [];
  /** The layout the textures were written for. */
  #offset = -1;
  #length = 0;
  /** The selection changed since the textures were written. */
  #dirty = false;
  /** Writing the textures failed for this selection: draw without the highlight until it changes. */
  #failed = false;
  #scratch: Uint8Array | undefined;

  constructor(gpu: PluginGpu) {
    this.#gpu = gpu;
  }

  /**
   * Sets the selected indices, or `null` for none. The textures are written at the next
   * {@link SelectionMask.prepare}. Indices that aren't ascending and unique are sorted into a copy.
   */
  set(indices: Uint32Array | null): void {
    if (indices === this.#source) return;
    this.#source = indices;
    this.#indices = indices === null || isAscendingUnique(indices) ? indices : ascendingUnique(indices);
    this.#dirty = true;
    this.#failed = false;
  }

  /**
   * Brings the textures up to date with the selection and the points' layout, and says how to
   * draw: {@link SELECTION_OFF}, {@link SELECTION_MASKED} or {@link SELECTION_ALL_DIMMED}. Writes
   * nothing when neither changed. Call it with the context live.
   *
   * @throws ChartGLError `DATA_TOO_LARGE` if the GPU has no memory for a texture. The highlight is
   *   then dropped until the selection changes.
   */
  prepare(points: PointSegments): number {
    const indices = this.#indices;
    if (indices === null || this.#failed) {
      if (this.#textures.length > 0) this.#releaseTextures();
      return SELECTION_OFF;
    }
    if (indices.length === 0) {
      if (this.#textures.length > 0) this.#releaseTextures();
      return SELECTION_ALL_DIMMED;
    }
    const segments = points.segmentCount;
    if (segments === 0) return SELECTION_OFF;
    const offset = points.firstPosition;
    const length = points.length;
    try {
      if (this.#dirty || offset !== this.#offset || this.#textures.length === 0 || this.#textures.length > segments) {
        this.#rewrite(indices, segments, offset, length);
      } else if (length !== this.#length || this.#textures.length !== segments) {
        // Points appended or trimmed at the tail: only appended points' rows need writing.
        this.#allocate(segments);
        if (length > this.#length) this.#writePositions(indices, offset, offset + this.#length, offset + length - 1);
        this.#length = length;
      }
    } catch (error) {
      this.#releaseTextures();
      this.#failed = true;
      throw error;
    }
    return SELECTION_MASKED;
  }

  /** Binds segment `segment`'s mask to its unit, then makes the data unit active again. */
  bind(segment: number): void {
    const { gl } = this.#gpu;
    gl.activeTexture(gl.TEXTURE0 + SELECTION_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.#textures[segment] ?? null);
    gl.activeTexture(gl.TEXTURE0 + DATA_UNIT);
  }

  /** Called by the renderer's restore hook: the textures died with the context; the next draw rewrites them. */
  forgetTextures(): void {
    this.#textures = [];
    this.#written = [];
    this.#offset = -1;
    this.#dirty = true;
  }

  /** Deletes the textures and forgets the selection. */
  dispose(): void {
    this.#releaseTextures();
    this.#source = null;
    this.#indices = null;
    this.#scratch = undefined;
  }

  /** Writes every segment that holds, or may still hold, a selected texel. */
  #rewrite(indices: Uint32Array, segments: number, offset: number, length: number): void {
    this.#allocate(segments);
    this.#offset = offset;
    this.#length = length;
    this.#dirty = false;
    for (let segment = 0; segment < segments; segment++) {
      const first = segment * SEGMENT_STRIDE - offset;
      const last = first + SEGMENT_STRIDE - 1;
      const start = lowerBound(indices, Math.max(first, 0));
      const holds = start < indices.length && indices[start] <= last;
      if (!holds && !this.#written[segment]) continue;
      this.#written[segment] = this.#writeRows(indices, offset, segment, 0, SEGMENT_HEIGHT - 1);
    }
  }

  /** Writes the rows holding positions `[from, to]`, in every segment they fall in. */
  #writePositions(indices: Uint32Array, offset: number, from: number, to: number): void {
    for (let segment = Math.floor(from / SEGMENT_STRIDE); segment <= Math.floor(to / SEGMENT_STRIDE); segment++) {
      const base = segment * SEGMENT_STRIDE;
      const low = Math.max(from, base) - base;
      const high = Math.min(to, base + SEGMENT_STRIDE - 1) - base;
      if (low > high || segment >= this.#textures.length) continue;
      const wrote = this.#writeRows(
        indices,
        offset,
        segment,
        Math.floor(low / SEGMENT_WIDTH),
        Math.floor(high / SEGMENT_WIDTH),
      );
      this.#written[segment] ||= wrote;
    }
  }

  /**
   * Writes rows `[firstRow, lastRow]` of one segment's mask from the selection: 255 for a selected
   * point, 0 for anything else.
   *
   * @returns Whether any texel written is selected.
   */
  #writeRows(indices: Uint32Array, offset: number, segment: number, firstRow: number, lastRow: number): boolean {
    const { gl } = this.#gpu;
    gl.activeTexture(gl.TEXTURE0 + SELECTION_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.#textures[segment]);
    const scratch = (this.#scratch ??= new Uint8Array(ROWS_PER_UPLOAD * SEGMENT_WIDTH));
    const base = segment * SEGMENT_STRIDE;
    let any = false;
    for (let row = firstRow; row <= lastRow; row += ROWS_PER_UPLOAD) {
      const rows = Math.min(ROWS_PER_UPLOAD, lastRow - row + 1);
      const texels = rows * SEGMENT_WIDTH;
      scratch.fill(0, 0, texels);
      // Store indices whose positions fall in these rows.
      const firstPosition = base + row * SEGMENT_WIDTH;
      for (let at = lowerBound(indices, Math.max(firstPosition - offset, 0)); at < indices.length; at++) {
        const texel = indices[at] + offset - firstPosition;
        if (texel >= texels) break;
        scratch[texel] = SELECTED;
        any = true;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, SEGMENT_WIDTH, rows, gl.RED, gl.UNSIGNED_BYTE, scratch.subarray(0, texels));
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    return any;
  }

  /** One texture per segment: extra ones deleted, missing ones allocated, all zero (unselected). */
  #allocate(segments: number): void {
    const gpu = this.#gpu;
    while (this.#textures.length > segments) {
      gpu.release(this.#textures.pop()!);
      this.#written.pop();
    }
    while (this.#textures.length < segments) {
      // WebGL zero-fills new texture storage: every point starts unselected.
      this.#textures.push(createTexture2D(gpu, { width: SEGMENT_WIDTH, height: SEGMENT_HEIGHT, internalFormat: gpu.gl.R8 }));
      this.#written.push(false);
    }
  }

  #releaseTextures(): void {
    const gpu = this.#gpu;
    if (!gpu.contextLost) for (const texture of this.#textures) gpu.release(texture);
    this.#textures = [];
    this.#written = [];
    this.#offset = -1;
    this.#length = 0;
    this.#dirty = true;
  }
}
