type CodeArray = Uint8Array | Uint16Array | Uint32Array;

const MIN_CAPACITY = 16;

function allocateCodes(binCount: number, capacity: number): CodeArray {
  // The largest code of each type is reserved for "outside the domain".
  if (binCount < 0xff) return new Uint8Array(capacity);
  if (binCount < 0xffff) return new Uint16Array(capacity);
  return new Uint32Array(capacity);
}

/** The smallest power of two at or above `length`, and at least {@link MIN_CAPACITY}. */
function capacityFor(length: number): number {
  let capacity = MIN_CAPACITY;
  while (capacity < length) capacity *= 2;
  return capacity;
}

/**
 * The bin of every value of a column, in column order, kept alongside the column as it grows
 * and is trimmed at either end. A bin transform with fixed bins needs it to decrement counts on a
 * trim: once trimmed, the values themselves can no longer be read from the store.
 *
 * Codes use the smallest unsigned type that fits the bin count: one byte per value for fewer than
 * 255 bins. A ring buffer with a power-of-two capacity, so adding or removing at either end is
 * amortized O(1).
 */
export class BinCodes {
  /** The code of a value outside the domain, or `NaN`. */
  readonly outside: number;
  readonly #binCount: number;
  #codes: CodeArray;
  #mask: number;
  #head = 0;
  #length = 0;

  /**
   * @param binCount - The number of bins: codes run from 0 to `binCount - 1`.
   * @param capacity - The number of values to make room for up front.
   */
  constructor(binCount: number, capacity = 0) {
    this.#binCount = binCount;
    this.#codes = allocateCodes(binCount, capacityFor(capacity));
    this.#mask = this.#codes.length - 1;
    this.outside = this.#codes instanceof Uint8Array ? 0xff : this.#codes instanceof Uint16Array ? 0xffff : 0xffffffff;
  }

  get length(): number {
    return this.#length;
  }

  /** The code for bin `bin`, or for -1 (outside). */
  encode(bin: number): number {
    return bin < 0 ? this.outside : bin;
  }

  /** Adds a code after the last one. */
  push(code: number): void {
    this.#reserve(1);
    this.#codes[(this.#head + this.#length) & this.#mask] = code;
    this.#length++;
  }

  /** Adds a code before the first one. */
  unshift(code: number): void {
    this.#reserve(1);
    this.#head = (this.#head - 1) & this.#mask;
    this.#codes[this.#head] = code;
    this.#length++;
  }

  /** Removes and returns the first code. The window must not be empty. */
  shift(): number {
    const code = this.#codes[this.#head];
    this.#head = (this.#head + 1) & this.#mask;
    this.#length--;
    return code;
  }

  /** Removes and returns the last code. The window must not be empty. */
  pop(): number {
    this.#length--;
    return this.#codes[(this.#head + this.#length) & this.#mask];
  }

  #reserve(count: number): void {
    const needed = this.#length + count;
    if (needed <= this.#codes.length) return;
    const next = allocateCodes(this.#binCount, capacityFor(needed));
    for (let index = 0; index < this.#length; index++) next[index] = this.#codes[(this.#head + index) & this.#mask];
    this.#codes = next;
    this.#mask = next.length - 1;
    this.#head = 0;
  }
}
