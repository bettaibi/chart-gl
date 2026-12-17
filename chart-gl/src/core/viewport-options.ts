import { ChartGLError } from '../data/chart-gl-error.js';
import type {
  AxisConstraintOptions,
  CartesianAxis,
  Domain,
  DomainBounds,
  ScaleType,
  ViewportAxis,
  ViewportConstraintOptions,
  ViewportMode,
  ViewportOptions,
} from './viewport-types.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** Every axis, in a fixed order. */
export const ALL_AXES: readonly ViewportAxis[] = Object.freeze(['x', 'y', 'angle', 'radius']);

/** The domain an axis starts with when none is given: d3's default. */
export const DEFAULT_DOMAIN: Domain = Object.freeze([0, 1]) as Domain;

/** A constraint that can be set: one field of one Cartesian axis, or the aspect lock. */
export type ConstraintKey = `${CartesianAxis}.${keyof AxisConstraintOptions}` | 'aspectLock';

/** The constraint keys, in a fixed order. */
export const CONSTRAINT_KEYS: readonly ConstraintKey[] = Object.freeze([
  'x.bounds',
  'x.minExtent',
  'x.maxExtent',
  'y.bounds',
  'y.minExtent',
  'y.maxExtent',
  'aspectLock',
]);

/** A constraint value, as validated. */
export type ConstraintValue = DomainBounds | number | boolean;

/** One axis of the initial viewport configuration, resolved. */
export interface InitialAxis {
  readonly mode: ViewportMode;
  readonly domain: Domain;
  /** Whether the options gave the domain, rather than it being {@link DEFAULT_DOMAIN}. */
  readonly domainGiven: boolean;
  /** The scale type the options set, if any. */
  readonly type: ScaleType | undefined;
}

/** The `viewport` option, validated and resolved. */
export interface ResolvedViewportOptions {
  /** The initial configuration of every axis. */
  readonly axes: Readonly<Record<ViewportAxis, InitialAxis>>;
  /** The constraints the options set: the host's settings, keyed by constraint. Absent means unset. */
  readonly constraints: ReadonlyMap<ConstraintKey, ConstraintValue>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is a domain: two finite numbers, `lower < upper`. */
export function isDomain(value: unknown): value is Domain {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    value[0] < value[1]
  );
}

/** Whether `value` is two finite numbers, `lower ≤ upper`: an extent, which may have no width. */
export function isExtent(value: unknown): value is Domain {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    value[0] <= value[1]
  );
}

/** Whether `type` is a scale type `axis` can have: `time` is for x only. */
export function isScaleTypeFor(axis: ViewportAxis, type: unknown): type is ScaleType {
  return type === 'linear' || type === 'index' || (type === 'time' && axis === 'x');
}

/** Whether `mode` is a mode `axis` can have: `follow` is for x only. */
export function isModeFor(axis: ViewportAxis, mode: unknown): mode is ViewportMode {
  return mode === 'auto' || mode === 'fixed' || (mode === 'follow' && axis === 'x');
}

/** Whether `name` names an axis. */
export function isAxis(name: unknown): name is ViewportAxis {
  return name === 'x' || name === 'y' || name === 'angle' || name === 'radius';
}

function copyDomain(domain: Domain): Domain {
  return Object.freeze([domain[0], domain[1]]) as Domain;
}

/**
 * Checks constraint options and returns the settings they make, keyed by constraint: fields
 * present map to their value, or to `undefined` to unset them. Fields absent are left out.
 *
 * @param context - Starts error messages, such as `chart options`.
 * @param path - Prefixes field names in error messages, such as `viewport` for
 *   `"viewport.x.bounds"`, or `undefined` for none.
 * @throws {@link ChartGLError} `INVALID_DATA` for an invalid value. Nothing is returned then.
 */
export function readConstraintOptions(
  options: ViewportConstraintOptions,
  context: string,
  path?: string,
): Map<ConstraintKey, ConstraintValue | undefined> {
  const name = (field: string) => `"${path === undefined ? field : `${path}.${field}`}"`;
  const fail = (field: string, problem: string) => invalid(context, `${name(field)} ${problem}`);
  if (!isObject(options)) {
    throw path === undefined ? invalid(context, 'the constraints must be an object.') : invalid(context, `"${path}" must be an object.`);
  }
  const settings = new Map<ConstraintKey, ConstraintValue | undefined>();
  for (const axis of ['x', 'y'] as const) {
    if (!(axis in options)) continue;
    const axisOptions: unknown = options[axis];
    if (axisOptions === undefined) {
      for (const field of ['bounds', 'minExtent', 'maxExtent'] as const) settings.set(`${axis}.${field}`, undefined);
      continue;
    }
    if (!isObject(axisOptions)) throw fail(axis, 'must be an object.');
    readAxisConstraints(axis, axisOptions, (field, problem) => fail(`${axis}.${field}`, problem), settings);
  }
  if ('aspectLock' in options) {
    const { aspectLock } = options;
    if (aspectLock !== undefined && typeof aspectLock !== 'boolean') throw fail('aspectLock', 'must be a boolean.');
    settings.set('aspectLock', aspectLock);
  }
  return settings;
}

function readAxisConstraints(
  axis: CartesianAxis,
  options: Record<string, unknown>,
  fail: (field: keyof AxisConstraintOptions, problem: string) => ChartGLError,
  settings: Map<ConstraintKey, ConstraintValue | undefined>,
): void {
  const { bounds, minExtent, maxExtent } = options;
  if ('bounds' in options) {
    if (bounds !== undefined && bounds !== 'data' && !isBounds(bounds)) {
      throw fail('bounds', 'must be "data" or [min, max] with min < max; either may be infinite.');
    }
    settings.set(`${axis}.bounds`, bounds === undefined || bounds === 'data' ? bounds : copyDomain(bounds));
  }
  if ('minExtent' in options) {
    if (minExtent !== undefined && !(typeof minExtent === 'number' && Number.isFinite(minExtent) && minExtent >= 0)) {
      throw fail('minExtent', 'must be a finite number of 0 or more.');
    }
    settings.set(`${axis}.minExtent`, minExtent);
  }
  if ('maxExtent' in options) {
    if (maxExtent !== undefined && !(typeof maxExtent === 'number' && maxExtent > 0)) {
      throw fail('maxExtent', 'must be a number above 0, or Infinity.');
    }
    settings.set(`${axis}.maxExtent`, maxExtent);
  }
  if (typeof minExtent === 'number' && typeof maxExtent === 'number' && minExtent > maxExtent) {
    throw fail('minExtent', 'must not be above "maxExtent".');
  }
}

/** Fixed bounds: two numbers, `min < max`, either possibly infinite. */
function isBounds(value: unknown): value is Domain {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    value[0] < value[1]
  );
}

function invalid(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function resolveAxis(axis: ViewportAxis, option: unknown, subject: string): InitialAxis {
  if (option === undefined) return { mode: 'auto', domain: DEFAULT_DOMAIN, domainGiven: false, type: undefined };
  if (!isObject(option)) throw invalid(subject, 'must be an object.');
  const { type, mode, domain } = option;
  if (type !== undefined && !isScaleTypeFor(axis, type)) {
    throw invalid(subject, axis === 'x' ? '"type" must be "linear", "time" or "index".' : '"type" must be "linear" or "index".');
  }
  if (mode !== undefined && !isModeFor(axis, mode)) {
    throw invalid(subject, axis === 'x' ? '"mode" must be "auto", "fixed" or "follow".' : '"mode" must be "auto" or "fixed".');
  }
  if (domain !== undefined && !isDomain(domain)) {
    throw invalid(subject, '"domain" must be [lower, upper]: two finite numbers with lower < upper.');
  }
  if (mode === 'follow' && domain === undefined && process.env.NODE_ENV !== 'production') {
    // FEAT-006 §20 Q1: follow keeps an extent, which must be given until the question is answered.
    throw invalid(subject, '"mode" "follow" needs a "domain", whose extent the axis keeps while following the data.');
  }
  return {
    mode: mode ?? (domain === undefined ? 'auto' : 'fixed'),
    domain: domain === undefined ? DEFAULT_DOMAIN : copyDomain(domain),
    domainGiven: domain !== undefined,
    type,
  };
}

/**
 * Validates and resolves the `viewport` chart option. `undefined` gives the defaults: every axis
 * in `auto`, no constraint set.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` for an invalid value, and, in development builds, for
 *   a `follow` axis without a domain.
 */
export function resolveViewportOptions(option: ViewportOptions | undefined): ResolvedViewportOptions {
  const subject = 'chart options: "viewport';
  if (option !== undefined && !isObject(option)) throw invalid('chart options', '"viewport" must be an object.');
  const options: Partial<Record<keyof ViewportOptions, unknown>> = option ?? {};
  const axes = {} as Record<ViewportAxis, InitialAxis>;
  for (const axis of ALL_AXES) axes[axis] = resolveAxis(axis, options[axis], `${subject}.${axis}"`);

  const constraints = new Map<ConstraintKey, ConstraintValue>();
  const read = readConstraintOptions(
    {
      x: isObject(options.x) ? (options.x as AxisConstraintOptions) : undefined,
      y: isObject(options.y) ? (options.y as AxisConstraintOptions) : undefined,
      aspectLock: options.aspectLock as boolean | undefined,
    },
    'chart options',
    'viewport',
  );
  for (const [key, value] of read) if (value !== undefined) constraints.set(key, value);
  return Object.freeze({ axes: Object.freeze(axes), constraints });
}
