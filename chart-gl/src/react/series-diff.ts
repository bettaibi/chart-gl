import type { ChartCore } from '../core/chart-core.js';
import { isSeriesStore, type SeriesData, type SeriesDefinition, type SeriesStyle } from '../core/series-registry.js';

/** What applying the `series` prop needs from the chart. */
export type SeriesTarget = Pick<ChartCore, 'addSeries' | 'removeSeries' | 'series' | 'getSeries'>;

/** Runs one change to the chart, letting the caller decide what a failure does. */
export type Attempt = (change: () => void) => void;

function isDefinition(value: unknown): value is SeriesDefinition {
  return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string';
}

/** A list of columns, as in `y: [a, b]`: a plain array whose first element isn't a number. */
function isColumnList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && value.length > 0 && typeof value[0] !== 'number';
}

/** The same column, or two lists of the same columns. */
function sameColumn(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  return isColumnList(a) && isColumnList(b) && a.length === b.length && a.every((column, index) => Object.is(column, b[index]));
}

/**
 * Whether two values of a series' `data` hold the same data, compared by identity and never by
 * content, so the cost doesn't depend on the data's size:
 * - a store, or a `{ x, y }` points array, is the same only as itself;
 * - columns are the same when they have the same keys and every column is the same array, so an
 *   inline `{ x, y }` around unchanged arrays is unchanged. A `y` given as a list of columns is
 *   compared column by column.
 */
export function sameData(a: SeriesData, b: SeriesData): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (isSeriesStore(a) || isSeriesStore(b) || Array.isArray(a) || Array.isArray(b)) return false;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameColumn(left[key], right[key]));
}

/**
 * The style properties that differ between two definitions of one series, with their new values,
 * or `undefined` if none does. A property left out goes back to its default: the id as name, the
 * palette's colour, visible.
 */
export function styleChanges(previous: SeriesDefinition, next: SeriesDefinition): SeriesStyle | undefined {
  const changes: { name?: string; color?: string | null; visible?: boolean } = {};
  let changed = false;
  if (previous.name !== next.name) {
    changes.name = next.name ?? next.id;
    changed = true;
  }
  if (previous.color !== next.color) {
    changes.color = next.color ?? null;
    changed = true;
  }
  if (previous.visible !== next.visible) {
    changes.visible = next.visible ?? true;
    changed = true;
  }
  return changed ? changes : undefined;
}

/** Ids that appear more than once in a series list. */
function repeatedIds(series: readonly SeriesDefinition[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const definition of series) {
    if (!isDefinition(definition)) continue;
    if (seen.has(definition.id)) repeated.add(definition.id);
    seen.add(definition.id);
  }
  return repeated;
}

/**
 * Applies the difference between the previous and the next `series` prop to the chart, by series
 * id (Architecture §9, "Series" row). It compares the two props, never the chart's live state, so
 * what the handle or plugins changed since, such as appended points or a series hidden from the
 * legend, is kept unless the prop itself changed that property.
 *
 * - An id only in `previous` is removed, with its store.
 * - An id only in `next` is added, after the chart's existing series.
 * - For an id in both, a changed name, colour or visibility is a style change, which does no data
 *   work, and changed data ({@link sameData}) replaces that series' data, which re-uploads that
 *   series only.
 *
 * Removals run first, so an id renamed between renders is one removal and one addition. An id
 * repeated in `next` is added again, which the chart rejects as a duplicate (`INVALID_DATA`); it's
 * attempted again only once `previous` no longer repeats it. Each change runs through `attempt`.
 */
export function applySeriesDiff(
  target: SeriesTarget,
  previous: readonly SeriesDefinition[],
  next: readonly SeriesDefinition[],
  attempt: Attempt,
): void {
  if (previous === next) return;
  const before = new Map<string, SeriesDefinition>();
  for (const definition of previous) {
    if (isDefinition(definition) && !before.has(definition.id)) before.set(definition.id, definition);
  }
  const nextIds = new Set(next.filter(isDefinition).map((definition) => definition.id));
  for (const id of before.keys()) {
    if (!nextIds.has(id)) attempt(() => target.removeSeries(id));
  }

  const repeatedBefore = repeatedIds(previous);
  const seen = new Set<string>();
  for (const definition of next) {
    if (!isDefinition(definition)) {
      // Rejected by the chart with a description of the problem.
      attempt(() => target.addSeries(definition));
      continue;
    }
    const { id } = definition;
    if (seen.has(id)) {
      if (!repeatedBefore.has(id)) attempt(() => target.addSeries(definition));
      continue;
    }
    seen.add(id);
    const old = before.get(id);
    if (old === undefined) {
      attempt(() => target.addSeries(definition));
      continue;
    }
    if (old === definition) continue;
    const style = styleChanges(old, definition);
    const dataChanged = !sameData(old.data, definition.data);
    if (style === undefined && !dataChanged) continue;
    if (target.getSeries(id) === undefined) {
      // Its addition failed earlier, in a production build: try again with the new definition.
      attempt(() => target.addSeries(definition));
      continue;
    }
    if (style !== undefined) attempt(() => target.series(id).setStyle(style));
    if (dataChanged) attempt(() => target.series(id).replace(definition.data));
  }
}
