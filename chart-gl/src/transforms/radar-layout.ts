// The radar layout (FEAT-029): series of `{ label, value }` records → one value per dimension per
// series, the shared radial maximum, and the values the rings sit at. Pure: no DOM, no store, no
// scale. The radar chart recomputes it each frame; there are a few series of a few dimensions.
//
// The dimensions are the first series' labels, in its order. Every series is matched to them by
// label (FEAT-029 FR 2). A dimension a series lacks, and a value that is negative, NaN or
// ±Infinity, is drawn at 0, the centre, and isn't hoverable; nothing is reported (FEAT-029 §20,
// decided). Labels a later series has that the first doesn't are ignored.
import { ticks } from 'd3-array';

/** The maximum used when no visible value is above 0, so the scale keeps a non-zero extent. */
export const RADAR_FALLBACK_MAXIMUM = 1;

/**
 * Each label's key: the label and how many labels before it are the same. Two dimensions with
 * one label stay apart, and a series' second "Speed" matches the first series' second "Speed".
 */
export function radarLabelKeys(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const occurrence = seen.get(label) ?? 0;
    seen.set(label, occurrence + 1);
    return `${occurrence}:${label}`;
  });
}

/** A record's value as a radar draws it: itself if finite and at least 0, otherwise 0. */
export function radarValue(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** One series' values on the radar's dimensions, from {@link matchRadarSeries}. */
export interface RadarSeriesValues {
  /**
   * Per dimension, the index in the series' own records of the record that gives its value, or -1
   * when the series has no record for that dimension.
   */
  readonly recordIndices: readonly number[];
  /**
   * Per dimension, the value drawn: the record's value when it's finite and at least 0, otherwise
   * 0, as for a missing dimension. Never NaN.
   */
  readonly values: readonly number[];
  /**
   * Per dimension, whether the vertex can be hovered: the series has a record for it, and its
   * value is finite and at least 0. A vertex drawn at the centre in place of a missing, negative or
   * non-finite value isn't.
   */
  readonly hoverable: readonly boolean[];
}

/**
 * Matches one series' records to the radar's dimensions by label: the n-th record labelled "Speed"
 * gives the series' value on the n-th dimension labelled "Speed". Records whose label isn't a
 * dimension are ignored.
 *
 * @param dimensionKeys - The dimensions, as {@link radarLabelKeys} of the first series' labels.
 * @param records - The series' records, in their order.
 */
export function matchRadarSeries(
  dimensionKeys: readonly string[],
  records: readonly { readonly label: string; readonly value: number }[],
): RadarSeriesValues {
  const indexByKey = new Map<string, number>();
  radarLabelKeys(records.map((record) => record.label)).forEach((key, index) => indexByKey.set(key, index));
  const recordIndices: number[] = [];
  const values: number[] = [];
  const hoverable: boolean[] = [];
  for (const key of dimensionKeys) {
    const index = indexByKey.get(key) ?? -1;
    const raw = index >= 0 ? records[index].value : Number.NaN;
    recordIndices.push(index);
    values.push(radarValue(raw));
    hoverable.push(index >= 0 && Number.isFinite(raw) && raw >= 0);
  }
  return { recordIndices, values, hoverable };
}

/**
 * The shared radial maximum: `fixed` when given, otherwise the largest value across the given
 * series. When nothing is above 0 (no series, every value 0, or every value drawn as 0), it's
 * {@link RADAR_FALLBACK_MAXIMUM}, so the scale from 0 keeps a valid, non-zero extent.
 *
 * @param series - The visible series' values, as {@link matchRadarSeries} returns them.
 * @param fixed - A fixed maximum, finite and above 0, or `undefined` for the data's.
 */
export function radarMaximum(series: readonly RadarSeriesValues[], fixed?: number): number {
  if (fixed !== undefined && Number.isFinite(fixed) && fixed > 0) return fixed;
  let maximum = 0;
  for (const { values } of series) {
    for (const value of values) if (value > maximum) maximum = value;
  }
  return maximum > 0 && Number.isFinite(maximum) ? maximum : RADAR_FALLBACK_MAXIMUM;
}

/**
 * The values the rings sit at, ascending, for a radial scale over `[lower, upper]`: d3's ticks
 * strictly between the two, then `upper` itself, so the outermost ring is always the scale's
 * maximum and a vertex at the maximum lies on it. Nothing for a domain that isn't finite and
 * increasing, or a count that isn't a positive number.
 *
 * @param count - About how many rings, as d3's `ticks` takes its count.
 */
export function radarRingValues(lower: number, upper: number, count: number): number[] {
  if (!(Number.isFinite(lower) && Number.isFinite(upper) && upper > lower)) return [];
  if (!(Number.isFinite(count) && count > 0)) return [upper];
  const values = ticks(lower, upper, count).filter((value) => value > lower && value < upper);
  values.push(upper);
  return values;
}

/**
 * The angle of each of `count` spokes, in radians clockwise from 12 o'clock: evenly spaced, the
 * first at the top.
 */
export function radarAngles(count: number): number[] {
  const angles: number[] = [];
  for (let index = 0; index < count; index++) angles.push((2 * Math.PI * index) / count);
  return angles;
}
