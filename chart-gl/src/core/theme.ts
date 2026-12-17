// The chart theme (FEAT-008): what the documented `--chartgl-*` custom properties resolve to, with
// their defaults. Resolution reads raw values through a `ThemeSource`, so the rules here don't
// depend on how the browser computes styles.
import * as chromatic from 'd3-scale-chromatic';

import { parseColorWithD3, type ResolvedColor } from './theme-color.js';

/**
 * The colours of one kind of floating surface drawn over the chart: a panel with a background, a
 * border and text.
 */
export interface ThemeOverlayColors {
  /** The surface's fill. */
  readonly background: string;
  /** The surface's border. */
  readonly borderColor: string;
  /** Text on the surface. */
  readonly textColor: string;
}

/**
 * A continuous colormap: maps a normalised value to a colour. Named by a
 * [d3-scale-chromatic](https://d3js.org/d3-scale-chromatic) interpolator.
 */
export interface ThemeColormap {
  /** The d3-scale-chromatic interpolator's name, such as `interpolateViridis`. */
  readonly name: string;
  /**
   * The colour at `t`, a CSS colour string. `t` runs from 0 to 1; values outside that range are
   * clamped, and `NaN` counts as 0.
   */
  interpolate(t: number): string;
}

/**
 * A chart's resolved theme: the values of its `--chartgl-*` CSS custom properties, or their
 * defaults, as the chart read them from its host element's computed style. Plugins read it through
 * `PluginContext.theme` and use it for every visual default; their own options override it for
 * that plugin only.
 *
 * **Setting the properties.** Set them in CSS on the chart's host element or on any ancestor, such
 * as `:root` for a page-wide theme or a `.dark` class for dark mode. They inherit like any custom
 * property, and reach into the chart's shadow root.
 *
 * **When they're read.** When the chart is created, and again when the host app calls
 * `refreshTheme()`. The chart doesn't watch CSS: after changing the properties, for example when
 * switching to dark mode, call `refreshTheme()`. Until then, GPU-drawn colours keep the old values,
 * while DOM styled with `var(--chartgl-…)` may already show the new ones.
 *
 * **Colours** accept any CSS colour syntax the browser supports, including `oklch()` and
 * space-separated `rgb()` and `hsl()`. The theme holds them normalised to sRGB, as `rgb(r, g, b)`
 * or `rgba(r, g, b, a)`; colours outside the sRGB gamut are mapped into it. A value that isn't a
 * valid colour falls back to the property's default, and development builds report it through the
 * chart's `error` event as `INVALID_DATA`, naming the property.
 *
 * Each property, its field and its default:
 *
 * | Custom property | Field | Default |
 * |---|---|---|
 * | `--chartgl-background` | `background` | `transparent` |
 * | `--chartgl-text-color` | `textColor` | the host element's computed `color` |
 * | `--chartgl-axis-color` | `axisColor` | the text colour |
 * | `--chartgl-grid-color` | `gridColor` | `#e5e7eb` |
 * | `--chartgl-overlay-background` | `overlay.background` | `#ffffff` |
 * | `--chartgl-overlay-border-color` | `overlay.borderColor` | `#cccccc` |
 * | `--chartgl-overlay-text-color` | `overlay.textColor` | `#333333` |
 * | `--chartgl-tooltip-background` | `tooltip.background` | the overlay background |
 * | `--chartgl-tooltip-border-color` | `tooltip.borderColor` | the overlay border colour |
 * | `--chartgl-tooltip-text-color` | `tooltip.textColor` | the overlay text colour |
 * | `--chartgl-legend-background` | `legend.background` | the overlay background |
 * | `--chartgl-legend-border-color` | `legend.borderColor` | the overlay border colour |
 * | `--chartgl-legend-text-color` | `legend.textColor` | the overlay text colour |
 * | `--chartgl-focus-ring-color` | `focusRingColor` | `#4285f4` |
 * | `--chartgl-font-family` | `fontFamily` | the host element's computed `font-family` |
 * | `--chartgl-font-size` | `fontSize` | `12px` |
 * | `--chartgl-palette` | `palette` | d3's `schemeTableau10` |
 * | `--chartgl-colormap` | `colormap` | `viridis` |
 * | `--chartgl-fill-opacity` | `fillOpacity` | `0.4` |
 * | `--chartgl-dim-opacity` | `dimOpacity` | `0.15` |
 *
 * @example
 * ```css
 * :root {
 *   --chartgl-text-color: #1f2937;
 *   --chartgl-grid-color: #e5e7eb;
 *   --chartgl-palette: #2563eb, #db2777, #16a34a;
 *   --chartgl-colormap: magma;
 * }
 * .dark {
 *   --chartgl-text-color: oklch(0.93 0.01 260);
 *   --chartgl-grid-color: rgb(255 255 255 / 15%);
 *   --chartgl-overlay-background: #111827;
 *   --chartgl-overlay-text-color: #f9fafb;
 * }
 * ```
 */
export interface ChartTheme {
  /**
   * `--chartgl-background`: fills the whole chart, beneath everything it draws. The chart's
   * `background` option overrides it.
   *
   * @defaultValue `transparent`, as `rgba(0, 0, 0, 0)`.
   */
  readonly background: string;
  /**
   * `--chartgl-text-color`: text drawn on the chart, such as tick labels and axis titles.
   *
   * @defaultValue the host element's computed `color`, so the chart takes the surrounding text
   * colour.
   */
  readonly textColor: string;
  /**
   * `--chartgl-axis-color`: axis lines and ticks.
   *
   * @defaultValue the text colour.
   */
  readonly axisColor: string;
  /**
   * `--chartgl-grid-color`: grid lines.
   *
   * @defaultValue `#e5e7eb`.
   */
  readonly gridColor: string;
  /**
   * `--chartgl-overlay-background`, `--chartgl-overlay-border-color` and
   * `--chartgl-overlay-text-color`: panels drawn over the chart, such as a range selector's
   * statistics or a range handle's labels. The tooltip and the legend default to these too.
   *
   * @defaultValue background `#ffffff`, border `#cccccc`, text `#333333`.
   */
  readonly overlay: ThemeOverlayColors;
  /**
   * `--chartgl-tooltip-background`, `--chartgl-tooltip-border-color` and
   * `--chartgl-tooltip-text-color`: the tooltip panel.
   *
   * @defaultValue the overlay colours.
   */
  readonly tooltip: ThemeOverlayColors;
  /**
   * `--chartgl-legend-background`, `--chartgl-legend-border-color` and
   * `--chartgl-legend-text-color`: the legend.
   *
   * @defaultValue the overlay colours.
   */
  readonly legend: ThemeOverlayColors;
  /**
   * `--chartgl-focus-ring-color`: the visible focus indicator of keyboard-operable controls, such
   * as legend items and range handles.
   *
   * @defaultValue `#4285f4`.
   */
  readonly focusRingColor: string;
  /**
   * `--chartgl-font-family`: a CSS `font-family` list for text the chart draws.
   *
   * @defaultValue the host element's computed `font-family`.
   */
  readonly fontFamily: string;
  /**
   * `--chartgl-font-size`: the base size of text the chart draws, in CSS pixels. The property takes
   * any CSS length, such as `12px` or `0.75rem`, which the browser converts to pixels; relative
   * units resolve against the host element's font size. A value that isn't a positive length falls
   * back to the default, reported in development builds.
   *
   * @defaultValue `12`.
   */
  readonly fontSize: number;
  /**
   * `--chartgl-palette`: the categorical palette, an ordered list of colours separated by commas,
   * such as `--chartgl-palette: #2563eb, rgb(219 39 119), oklch(0.6 0.2 145)`. A series without a
   * colour of its own takes the colour at its position among the chart's series, and chart types
   * that colour by category take category colours from it. Colours repeat in order when there are
   * more series or categories than colours.
   *
   * An empty list counts as unset. An entry that isn't a valid colour is replaced by the default
   * palette's colour at that position, reported in development builds.
   *
   * @defaultValue d3-scale-chromatic's `schemeTableau10`.
   */
  readonly palette: readonly string[];
  /**
   * `--chartgl-colormap`: the default continuous colormap, for charts that colour by value, such as
   * heatmaps. Named by a d3-scale-chromatic interpolator, with or without its `interpolate` prefix
   * and in any case: `viridis`, `magma`, `RdBu`, `interpolateTurbo`. Quotes are allowed. An unknown
   * name falls back to the default, reported in development builds.
   *
   * @defaultValue `viridis`.
   */
  readonly colormap: ThemeColormap;
  /**
   * `--chartgl-fill-opacity`: the opacity of filled marks, such as the areas of `areaChart`, from 0
   * (transparent) to 1 (opaque), multiplied with the fill colour's own alpha. Below 1, overlapping
   * areas stay distinguishable. The property takes a number from 0 to 1 or a percentage from 0% to
   * 100%, such as `0.25` or `25%`. Any other value falls back to the default, reported in development
   * builds. Chart types' own opacity options override it.
   *
   * @defaultValue `0.4`.
   */
  readonly fillOpacity: number;
  /**
   * `--chartgl-dim-opacity`: while points are selected, what the opacity of the points that aren't
   * selected is multiplied by, from 0 (hidden) to 1 (not dimmed), so the selection stands out
   * (FEAT-024). The property takes a number from 0 to 1 or a percentage from 0% to 100%, as
   * `--chartgl-fill-opacity` does. Any other value falls back to the default, reported in
   * development builds. `chartSelect`'s `dimOpacity` option overrides it.
   *
   * @defaultValue `0.15`.
   */
  readonly dimOpacity: number;
}

/** The theme's custom properties, by field. */
export const THEME_PROPERTIES = Object.freeze({
  background: '--chartgl-background',
  textColor: '--chartgl-text-color',
  axisColor: '--chartgl-axis-color',
  gridColor: '--chartgl-grid-color',
  overlayBackground: '--chartgl-overlay-background',
  overlayBorderColor: '--chartgl-overlay-border-color',
  overlayTextColor: '--chartgl-overlay-text-color',
  tooltipBackground: '--chartgl-tooltip-background',
  tooltipBorderColor: '--chartgl-tooltip-border-color',
  tooltipTextColor: '--chartgl-tooltip-text-color',
  legendBackground: '--chartgl-legend-background',
  legendBorderColor: '--chartgl-legend-border-color',
  legendTextColor: '--chartgl-legend-text-color',
  focusRingColor: '--chartgl-focus-ring-color',
  fontFamily: '--chartgl-font-family',
  fontSize: '--chartgl-font-size',
  palette: '--chartgl-palette',
  colormap: '--chartgl-colormap',
  fillOpacity: '--chartgl-fill-opacity',
  dimOpacity: '--chartgl-dim-opacity',
} as const);

const DEFAULT_BACKGROUND = 'transparent';
const DEFAULT_GRID_COLOR = '#e5e7eb';
const DEFAULT_OVERLAY_BACKGROUND = '#ffffff';
const DEFAULT_OVERLAY_BORDER_COLOR = '#cccccc';
const DEFAULT_OVERLAY_TEXT_COLOR = '#333333';
const DEFAULT_FOCUS_RING_COLOR = '#4285f4';
/** The text colour when the host's computed `color` can't be read, as outside a document. */
const FALLBACK_TEXT_COLOR = '#000000';
/** The font family when the host's computed `font-family` can't be read. */
const FALLBACK_FONT_FAMILY = 'sans-serif';
/** The default {@link ChartTheme.fontSize}, in CSS pixels. */
export const DEFAULT_FONT_SIZE = 12;
/** The default {@link ChartTheme.fillOpacity}. */
export const DEFAULT_FILL_OPACITY = 0.4;
/** The default {@link ChartTheme.dimOpacity}. */
export const DEFAULT_DIM_OPACITY = 0.15;
/** The default {@link ChartTheme.colormap}'s interpolator. */
const DEFAULT_COLORMAP = 'interpolateViridis';

/** A colour the defaults are written in, normalised. Defaults are d3-readable by construction. */
function normalized(value: string): string {
  return (parseColorWithD3(value) as ResolvedColor).css;
}

let defaultPaletteCache: readonly string[] | undefined;

/**
 * The default categorical palette: d3-scale-chromatic's `schemeTableau10`, normalised to `rgb()`
 * strings as every theme colour is. Computed on first use, never at module load.
 */
export function defaultPalette(): readonly string[] {
  defaultPaletteCache ??= Object.freeze(chromatic.schemeTableau10.map(normalized));
  return defaultPaletteCache;
}

type Interpolator = (t: number) => string;

let interpolatorIndex: ReadonlyMap<string, { readonly name: string; readonly interpolate: Interpolator }> | undefined;

/** A colormap name as looked up: lower case, without prefix, separators or quotes. */
function colormapKey(name: string): string {
  return name
    .trim()
    .replace(/^(["'])(.*)\1$/s, '$2')
    .trim()
    .toLowerCase()
    .replace(/^(interpolate|scheme)/, '')
    .replace(/[\s_-]/g, '');
}

function interpolators(): ReadonlyMap<string, { readonly name: string; readonly interpolate: Interpolator }> {
  if (interpolatorIndex === undefined) {
    const index = new Map<string, { name: string; interpolate: Interpolator }>();
    for (const [name, value] of Object.entries(chromatic)) {
      if (name.startsWith('interpolate') && typeof value === 'function') {
        index.set(colormapKey(name), { name, interpolate: value as Interpolator });
      }
    }
    interpolatorIndex = index;
  }
  return interpolatorIndex;
}

const colormapCache = new Map<string, ThemeColormap>();

/**
 * The colormap a name designates: a d3-scale-chromatic interpolator name, with or without its
 * `interpolate` (or a sequential scheme's `scheme`) prefix, in any case, optionally quoted.
 *
 * @returns The colormap, or `undefined` if no interpolator has that name.
 */
export function findColormap(name: string): ThemeColormap | undefined {
  const entry = interpolators().get(colormapKey(name));
  if (entry === undefined) return undefined;
  let colormap = colormapCache.get(entry.name);
  if (colormap === undefined) {
    const { interpolate } = entry;
    colormap = Object.freeze({
      name: entry.name,
      interpolate: (t: number) => interpolate(Number.isNaN(t) ? 0 : Math.min(1, Math.max(0, t))),
    });
    colormapCache.set(entry.name, colormap);
  }
  return colormap;
}

/** The default {@link ChartTheme.colormap}: viridis. */
export function defaultColormap(): ThemeColormap {
  return findColormap(DEFAULT_COLORMAP) as ThemeColormap;
}

/**
 * Splits a list of colours at its top-level commas, so commas inside `rgb(…)` don't split it.
 * Empty entries are dropped.
 */
export function splitColorList(value: string): string[] {
  const entries: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character === '(') depth += 1;
    else if (character === ')') depth = Math.max(0, depth - 1);
    else if (character === ',' && depth === 0) {
      entries.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  entries.push(value.slice(start).trim());
  return entries.filter((entry) => entry !== '');
}

/** Where the theme's raw values come from: the host element's computed style, through the browser. */
export interface ThemeSource {
  /** A custom property's computed value on the host, trimmed: `''` when it isn't set. */
  property(name: string): string;
  /** The host's computed `color`. */
  readonly hostColor: string;
  /** The host's computed `font-family`. */
  readonly hostFontFamily: string;
  /** Parses a colour, or `undefined` if it isn't one. */
  color(value: string): ResolvedColor | undefined;
  /** `value` if the browser accepts it as a `font-family`, else `undefined`. */
  fontFamily(value: string): string | undefined;
  /** `value` as a `font-size` in CSS pixels, or `undefined` if it isn't a positive length. */
  fontSize(value: string): number | undefined;
}

/**
 * Resolves the theme from `source`. Every property not set takes its default. A value that isn't
 * valid takes the default too, and `report` receives a message naming the property, never the
 * value.
 */
export function resolveTheme(source: ThemeSource, report: (problem: string) => void): ChartTheme {
  const invalid = (property: string, what: string): void =>
    report(`theme: ${property} isn't ${what}; the default is used.`);

  const color = (property: string, fallback: string): string => {
    const raw = source.property(property);
    if (raw === '') return fallback;
    const resolved = source.color(raw);
    if (resolved !== undefined) return resolved.css;
    invalid(property, 'a CSS colour the browser accepts');
    return fallback;
  };

  const overlayColors = (
    background: string,
    borderColor: string,
    textColor: string,
    defaults: ThemeOverlayColors,
  ): ThemeOverlayColors =>
    Object.freeze({
      background: color(background, defaults.background),
      borderColor: color(borderColor, defaults.borderColor),
      textColor: color(textColor, defaults.textColor),
    });

  const P = THEME_PROPERTIES;
  const textColor = color(P.textColor, source.color(source.hostColor)?.css ?? normalized(FALLBACK_TEXT_COLOR));
  const overlay = overlayColors(P.overlayBackground, P.overlayBorderColor, P.overlayTextColor, {
    background: normalized(DEFAULT_OVERLAY_BACKGROUND),
    borderColor: normalized(DEFAULT_OVERLAY_BORDER_COLOR),
    textColor: normalized(DEFAULT_OVERLAY_TEXT_COLOR),
  });

  return Object.freeze({
    background: color(P.background, normalized(DEFAULT_BACKGROUND)),
    textColor,
    axisColor: color(P.axisColor, textColor),
    gridColor: color(P.gridColor, normalized(DEFAULT_GRID_COLOR)),
    overlay,
    tooltip: overlayColors(P.tooltipBackground, P.tooltipBorderColor, P.tooltipTextColor, overlay),
    legend: overlayColors(P.legendBackground, P.legendBorderColor, P.legendTextColor, overlay),
    focusRingColor: color(P.focusRingColor, normalized(DEFAULT_FOCUS_RING_COLOR)),
    fontFamily: resolveFontFamily(source, invalid),
    fontSize: resolveFontSize(source, invalid),
    palette: resolvePalette(source, report),
    colormap: resolveColormap(source, invalid),
    fillOpacity: resolveOpacity(source, invalid, THEME_PROPERTIES.fillOpacity, DEFAULT_FILL_OPACITY),
    dimOpacity: resolveOpacity(source, invalid, THEME_PROPERTIES.dimOpacity, DEFAULT_DIM_OPACITY),
  });
}

function resolveFontFamily(source: ThemeSource, invalid: (property: string, what: string) => void): string {
  const fallback = source.hostFontFamily.trim() || FALLBACK_FONT_FAMILY;
  const raw = source.property(THEME_PROPERTIES.fontFamily);
  if (raw === '') return fallback;
  const family = source.fontFamily(raw);
  if (family !== undefined) return family;
  invalid(THEME_PROPERTIES.fontFamily, 'a CSS font-family the browser accepts');
  return fallback;
}

function resolveFontSize(source: ThemeSource, invalid: (property: string, what: string) => void): number {
  const raw = source.property(THEME_PROPERTIES.fontSize);
  if (raw === '') return DEFAULT_FONT_SIZE;
  const size = source.fontSize(raw);
  if (size !== undefined) return size;
  invalid(THEME_PROPERTIES.fontSize, 'a positive CSS length');
  return DEFAULT_FONT_SIZE;
}

/** A number from 0 to 1, or a percentage from 0% to 100%, as CSS writes opacities. */
const OPACITY_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;

/** An opacity property: a number from 0 to 1 or a percentage, else the default, reported. */
function resolveOpacity(
  source: ThemeSource,
  invalid: (property: string, what: string) => void,
  property: string,
  fallback: number,
): number {
  const raw = source.property(property);
  if (raw === '') return fallback;
  if (OPACITY_PATTERN.test(raw)) {
    const value = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    if (value >= 0 && value <= 1) return value;
  }
  invalid(property, 'a number from 0 to 1 or a percentage from 0% to 100%');
  return fallback;
}

function resolvePalette(source: ThemeSource, report: (problem: string) => void): readonly string[] {
  const fallback = defaultPalette();
  const entries = splitColorList(source.property(THEME_PROPERTIES.palette));
  if (entries.length === 0) return fallback;
  return Object.freeze(
    entries.map((entry, index) => {
      const resolved = source.color(entry);
      if (resolved !== undefined) return resolved.css;
      report(
        `theme: entry ${index + 1} of ${THEME_PROPERTIES.palette} isn't a CSS colour the browser accepts; the default palette's colour is used.`,
      );
      return fallback[index % fallback.length];
    }),
  );
}

function resolveColormap(source: ThemeSource, invalid: (property: string, what: string) => void): ThemeColormap {
  const raw = source.property(THEME_PROPERTIES.colormap);
  if (raw === '') return defaultColormap();
  const colormap = findColormap(raw);
  if (colormap !== undefined) return colormap;
  invalid(THEME_PROPERTIES.colormap, 'the name of a d3-scale-chromatic colormap');
  return defaultColormap();
}

function sameOverlay(a: ThemeOverlayColors, b: ThemeOverlayColors): boolean {
  return a.background === b.background && a.borderColor === b.borderColor && a.textColor === b.textColor;
}

/** Whether two palettes hold the same colours in the same order. */
export function samePalette(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((color, index) => color === b[index]);
}

/** Whether two themes resolve to the same values. */
export function sameTheme(a: ChartTheme, b: ChartTheme): boolean {
  return (
    a.background === b.background &&
    a.textColor === b.textColor &&
    a.axisColor === b.axisColor &&
    a.gridColor === b.gridColor &&
    sameOverlay(a.overlay, b.overlay) &&
    sameOverlay(a.tooltip, b.tooltip) &&
    sameOverlay(a.legend, b.legend) &&
    a.focusRingColor === b.focusRingColor &&
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    samePalette(a.palette, b.palette) &&
    a.colormap.name === b.colormap.name &&
    a.fillOpacity === b.fillOpacity &&
    a.dimOpacity === b.dimOpacity
  );
}
