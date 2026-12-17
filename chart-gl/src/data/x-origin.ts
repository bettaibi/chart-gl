/**
 * Chooses the x origin for a column: the integer nearest the midpoint of its first and last
 * finite values. For ordered data that is the middle of its range, so the data reaches at most
 * half its span from the origin. Being an integer, the origin keeps integer-spaced x exact:
 * integer x within 2²⁴ of it gives distinct, exactly represented Float32 relative values
 * (Architecture §10, Precision).
 *
 * O(1) for data that starts and ends with finite values. Returns `undefined` when the column has
 * no finite value, so the store can choose later, once one arrives.
 */
export function chooseXOrigin(x: ArrayLike<number>): number | undefined {
  let firstIndex = 0;
  while (firstIndex < x.length && !Number.isFinite(x[firstIndex])) firstIndex++;
  if (firstIndex === x.length) return undefined;

  let lastIndex = x.length - 1;
  while (!Number.isFinite(x[lastIndex])) lastIndex--;

  const first = x[firstIndex];
  const last = x[lastIndex];
  // `+ 0` turns -0 into 0.
  return Math.round(first + (last - first) / 2) + 0;
}
