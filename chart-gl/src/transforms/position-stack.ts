// Per-position stacking (FEAT-030; Architecture §8, chart types table): at one position, the
// values of several columns stacked from a baseline of 0, positives upwards and negatives
// downwards, each side ordered by ascending magnitude so the smallest sits nearest the baseline.
// Extracted from the stacking loop of time-chart's `plugins/nucleotideChart.ts` (`draw()`), which
// the nucleotide logo chart draws with. Pure: no DOM, no store.
//
// A value that is 0, NaN or ±Infinity isn't stacked: it means "nothing at this position" (FEAT-030
// FR 2). Loops only, never spread over the columns or positions (Architecture §11).

/** One stacked value at a position, from {@link stackPosition}. */
export interface PositionStackEntry {
  /** The value's column: its position in the values passed to {@link stackPosition}. */
  readonly column: number;
  /** The value itself: finite and not 0. */
  readonly value: number;
  /**
   * The bottom of the value's span on the value axis. For a positive value, the sum of the
   * positive values stacked under it; for a negative one, `upper + value`.
   */
  readonly lower: number;
  /**
   * The top of the value's span. For a positive value, `lower + value`; for a negative one, the
   * sum of the negative values stacked above it (0 for the first). Always above `lower`.
   */
  readonly upper: number;
}

/** Whether a value is stacked: finite and not 0. Anything else means "nothing here". */
export function isStackedValue(value: number): boolean {
  return Number.isFinite(value) && value !== 0;
}

/** Ascending magnitude; equal magnitudes keep column order, since `sort` is stable. */
function byMagnitude(a: { readonly value: number }, b: { readonly value: number }): number {
  return Math.abs(a.value) - Math.abs(b.value);
}

/**
 * Stacks one position's values from a baseline of 0, as time-chart's nucleotide logo did.
 *
 * - Positive values stack upwards from 0, the smallest nearest the baseline.
 * - Negative values stack downwards from 0, the smallest magnitude nearest the baseline.
 * - Values that are 0, `NaN` or ±Infinity, and values of hidden columns, aren't stacked, and leave
 *   no gap: the others close up.
 * - Equal magnitudes keep column order.
 *
 * @param values - The position's value in each column, in column order.
 * @param isVisible - Whether a column is shown. Hidden columns leave the stack.
 * @returns The stacked values: the positive stack from the baseline up, then the negative stack
 *   from the baseline down. Empty when nothing is stacked.
 */
export function stackPosition(values: ArrayLike<number>, isVisible: (column: number) => boolean): PositionStackEntry[] {
  const positives: { column: number; value: number }[] = [];
  const negatives: { column: number; value: number }[] = [];
  for (let column = 0; column < values.length; column++) {
    const value = values[column];
    if (!isStackedValue(value) || !isVisible(column)) continue;
    (value > 0 ? positives : negatives).push({ column, value });
  }
  positives.sort(byMagnitude);
  negatives.sort(byMagnitude);

  const entries: PositionStackEntry[] = [];
  let above = 0;
  for (const { column, value } of positives) {
    entries.push({ column, value, lower: above, upper: above + value });
    above += value;
  }
  let below = 0;
  for (const { column, value } of negatives) {
    entries.push({ column, value, lower: below + value, upper: below });
    below += value;
  }
  return entries;
}

/**
 * The extent of every position's stack over `[start, end)`: from the lowest negative total to the
 * highest positive total, always including 0, so a value axis fitted to it shows the baseline and
 * every whole stack. Values that aren't stacked, and hidden columns, don't count. O(rows × columns).
 *
 * @param columns - The value columns, all at least `end` long, in column order.
 * @param isVisible - Whether a column is shown.
 * @param start - The first row. Defaults to 0.
 * @param end - One past the last row. Defaults to the shortest column's length.
 * @returns `[min, max]`, with `min <= 0 <= max`: `[0, 0]` when nothing is stacked.
 */
export function positionStackExtent(
  columns: readonly ArrayLike<number>[],
  isVisible: (column: number) => boolean,
  start = 0,
  end?: number,
): [number, number] {
  const shown: ArrayLike<number>[] = [];
  let length = Infinity;
  for (let column = 0; column < columns.length; column++) {
    length = Math.min(length, columns[column].length);
    if (isVisible(column)) shown.push(columns[column]);
  }
  if (shown.length === 0) return [0, 0];
  const last = Math.min(end ?? length, length);
  let min = 0;
  let max = 0;
  for (let row = Math.max(0, start); row < last; row++) {
    let positive = 0;
    let negative = 0;
    for (let column = 0; column < shown.length; column++) {
      const value = shown[column][row];
      if (!isStackedValue(value)) continue;
      if (value > 0) positive += value;
      else negative += value;
    }
    if (positive > max) max = positive;
    if (negative < min) min = negative;
  }
  return [min, max];
}
