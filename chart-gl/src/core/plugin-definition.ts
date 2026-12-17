import { ChartGLError } from '../data/chart-gl-error.js';
import type { ChartGLPlugin, PluginInstance } from './plugin-api.js';
import { sameOptions } from './plugin-options.js';

const KINDS: ReadonlySet<unknown> = new Set(['chart-type', 'interaction', 'decoration']);
const COORDINATE_SYSTEMS: ReadonlySet<unknown> = new Set(['cartesian', 'polar']);

/** How error messages name a plugin, `plugin "zoom"`. Names only: never data values (Architecture §15). */
export function describePlugin(name: string): string {
  return `plugin ${JSON.stringify(name)}`;
}

function invalidPlugin(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_PLUGIN', `${subject}: ${problem}`);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * Checks the shape of one entry of a plugin array, before anything is installed.
 *
 * @returns An `INVALID_PLUGIN` error describing the first problem, or `undefined` if the entry is a
 *   well-formed definition.
 */
export function checkDefinition(definition: unknown, position: number): ChartGLError | undefined {
  if (typeof definition !== 'object' || definition === null) {
    return invalidPlugin(`plugin at index ${position}`, 'a plugin definition must be an object, as plugin factories return.');
  }
  const { name, type, kind, supportedCoordinates, install, options } = definition as Partial<Record<keyof ChartGLPlugin, unknown>>;
  if (!isNonEmptyString(name)) return invalidPlugin(`plugin at index ${position}`, '"name" must be a non-empty string.');
  const subject = describePlugin(name);
  if (!isNonEmptyString(type)) return invalidPlugin(subject, '"type" must be a non-empty string.');
  if (!KINDS.has(kind)) return invalidPlugin(subject, '"kind" must be "chart-type", "interaction" or "decoration".');
  if (
    !Array.isArray(supportedCoordinates) ||
    supportedCoordinates.length === 0 ||
    !supportedCoordinates.every((system) => COORDINATE_SYSTEMS.has(system))
  ) {
    return invalidPlugin(subject, '"supportedCoordinates" must list "cartesian", "polar" or both.');
  }
  if (typeof install !== 'function') return invalidPlugin(subject, '"install" must be a function.');
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    return invalidPlugin(subject, '"options" must be an object when present.');
  }
  if (kind === 'chart-type') {
    const { accepts, series } = definition as { accepts?: unknown; series?: unknown };
    if (typeof accepts !== 'function') return invalidPlugin(subject, 'a chart-type plugin must implement accepts(series).');
    if (series !== undefined && !(Array.isArray(series) && series.every((id) => typeof id === 'string'))) {
      return invalidPlugin(subject, '"series" must be an array of series ids when present.');
    }
  }
  return undefined;
}

/**
 * Checks what a plugin's `install` returned.
 *
 * @throws {@link ChartGLError} `INVALID_PLUGIN` if it isn't an object, if `update` or `dispose` is
 *   present but not a function, if a chart-type plugin's instance lacks `hitTest` or
 *   `legendItems`, or has a `hitTestRegion` or `setSelection` that isn't a function.
 */
export function checkInstance(definition: ChartGLPlugin, instance: unknown): asserts instance is PluginInstance {
  const subject = describePlugin(definition.name);
  if (typeof instance !== 'object' || instance === null) {
    throw invalidPlugin(subject, 'install() must return an object, with optional update, dispose and api.');
  }
  const { update, dispose, hitTest, legendItems, hitTestRegion, setSelection } = instance as Record<string, unknown>;
  if (update !== undefined && typeof update !== 'function') throw invalidPlugin(subject, '"update" must be a function when present.');
  if (dispose !== undefined && typeof dispose !== 'function') throw invalidPlugin(subject, '"dispose" must be a function when present.');
  if (definition.kind === 'chart-type' && (typeof hitTest !== 'function' || typeof legendItems !== 'function')) {
    throw invalidPlugin(subject, 'a chart-type plugin must implement both hitTest(pointer) and legendItems().');
  }
  if (definition.kind === 'chart-type') {
    if (hitTestRegion !== undefined && typeof hitTestRegion !== 'function') {
      throw invalidPlugin(subject, '"hitTestRegion" must be a function when present.');
    }
    if (setSelection !== undefined && typeof setSelection !== 'function') {
      throw invalidPlugin(subject, '"setSelection" must be a function when present.');
    }
  }
}

/** Same keys, and every value the same by `Object.is`. `undefined` counts as `{}`. */
export function shallowEqual(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  const left = (a ?? {}) as Record<string, unknown>;
  const right = (b ?? {}) as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && Object.is(left[key], right[key]));
}

function seriesRestriction(definition: ChartGLPlugin): readonly string[] | undefined {
  return definition.kind === 'chart-type' ? definition.series : undefined;
}

function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((id, index) => id === b[index]);
}

/**
 * Whether two definitions of the same name configure the same plugin: same type, equal options
 * (see {@link sameOptions}: functions always compare equal, arrays and plain objects one level deep)
 * and, for chart types, the same series restriction, compared by content. Object identity doesn't
 * matter, so inline plugin arrays are safe (Architecture §9, "Plugins" row).
 */
export function sameConfiguration(a: ChartGLPlugin, b: ChartGLPlugin): boolean {
  return (
    a === b ||
    (a.type === b.type &&
      a.kind === b.kind &&
      sameOptions(a.options, b.options) &&
      sameIds(seriesRestriction(a), seriesRestriction(b)))
  );
}

/**
 * The error reported for something a plugin's own code threw. A {@link ChartGLError} is kept as
 * it is. Anything else becomes `PLUGIN_FAILED`, naming the plugin and what threw, with the
 * original as its `cause`.
 */
export function toPluginError(pluginName: string, source: string, error: unknown): ChartGLError {
  if (error instanceof ChartGLError) return error;
  return new ChartGLError('PLUGIN_FAILED', `${describePlugin(pluginName)}: ${source} threw.`, { cause: error });
}
