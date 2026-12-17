// The tooltip's default labels (FEAT-013 FR 5, FR 6): what the header and rows show without a
// formatter. Legacy formatted x with `toString` after rounding it to an integer, a quirk of its
// sequence-length data that isn't carried over.
import type { Hit, XScaleType } from '../../core/plugin-api.js';

/** A number in the browser's locale format, such as `1,234.568`. */
export function formatNumber(value: number): string {
  return value.toLocaleString();
}

/**
 * The header's default x label: a locale number on a `linear` axis, a locale date and time on a
 * `time` axis, and the nearest category's label on an `index` axis, or its position when the chart
 * type supplies no label.
 */
export function defaultXLabel(
  value: number,
  scaleType: XScaleType,
  categoryLabel: (index: number) => string | undefined,
): string {
  switch (scaleType) {
    case 'time':
      return new Date(value).toLocaleString();
    case 'index': {
      const index = Math.round(value);
      return categoryLabel(index) ?? formatNumber(index);
    }
    default:
      return formatNumber(value);
  }
}

/**
 * Which of a hit's values its row shows: `y` for a point, or `value` for an item without a `y`,
 * such as a pie slice or a heatmap cell. `undefined` when it has neither.
 */
export function rowValue(hit: Hit): { readonly key: string; readonly value: number } | undefined {
  for (const key of ['y', 'value']) {
    const value = hit.values[key];
    if (typeof value === 'number') return { key, value };
  }
  return undefined;
}
