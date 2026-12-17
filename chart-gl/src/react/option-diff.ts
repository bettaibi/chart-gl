import type { ChartCoreOptions, PaddingOption } from '../core/chart-options.js';
import { shallowEqual } from '../core/plugin-definition.js';
import type { ViewportOptions } from '../core/viewport-types.js';

/** The chart options `ChartGL` takes as props. */
export interface OptionProps {
  readonly padding?: PaddingOption;
  readonly background?: string;
  readonly pixelRatio?: number;
  readonly viewport?: ViewportOptions;
  readonly debugWebGL?: boolean;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function samePadding(a: PaddingOption | undefined, b: PaddingOption | undefined): boolean {
  if (Object.is(a, b)) return true;
  return isObject(a) && isObject(b) && shallowEqual(a, b);
}

/**
 * Whether two values are equal as plain data: the same by `Object.is`, or arrays or objects whose
 * entries are equal in turn. The `viewport` option nests a few levels of small objects and
 * number pairs, so this costs a handful of comparisons, never anything proportional to data.
 */
export function sameStructure(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameStructure(left[key], right[key]));
}

/**
 * The options that differ between the previous and the next props, as `ChartCore.setOptions`
 * takes them, or `undefined` if none does. Each option is compared by value, so an inline
 * `padding={{ top: 10 }}` or `viewport={{ … }}` with unchanged values is unchanged. An option left
 * out where it was set is included as `undefined`, which sets it back to its default.
 */
export function optionChanges(previous: OptionProps, next: OptionProps): ChartCoreOptions | undefined {
  const changes: { -readonly [K in keyof ChartCoreOptions]: ChartCoreOptions[K] } = {};
  let changed = false;
  if (!samePadding(previous.padding, next.padding)) {
    changes.padding = next.padding;
    changed = true;
  }
  if (!Object.is(previous.background, next.background)) {
    changes.background = next.background;
    changed = true;
  }
  if (!Object.is(previous.pixelRatio, next.pixelRatio)) {
    changes.pixelRatio = next.pixelRatio;
    changed = true;
  }
  if (!sameStructure(previous.viewport, next.viewport)) {
    changes.viewport = next.viewport;
    changed = true;
  }
  if (!Object.is(previous.debugWebGL, next.debugWebGL)) {
    changes.debugWebGL = next.debugWebGL;
    changed = true;
  }
  return changed ? changes : undefined;
}
