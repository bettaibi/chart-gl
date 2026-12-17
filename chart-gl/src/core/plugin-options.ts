type AnyFunction = (...args: unknown[]) => unknown;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Same keys, and every value the same by `Object.is`. */
function sameEntries(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key]));
}

/**
 * Whether two values of one option configure a plugin the same way:
 * - the same value by `Object.is`;
 * - two functions, always: the plugin calls the newest through its wrapper ({@link LiveOptions});
 * - two arrays of the same length whose elements are the same by `Object.is`;
 * - two plain objects with the same keys whose values are the same by `Object.is`.
 *
 * The comparison goes one level deep only: a function, array or object nested inside an array or
 * object is compared by identity.
 */
function sameOptionValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'function' && typeof b === 'function') return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((element, index) => Object.is(element, b[index]));
  }
  return isPlainObject(a) && isPlainObject(b) && sameEntries(a, b);
}

/**
 * Whether two plugin option objects are equal for reconciliation (Architecture §9, "Plugins" row):
 * the same keys, and each pair of values the same as {@link sameOptionValue} defines it. So a
 * re-created definition with an inline callback, array or object is unchanged, which keeps
 * inline plugin arrays free of work on every parent render (AD-003). `undefined` counts as `{}`.
 */
export function sameOptions(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  const left = (a ?? {}) as Record<string, unknown>;
  const right = (b ?? {}) as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameOptionValue(left[key], right[key]));
}

/**
 * The options one installed plugin is handed, which keep function options current.
 *
 * A function option is never a change ({@link sameOptions}), so a plugin isn't updated when only an
 * inline callback was re-created. It gets a stable wrapper in place of each top-level function
 * instead, which calls the function of the newest definition applied: the plugin keeps the same
 * wrapper for its whole lifetime, and never calls a stale callback.
 *
 * Options without a top-level function are handed over as they are, the caller's own object.
 */
export class LiveOptions {
  /** The options to hand the plugin: in `install`, then in `update`. */
  value: object;
  /** The newest function of each top-level function option. */
  readonly #targets = new Map<string, AnyFunction>();
  /** The wrapper handed out for each top-level function option. */
  readonly #wrappers = new Map<string, AnyFunction>();

  constructor(options: object | undefined) {
    this.value = this.#wrap(options);
  }

  /**
   * Points the wrappers at the functions of `options`, which compare equal to the options in
   * effect. The plugin isn't called: only which function its wrappers call changes.
   */
  retarget(options: object | undefined): void {
    if (options === undefined) return;
    for (const [key, value] of Object.entries(options)) {
      if (typeof value === 'function' && this.#wrappers.has(key)) this.#targets.set(key, value as AnyFunction);
    }
  }

  /**
   * Takes changed options, for the plugin's `update`. A function option that was already a
   * function keeps its wrapper.
   *
   * @returns The options to hand the plugin, also in {@link LiveOptions.value} from now on.
   */
  next(options: object | undefined): object {
    this.value = this.#wrap(options);
    return this.value;
  }

  #wrap(options: object | undefined): object {
    const source = (options ?? {}) as Record<string, unknown>;
    const functionKeys = Object.keys(source).filter((key) => typeof source[key] === 'function');
    for (const key of [...this.#wrappers.keys()]) {
      if (!functionKeys.includes(key)) {
        this.#wrappers.delete(key);
        this.#targets.delete(key);
      }
    }
    if (functionKeys.length === 0) return source;

    const wrapped: Record<string, unknown> = { ...source };
    for (const key of functionKeys) {
      this.#targets.set(key, source[key] as AnyFunction);
      let wrapper = this.#wrappers.get(key);
      if (wrapper === undefined) {
        wrapper = this.#createWrapper(key);
        this.#wrappers.set(key, wrapper);
      }
      wrapped[key] = wrapper;
    }
    return wrapped;
  }

  #createWrapper(key: string): AnyFunction {
    const targets = this.#targets;
    // A function expression, not an arrow: the plugin's `this`, if it passes one, reaches the target.
    return function (this: unknown, ...args: unknown[]): unknown {
      const target = targets.get(key);
      return target === undefined ? undefined : Reflect.apply(target, this, args);
    };
  }
}
