import { invalidData } from './validation.js';

/**
 * Numeric input for a store column: a typed array, a `number[]`, or any other array-like of
 * numbers. A typed array of the column's declared element type is adopted by reference; anything
 * else is copied once into that type.
 */
export type NumericArray = ArrayLike<number>;

/** The typed-array element types store columns use. */
export type ColumnArray = Float64Array | Float32Array | Uint32Array;

interface ColumnArrayType<T extends ColumnArray> {
  new (length: number): T;
  new (source: ArrayLike<number>): T;
}

/**
 * True for typed arrays (except the BigInt ones), arrays and other array-likes. Strings are
 * rejected: a typed array built from one would silently become a run of zeros.
 */
export function isNumericArray(value: unknown): value is NumericArray {
  if (typeof value !== 'object' || value === null) return false;
  if (value instanceof BigInt64Array || value instanceof BigUint64Array) return false;
  const { length } = value as { length?: unknown };
  return typeof length === 'number' && Number.isInteger(length) && length >= 0;
}

/** Throws `INVALID_DATA` unless `value` is a {@link NumericArray}. */
export function assertNumericArray(value: unknown, subject: string, column: string): asserts value is NumericArray {
  if (!isNumericArray(value)) {
    throw invalidData(subject, `column "${column}" must be a typed array or an array of numbers.`);
  }
}

/**
 * Returns `source` itself when it already has the declared element type (adoption by reference,
 * Architecture §10), or a one-time copy converted to that type.
 */
export function adoptOrCopy<T extends ColumnArray>(source: NumericArray, Type: ColumnArrayType<T>): T {
  return source instanceof Type ? source : new Type(source);
}

/** A new, zero-filled array of the same element type as `source`. */
export function allocateLike<T extends ColumnArray>(source: T, length: number): T {
  if (source instanceof Float64Array) return new Float64Array(length) as T;
  if (source instanceof Uint32Array) return new Uint32Array(length) as T;
  return new Float32Array(length) as T;
}
