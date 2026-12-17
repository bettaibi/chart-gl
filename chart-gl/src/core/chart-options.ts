import { ChartGLError } from '../data/chart-gl-error.js';
import type { ViewportOptions } from './viewport-types.js';

/** Space between the host element's edges and the plot area, in CSS pixels, on each side. */
export interface Padding {
  /** Above the plot area. */
  readonly top: number;
  /** Right of the plot area. */
  readonly right: number;
  /** Below the plot area. */
  readonly bottom: number;
  /** Left of the plot area. */
  readonly left: number;
}

/**
 * Padding as an option: one number for every side, or some sides, the others keeping their
 * defaults (top 10, right 10, bottom 20, left 45). Each value is a finite number of CSS pixels,
 * 0 or more.
 */
export type PaddingOption = number | Partial<Padding>;

/** The chart core's own options. Plugins have their own options, and series their own style. */
export interface ChartCoreOptions {
  /**
   * Space around the plot area, which axes and labels typically use. The event surface covers
   * the plot area only. Changing it relayouts the chart and redraws it once.
   *
   * @defaultValue `{ top: 10, right: 10, bottom: 20, left: 45 }`, as in time-chart.
   */
  readonly padding?: PaddingOption;
  /**
   * A CSS colour filling the whole chart, beneath everything it draws, whether or not the chart
   * has a GPU canvas. It overrides the theme's `--chartgl-background` for this chart. It's applied
   * through CSSOM, so a value that isn't a valid CSS colour leaves the theme's background showing.
   *
   * @defaultValue `undefined`: the theme's background, `--chartgl-background`, which is transparent
   * when unset, as time-chart's was.
   */
  readonly background?: string;
  /**
   * Device pixels per CSS pixel, which sizes the GPU canvas's backing store. Lower it to trade
   * sharpness for speed on high-density displays.
   *
   * @defaultValue the display's `devicePixelRatio` when the chart is created. It isn't updated
   * when the window later moves to a display with another ratio.
   */
  readonly pixelRatio?: number;
  /**
   * The initial viewport configuration: per axis, the scale type, mode and domain, plus the
   * constraints (FEAT-006). Changing it later changes the scale types and constraints at once; its
   * domains and modes are used at creation and on `reset()` only. An object equal in content but
   * new by reference counts as a change, which replaces constraints set through
   * `viewport.setConstraints()`.
   *
   * @defaultValue `undefined`: every axis in `auto`, data-tracking bounds, no extent limit, no
   * aspect lock.
   */
  readonly viewport?: ViewportOptions;
  /**
   * Turns on WebGL diagnostics, kept from time-chart (Architecture §15):
   * - every program built with the chart's helpers has its shader compile and link status
   *   checked, and a failure is reported as `ChartGLError('WEBGL_ERROR')` carrying the shader log;
   * - after each frame, `gl.getError()` is read, and an error is reported as `WEBGL_ERROR` naming
   *   it. A run of frames with errors is reported once, then again after a frame without.
   *
   * Reports go through the `error` event; nothing is written to the console. Works in development
   * and production builds alike, to help diagnose a user's report. Each check makes the CPU wait
   * for the GPU, which costs frame time, so leave it off otherwise.
   *
   * @defaultValue `false`.
   */
  readonly debugWebGL?: boolean;
}

/** The default {@link ChartCoreOptions.padding}, carried over from time-chart. */
export const DEFAULT_PADDING: Padding = Object.freeze({ top: 10, right: 10, bottom: 20, left: 45 });

/** The plot area: the host's box minus the padding on each side, in CSS pixels from the host's top left. */
export interface PlotArea {
  /** Distance from the host's left edge. */
  readonly left: number;
  /** Distance from the host's top edge. */
  readonly top: number;
  /** Width, never negative: 0 when the padding is wider than the host. */
  readonly width: number;
  /** Height, never negative: 0 when the padding is taller than the host. */
  readonly height: number;
}

/** Where everything is: the host's size, the pixel ratio and the plot area. */
export interface ChartLayout {
  /** The host's width in CSS pixels, from its `clientWidth`. */
  readonly width: number;
  /** The host's height in CSS pixels, from its `clientHeight`. */
  readonly height: number;
  /** Device pixels per CSS pixel: the chart's `pixelRatio` option, or the display's ratio. */
  readonly pixelRatio: number;
  /** The padding in effect. */
  readonly padding: Padding;
  /** The plot area the padding leaves. */
  readonly plotArea: PlotArea;
}

const PADDING_SIDES = ['top', 'right', 'bottom', 'left'] as const;

function invalidOption(problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `chart options: ${problem}`);
}

function isPaddingValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Resolves the padding option to all four sides. `undefined` gives {@link DEFAULT_PADDING}.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` if a side isn't a finite number of 0 or more, or the
 *   option is neither a number nor an object.
 */
export function resolvePadding(option: PaddingOption | undefined): Padding {
  if (option === undefined) return DEFAULT_PADDING;
  if (typeof option === 'number') {
    if (!isPaddingValue(option)) throw invalidOption('"padding" must be a finite number of 0 or more.');
    return Object.freeze({ top: option, right: option, bottom: option, left: option });
  }
  if (typeof option !== 'object' || option === null) {
    throw invalidOption('"padding" must be a number or an object with top, right, bottom and left.');
  }
  const padding: Record<keyof Padding, number> = { ...DEFAULT_PADDING };
  for (const side of PADDING_SIDES) {
    const value = option[side];
    if (value === undefined) continue;
    if (!isPaddingValue(value)) throw invalidOption(`"padding.${side}" must be a finite number of 0 or more.`);
    padding[side] = value;
  }
  return Object.freeze(padding);
}

/**
 * Checks the background option, keeping `undefined`, which means the theme's background.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` if the option is neither a string nor `undefined`.
 */
export function checkBackground(option: string | undefined): string | undefined {
  if (option !== undefined && typeof option !== 'string') {
    throw invalidOption('"background" must be a CSS colour string.');
  }
  return option;
}

/**
 * Checks the pixel-ratio option, keeping `undefined`, which means the display's ratio.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` if the option isn't a finite number above 0.
 */
export function checkPixelRatio(option: number | undefined): number | undefined {
  if (option === undefined) return undefined;
  if (typeof option !== 'number' || !Number.isFinite(option) || option <= 0) {
    throw invalidOption('"pixelRatio" must be a finite number above 0.');
  }
  return option;
}

/**
 * Checks the `debugWebGL` option. `undefined` gives `false`.
 *
 * @throws {@link ChartGLError} `INVALID_DATA` if the option isn't a boolean.
 */
export function resolveDebugWebGL(option: boolean | undefined): boolean {
  if (option === undefined) return false;
  if (typeof option !== 'boolean') throw invalidOption('"debugWebGL" must be a boolean.');
  return option;
}

/**
 * The display's `devicePixelRatio`, read when called: the chart calls this when it's created,
 * never when the module loads (Architecture §4, React compatibility). 1 where there is none.
 */
export function readDevicePixelRatio(): number {
  const ratio: unknown = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/** Whether two paddings have the same value on every side. */
export function samePadding(a: Padding, b: Padding): boolean {
  return PADDING_SIDES.every((side) => a[side] === b[side]);
}

/** Computes the layout of a host `width` × `height` CSS pixels. */
export function computeLayout(width: number, height: number, padding: Padding, pixelRatio: number): ChartLayout {
  return Object.freeze({
    width,
    height,
    pixelRatio,
    padding,
    plotArea: Object.freeze({
      left: padding.left,
      top: padding.top,
      width: Math.max(0, width - padding.left - padding.right),
      height: Math.max(0, height - padding.top - padding.bottom),
    }),
  });
}
