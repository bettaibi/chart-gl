import {
  createColumnsStore,
  observeColumnsChanges,
  type ColumnsChangeObserver,
  type ColumnsInput,
  type ColumnsStore,
} from '../data/columns-store.js';
import { isNumericArray } from '../data/numeric-array.js';
import { invalidData } from '../data/validation.js';
import { BinCodes } from './bin-codes.js';
import { binCount, binIndex, layoutBins, sameLayout, sturges, type BinLayout, type ThresholdRule } from './bin-layout.js';
import type { DerivedColumnsStore } from './derived-columns-store.js';
import { readColumn, resolveStoreColumn, type ResolvedColumn, type StoreColumn } from './store-column.js';

/**
 * Options for {@link createBinTransform} and {@link BinTransform.setOptions}. Binning follows
 * d3-array's `bin()`: thresholds partition a domain, each bin includes its lower edge and excludes
 * its upper edge except the last bin, which includes both, and values outside the domain are not
 * counted.
 *
 * Give at most one of `count` and `thresholds`. With neither, the threshold count comes from
 * Sturges' rule over the number of finite values, d3-array's default.
 */
export interface BinOptions {
  /**
   * The approximate number of bins. As in d3-array, the thresholds are rounded to nice values
   * (multiples of 1, 2 or 5 times a power of ten), so the actual number of bins can differ. A
   * positive integer, at most 1,000,000.
   *
   * @defaultValue Sturges' rule: ⌈log₂ n⌉ + 1 for n finite values.
   */
  readonly count?: number;
  /**
   * Explicit thresholds: the edges between bins, finite and strictly ascending. Thresholds at or
   * below the domain's lower bound, or above its upper bound, are dropped, as in d3-array. The
   * array is copied, so later changes to it have no effect.
   *
   * @defaultValue derived from `count`.
   */
  readonly thresholds?: ArrayLike<number>;
  /**
   * The domain `[min, max]`: finite, with `min ≤ max`. Values outside it are not counted.
   *
   * @defaultValue the extent of the finite values, extended to nice values when the thresholds
   *   come from a count, exactly as d3-array does.
   */
  readonly domain?: readonly [number, number];
}

/**
 * Bins one column of a columns store into a histogram. Create one with {@link createBinTransform}.
 *
 * The output is a {@link DerivedColumnsStore} with one point per bin, in ascending order: `x` is
 * the bin's lower edge, `y[0]` its count and `y[1]` its width (upper edge minus lower edge). The
 * upper edge of bin `i` is the lower edge of bin `i + 1`, and the last bin ends at the domain's
 * upper bound; {@link BinTransform.upperEdge} gives it exactly. Counts and widths are Float32,
 * ready for the GPU: a count is exact up to 2²⁴ (16,777,216). {@link BinTransform.count} gives
 * the exact count.
 *
 * **Non-finite values** (`NaN`, `±Infinity`) are never counted, and an automatic domain is the
 * extent of the finite values only. d3-array ignores `NaN` too, but takes `±Infinity` into the
 * extent and into Sturges' count.
 *
 * **When bins are recomputed.** Only when the input's revision or the options change: never on
 * zoom or pan, since the transform knows nothing of the viewport. With an explicit domain and
 * either explicit thresholds or a count, the bins are fixed, so appended values add to the counts
 * at O(k) for k values, and trimmed values are subtracted at O(k). Otherwise any change can move
 * the domain and thresholds, so every value is binned again, at O(n). Whenever the bins or
 * counts change, the output reports a full replacement: bins are few, so consumers re-upload the
 * bin store rather than the values.
 */
export interface BinTransform {
  /** Always `'bin'`. */
  readonly kind: 'bin';
  /**
   * The bins, as of the last {@link BinTransform.update}. The same store for the transform's
   * lifetime.
   */
  readonly output: DerivedColumnsStore;
  /** The revision of the input store the output was computed from. */
  readonly inputRevision: number;
  /**
   * Whether the bins are fixed, so appends and trims update counts incrementally: true with an
   * explicit domain and either explicit thresholds or a count.
   */
  readonly incremental: boolean;
  /**
   * The domain the bins cover, from the first bin's lower edge to the last bin's upper edge: the
   * explicit domain, or the data extent made nice. `undefined` while there are no bins.
   */
  readonly domain: readonly [number, number] | undefined;
  /**
   * Brings the output up to date with the input store and options, and returns it. When neither
   * has changed since the last update, it returns the output as it is, without any work.
   *
   * After {@link BinTransform.dispose}, returns the empty output and does nothing.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if the store no longer has the binned column. The
   *   output is then unchanged.
   */
  update(): DerivedColumnsStore;
  /**
   * Replaces the options. Omitted options take their defaults. The next
   * {@link BinTransform.update} re-bins every value if the options differ from the current ones.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` for invalid options. The options are then
   *   unchanged.
   */
  setOptions(options?: BinOptions): void;
  /**
   * The lower edge of bin `bin`, which the bin includes.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `bin` is not a bin index.
   */
  lowerEdge(bin: number): number;
  /**
   * The upper edge of bin `bin`, exact: the bin excludes it, except the last bin, which includes it.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `bin` is not a bin index.
   */
  upperEdge(bin: number): number;
  /**
   * The exact number of values in bin `bin`.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if `bin` is not a bin index.
   */
  count(bin: number): number;
  /**
   * Stops observing the input store, releases the reference to it, and empties the output. The
   * output store reports the emptying as a full replacement. Idempotent.
   */
  dispose(): void;
}

const SUBJECT = 'bin transform';

/** The largest {@link BinOptions.count}: it sizes the thresholds array, so it's capped before allocating. */
export const MAX_BIN_COUNT = 1_000_000;

interface ResolvedBinOptions {
  readonly count: number | undefined;
  readonly thresholds: Float64Array | undefined;
  readonly domain: readonly [number, number] | undefined;
}

/** The output columns with no bins. */
const emptyBins = (): ColumnsInput => ({ x: new Float64Array(0), y: [new Float32Array(0), new Float32Array(0)] });

function resolveOptions(options: BinOptions | undefined, subject = SUBJECT): ResolvedBinOptions {
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    throw invalidData(subject, 'the options must be an object.');
  }
  const { count, thresholds, domain } = options ?? {};
  if (count !== undefined && thresholds !== undefined) {
    throw invalidData(subject, 'give either a bin count or explicit thresholds, not both.');
  }
  if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= MAX_BIN_COUNT)) {
    throw invalidData(subject, `the bin count must be an integer from 1 to ${MAX_BIN_COUNT}.`);
  }

  let resolvedThresholds: Float64Array | undefined;
  if (thresholds !== undefined) {
    if (!isNumericArray(thresholds)) {
      throw invalidData(subject, 'the thresholds must be an array of numbers.');
    }
    resolvedThresholds = Float64Array.from(thresholds);
    for (let index = 0; index < resolvedThresholds.length; index++) {
      const threshold = resolvedThresholds[index];
      if (!Number.isFinite(threshold) || (index > 0 && !(threshold > resolvedThresholds[index - 1]))) {
        throw invalidData(
          subject,
          `the thresholds must be finite and strictly ascending; the one at index ${index} is not.`,
        );
      }
    }
  }

  let resolvedDomain: readonly [number, number] | undefined;
  if (domain !== undefined) {
    if (!isNumericArray(domain) || domain.length !== 2) {
      throw invalidData(subject, 'the domain must be a pair [min, max].');
    }
    const [min, max] = domain;
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
      throw invalidData(subject, 'the domain must be finite, with its minimum at or below its maximum.');
    }
    resolvedDomain = Object.freeze([min, max] as const);
  }
  return { count, thresholds: resolvedThresholds, domain: resolvedDomain };
}

/**
 * Checks bin options exactly as {@link createBinTransform} and {@link BinTransform.setOptions} do,
 * without a transform, so a chart type can reject invalid options when it's installed or updated,
 * before it has any data to bin. Internal to the package: not exported from its entry point.
 *
 * @param subject - Names the caller in error messages, such as `plugin "histogram"`.
 * @throws {@link ChartGLError} `INVALID_DATA` for the options {@link createBinTransform} rejects.
 */
export function checkBinOptions(options: BinOptions | undefined, subject: string): void {
  resolveOptions(options, subject);
}

function sameOptions(a: ResolvedBinOptions, b: ResolvedBinOptions): boolean {
  if (a.count !== b.count || a.domain?.[0] !== b.domain?.[0] || a.domain?.[1] !== b.domain?.[1]) return false;
  if (a.thresholds === undefined || b.thresholds === undefined) return a.thresholds === b.thresholds;
  if (a.thresholds.length !== b.thresholds.length) return false;
  for (let index = 0; index < a.thresholds.length; index++) {
    if (a.thresholds[index] !== b.thresholds[index]) return false;
  }
  return true;
}

/** The bins of fixed options, which don't depend on the data. `undefined` unless fixed. */
function fixedLayout(options: ResolvedBinOptions): BinLayout | undefined {
  const { domain, thresholds, count } = options;
  if (domain === undefined) return undefined;
  const rule = thresholds ?? count;
  return rule === undefined ? undefined : layoutBins(domain[0], domain[1], rule, false);
}

/** The finite extent and number of finite values of `values`, in one pass. */
function finiteSummary(values: ArrayLike<number>): { min: number; max: number; count: number } {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!Number.isFinite(value)) continue;
    count++;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max, count };
}

class BinTransformImpl implements BinTransform {
  readonly kind = 'bin';
  #source: ResolvedColumn | undefined;
  #observer: ColumnsChangeObserver | undefined;
  #options: ResolvedBinOptions;
  // The bins when the options fix them; undefined when they follow the data.
  #fixed: BinLayout | undefined;
  #layout: BinLayout | undefined;
  #counts = new Float64Array(0);
  // Fixed bins only: the bin of every value, to subtract trimmed values.
  #codes: BinCodes | undefined;
  readonly #output: ColumnsStore;
  #publishedLayout: BinLayout | undefined;
  #publishedCounts = new Float64Array(0);
  #inputRevision = 0;
  // False until the first update succeeds, and again after an options change.
  #upToDate = false;
  #disposed = false;

  constructor(source: StoreColumn, options: BinOptions | undefined) {
    this.#source = resolveStoreColumn(source, SUBJECT, 'the binned column');
    this.#options = resolveOptions(options);
    this.#fixed = fixedLayout(this.#options);
    this.#output = createColumnsStore(emptyBins(), { ordered: true });
    this.#observer = observeColumnsChanges(this.#source.store);
    try {
      this.update();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get output(): DerivedColumnsStore {
    return this.#output;
  }

  get inputRevision(): number {
    return this.#inputRevision;
  }

  get incremental(): boolean {
    return this.#fixed !== undefined;
  }

  get domain(): readonly [number, number] | undefined {
    const layout = this.#layout;
    return layout && [layout.x0, layout.x1];
  }

  update(): DerivedColumnsStore {
    const source = this.#source;
    if (this.#disposed || source === undefined) return this.#output;
    const { store } = source;
    if (this.#upToDate && store.revision === this.#inputRevision) return this.#output;

    const values = readColumn(source, SUBJECT, 'the binned column');
    if (!this.#upToDate || !this.#updateIncrementally(values)) this.#binAll(values);
    this.#publish();

    this.#observer?.acknowledge();
    this.#inputRevision = store.revision;
    this.#upToDate = true;
    return this.#output;
  }

  setOptions(options?: BinOptions): void {
    if (this.#disposed) return;
    const next = resolveOptions(options);
    if (sameOptions(next, this.#options)) return;
    this.#options = next;
    this.#fixed = fixedLayout(next);
    this.#upToDate = false;
  }

  lowerEdge(bin: number): number {
    const layout = this.#checkedLayout(bin);
    return bin === 0 ? layout.x0 : layout.thresholds[bin - 1];
  }

  upperEdge(bin: number): number {
    const layout = this.#checkedLayout(bin);
    return bin === layout.thresholds.length ? layout.x1 : layout.thresholds[bin];
  }

  count(bin: number): number {
    this.#checkedLayout(bin);
    return this.#counts[bin];
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#observer?.release();
    this.#observer = undefined;
    this.#source = undefined;
    this.#codes = undefined;
    this.#layout = undefined;
    this.#counts = new Float64Array(0);
    this.#publish();
  }

  #checkedLayout(bin: number): BinLayout {
    const layout = this.#layout;
    const bins = layout === undefined ? 0 : binCount(layout);
    if (layout === undefined || !Number.isInteger(bin) || bin < 0 || bin >= bins) {
      throw invalidData(SUBJECT, `the bin index must be an integer from 0 to ${bins - 1}.`);
    }
    return layout;
  }

  /**
   * Applies the input's head and tail changes to the counts. Returns false, having changed
   * nothing, when that isn't possible: the bins aren't fixed, the input was replaced or can't be
   * observed, or the changes don't account for its length.
   */
  #updateIncrementally(values: ArrayLike<number>): boolean {
    const layout = this.#fixed;
    const codes = this.#codes;
    const changes = this.#observer?.pendingChanges;
    if (layout === undefined || codes === undefined || changes === undefined || changes.replaced) return false;
    const { removedFromHead, removedFromTail, addedAtHead, addedAtTail } = changes;
    if (codes.length - removedFromHead - removedFromTail + addedAtHead + addedAtTail !== values.length) return false;

    const counts = this.#counts;
    const { outside } = codes;
    for (let index = 0; index < removedFromHead; index++) {
      const code = codes.shift();
      if (code !== outside) counts[code]--;
    }
    for (let index = 0; index < removedFromTail; index++) {
      const code = codes.pop();
      if (code !== outside) counts[code]--;
    }
    for (let index = addedAtHead - 1; index >= 0; index--) {
      const bin = binIndex(layout, values[index]);
      if (bin >= 0) counts[bin]++;
      codes.unshift(codes.encode(bin));
    }
    for (let index = values.length - addedAtTail; index < values.length; index++) {
      const bin = binIndex(layout, values[index]);
      if (bin >= 0) counts[bin]++;
      codes.push(codes.encode(bin));
    }
    return true;
  }

  /** Lays out the bins if they follow the data, and counts every value. */
  #binAll(values: ArrayLike<number>): void {
    const layout = this.#fixed ?? this.#layoutFromData(values);
    this.#layout = layout;
    if (layout === undefined) {
      this.#counts = new Float64Array(0);
      this.#codes = undefined;
      return;
    }

    const counts = new Float64Array(binCount(layout));
    const codes = this.#fixed === undefined ? undefined : new BinCodes(counts.length, values.length);
    for (let index = 0; index < values.length; index++) {
      const bin = binIndex(layout, values[index]);
      if (bin >= 0) counts[bin]++;
      codes?.push(codes.encode(bin));
    }
    this.#counts = counts;
    this.#codes = codes;
  }

  /** The bins of the current options over `values`, or `undefined` for no bins. */
  #layoutFromData(values: ArrayLike<number>): BinLayout | undefined {
    const { domain, thresholds, count } = this.#options;
    const summary = finiteSummary(values);
    const rule: ThresholdRule = thresholds ?? count ?? sturges(summary.count);
    if (domain !== undefined) return layoutBins(domain[0], domain[1], rule, false);
    // No finite value, no extent: d3-array would return one bin with undefined edges.
    if (summary.count === 0) return undefined;
    return layoutBins(summary.min, summary.max, rule, true);
  }

  /** Replaces the output if the bins or counts differ from what it holds. */
  #publish(): void {
    const layout = this.#layout;
    const counts = this.#counts;
    if (sameLayout(layout, this.#publishedLayout) && sameCounts(counts, this.#publishedCounts)) return;

    if (layout === undefined) {
      this.#output.replace(emptyBins());
    } else {
      const bins = counts.length;
      const lower = new Float64Array(bins);
      const width = new Float32Array(bins);
      for (let bin = 0; bin < bins; bin++) {
        const from = bin === 0 ? layout.x0 : layout.thresholds[bin - 1];
        const to = bin === bins - 1 ? layout.x1 : layout.thresholds[bin];
        lower[bin] = from;
        width[bin] = to - from;
      }
      this.#output.replace({ x: lower, y: [Float32Array.from(counts), width] });
    }
    this.#publishedLayout = layout;
    this.#publishedCounts = counts.slice();
  }
}

function sameCounts(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Creates a bin transform over one column of a columns store, and computes its output. The
 * building block of histograms and of custom distribution chart types.
 *
 * The transform owns its output. It reads the input store and never changes it; it keeps
 * observing it until {@link BinTransform.dispose}.
 *
 * @example
 * ```ts
 * const store = createColumnsStore({ x: indices, y: latencies });
 * const bins = createBinTransform({ store, column: 0 }, { domain: [0, 500], count: 50 });
 * store.append({ x: moreIndices, y: moreLatencies });
 * bins.update(); // fixed bins: counts only the appended values
 * bins.count(0); // values in [0, 10)
 * ```
 *
 * @param source - The column to bin. See {@link StoreColumn}.
 * @param options - See {@link BinOptions}. Without any, bins follow d3-array's defaults: the data
 *   extent made nice, and Sturges' threshold count.
 * @throws {@link ChartGLError} `INVALID_DATA` if `source` is not a column of a columns store, or
 *   for invalid options: both a count and thresholds, a count that is not an integer from 1 to
 *   1,000,000, thresholds that are not finite and strictly ascending, or a domain that is not
 *   finite or is inverted.
 */
export function createBinTransform(source: StoreColumn, options?: BinOptions): BinTransform {
  return new BinTransformImpl(source, options);
}
