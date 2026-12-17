// expect: none
export function sum(values: Float64Array): number {
  let total = 0;
  for (const value of values) total += value;
  if (process.env.NODE_ENV !== 'production') {
    if (Number.isNaN(total)) console.warn('sum: the column contains NaN');
  }
  return total;
}
