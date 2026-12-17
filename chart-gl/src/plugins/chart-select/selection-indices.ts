// Index-set helpers for chartSelect (FEAT-024): normalising, validating and shifting the per-series
// Uint32Arrays a selection is made of. Loops only, never spread arguments, so a selection of ten
// million points stays bounded (Architecture §11).
import type { ReadonlySeriesStore } from '../../core/plugin-api.js';
import type { ColumnsPendingChanges } from '../../data/pending-changes.js';

/** `indices` if it's strictly ascending, else a sorted copy without repeats. */
export function ascendingUnique(indices: Uint32Array): Uint32Array {
  let sorted = true;
  for (let index = 1; index < indices.length; index++) {
    if (indices[index] <= indices[index - 1]) {
      sorted = false;
      break;
    }
  }
  if (sorted) return indices;
  const copy = indices.slice().sort();
  let written = 0;
  for (let index = 0; index < copy.length; index++) {
    if (written === 0 || copy[index] !== copy[written - 1]) copy[written++] = copy[index];
  }
  return copy.slice(0, written);
}

/** A sorted copy of `indices` without repeats, keeping only those below `length`. */
export function normalizedCopy(indices: Uint32Array, length: number): Uint32Array {
  const copy = ascendingUnique(indices.slice());
  let kept = copy.length;
  while (kept > 0 && copy[kept - 1] >= length) kept--;
  return kept === copy.length ? copy : copy.slice(0, kept);
}

/** Whether any index is at or beyond `length`. O(k). */
export function hasIndexBeyond(indices: Uint32Array, length: number): boolean {
  for (let index = 0; index < indices.length; index++) if (indices[index] >= length) return true;
  return false;
}

/** How many items a store holds: points, records, or matrix cells. */
export function itemCount(store: ReadonlySeriesStore): number {
  if (store.kind === 'columns' || store.kind === 'records') return store.length;
  return store.rows * store.columns;
}

/**
 * The selected indices after a store's head and tail changes: indices of trimmed points are
 * dropped, and the rest move by the points trimmed from and prepended to the head. Appending
 * changes nothing.
 *
 * @param indices - Ascending indices into the store as it was `length` points long.
 * @returns `indices` itself when nothing moved or was dropped, else a new ascending array.
 */
export function shiftIndices(indices: Uint32Array, changes: ColumnsPendingChanges, length: number): Uint32Array {
  const { removedFromHead, removedFromTail, addedAtHead } = changes;
  const end = length - removedFromTail;
  const shift = addedAtHead - removedFromHead;
  let first = 0;
  while (first < indices.length && indices[first] < removedFromHead) first++;
  let last = indices.length;
  while (last > first && indices[last - 1] >= end) last--;
  if (first === 0 && last === indices.length && shift === 0) return indices;
  const shifted = new Uint32Array(last - first);
  for (let index = first; index < last; index++) shifted[index - first] = indices[index] + shift;
  return shifted;
}
