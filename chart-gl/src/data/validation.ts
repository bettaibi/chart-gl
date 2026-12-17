import { ChartGLError } from './chart-gl-error.js';

// `process` is not typed in library code (tsconfig `types: []`), so it is declared here for this
// module only. At runtime the guard reads the global that consumer bundlers replace, which lets
// production builds drop the development-only checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The store kinds, as they appear in error messages. */
export type StoreKind = 'columns' | 'matrix' | 'records';

/**
 * Names a store for error messages: `columns store "loss"`, or `columns store` without an id.
 * Messages name stores and columns, never data values or labels (Architecture §15).
 */
export function describeStore(kind: StoreKind, id: string | undefined): string {
  return id === undefined ? `${kind} store` : `${kind} store ${JSON.stringify(id)}`;
}

/** Builds the `INVALID_DATA` error for `subject` (a store, or a batch of one). */
export function invalidData(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

/**
 * Throws unless `count` is a non-negative integer or `Infinity`. Used for trim counts, where a
 * count above the store's length is clamped rather than rejected.
 */
export function assertCount(count: number, subject: string, what: string): void {
  if (!(count >= 0) || (count !== Infinity && !Number.isInteger(count))) {
    throw invalidData(subject, `${what} must be a non-negative integer.`);
  }
}

/**
 * Development builds only: throws unless `values` is non-decreasing, treating `NaN` as a
 * violation. Production builds skip this O(n) check, and consumer bundlers strip its body.
 */
export function assertNonDecreasingInDevelopment(
  values: ArrayLike<number>,
  subject: string,
  column: string,
): void {
  if (process.env.NODE_ENV !== 'production') {
    let previous = -Infinity;
    for (let index = 0; index < values.length; index++) {
      const value = values[index];
      // Negated so that NaN, which fails every comparison, is reported too.
      if (!(value >= previous)) {
        throw invalidData(
          subject,
          `column "${column}" must be non-decreasing in an ordered store; the first decrease or NaN is at index ${index}.`,
        );
      }
      previous = value;
    }
  }
}
