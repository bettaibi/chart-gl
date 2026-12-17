import { ChartGLError } from '../data/chart-gl-error.js';
import { COLORMAP_LUT_SIZE, createColorLutTexture, lutBytes } from '../gl/color-lut.js';
import type { Rgba } from './clear-color.js';
import type { ColorLut, ColormapLut, PaletteLut, PluginGpu } from './plugin-api.js';
import { describePlugin, toPluginError } from './plugin-definition.js';
import {
  findColormap,
  resolveTheme,
  samePalette,
  sameTheme,
  type ChartTheme,
  type ThemeColormap,
  type ThemeSource,
} from './theme.js';
import { ColorResolver, parseColorWithD3, StyleProbe } from './theme-color.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** What a colour lookup texture is requested for: one plugin, its GPU access and its lifetime. */
export interface LutClient {
  readonly name: string;
  /** Aborts when the plugin is disposed: its LUTs are released then. */
  readonly signal: AbortSignal;
  readonly gpu: PluginGpu;
}

/** A computed `font-size` in CSS pixels, or `undefined` if it isn't a positive pixel length. */
function toPixels(computed: string | undefined): number | undefined {
  const match = computed === undefined ? null : /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)px$/i.exec(computed);
  if (match === null) return undefined;
  const size = Number.parseFloat(match[1]);
  return Number.isFinite(size) && size > 0 ? size : undefined;
}

/** The RGBA of a colour the theme normalised, which d3-color always reads. */
function normalizedRgba(css: string): Rgba {
  return parseColorWithD3(css)?.rgba ?? [0, 0, 0, 0];
}

/**
 * Resolves and holds a chart's theme (FEAT-008): from the host element's computed style when the
 * chart is created and on {@link ThemeController.refresh}, never per frame. It also resolves
 * plugins' own colours and colormaps the same way, and keeps the colour lookup textures plugins
 * request in step with the theme.
 */
export class ThemeController {
  readonly #host: HTMLElement;
  readonly #probe: StyleProbe;
  readonly #colors: ColorResolver;
  readonly #report: (error: ChartGLError) => void;
  readonly #followers = new Set<ColorLutImpl>();
  #theme: ChartTheme;

  /**
   * Resolves the theme at once.
   *
   * @param host - The chart's host element, whose computed style the theme is read from.
   * @param root - The host's shadow root, where values are parsed so they resolve as the chart's
   *   own elements would.
   * @param report - Receives runtime failures, and, in development builds, invalid theme values.
   */
  constructor(host: HTMLElement, root: ShadowRoot, report: (error: ChartGLError) => void) {
    this.#host = host;
    this.#probe = new StyleProbe(root);
    this.#colors = new ColorResolver(this.#probe);
    this.#report = report;
    this.#theme = this.#resolve();
  }

  /** The theme in effect. A new object each time it changes. */
  get theme(): ChartTheme {
    return this.#theme;
  }

  /**
   * Resolves the theme again from the host's current computed style. If anything changed, the
   * colour lookup textures that follow the theme are rebuilt, those whose colours changed only.
   *
   * @returns Whether the theme changed.
   */
  refresh(): boolean {
    const next = this.#resolve();
    if (sameTheme(next, this.#theme)) return false;
    this.#theme = next;
    for (const lut of [...this.#followers]) {
      try {
        lut.themeChanged();
      } catch (error) {
        this.#report(toPluginError(lut.owner, 'a colour lookup texture', error));
      }
    }
    return true;
  }

  /** Parses a CSS colour as the theme does. See `PluginContext.parseColor`. */
  parseColor(value: string): Rgba | undefined {
    return typeof value === 'string' ? this.#colors.resolve(value)?.rgba : undefined;
  }

  /**
   * A plugin's own palette, as the theme resolves its palette: `undefined` or an empty list gives
   * the theme's. An invalid entry takes the theme palette's colour at its position, reported in
   * development builds naming `subject`.
   */
  resolvePalette(colors: readonly string[] | undefined, subject: string): readonly string[] {
    const fallback = this.#theme.palette;
    if (colors === undefined) return fallback;
    if (!Array.isArray(colors)) {
      this.#develop(`${subject}: a colour list must be an array of CSS colours; the theme's palette is used.`);
      return fallback;
    }
    if (colors.length === 0) return fallback;
    return Object.freeze(
      colors.map((entry: unknown, index) => {
        const resolved = typeof entry === 'string' ? this.#colors.resolve(entry) : undefined;
        if (resolved !== undefined) return resolved.css;
        this.#develop(
          `${subject}: entry ${index + 1} of the colour list isn't a CSS colour the browser accepts; the theme palette's colour is used.`,
        );
        return fallback[index % fallback.length];
      }),
    );
  }

  /**
   * A plugin's own colormap: `undefined` gives the theme's. An unknown name gives the theme's too,
   * reported in development builds naming `subject`.
   */
  resolveColormap(name: string | undefined, subject: string): ThemeColormap {
    if (name === undefined) return this.#theme.colormap;
    const colormap = typeof name === 'string' ? findColormap(name) : undefined;
    if (colormap !== undefined) return colormap;
    this.#develop(`${subject}: the colormap name isn't a d3-scale-chromatic colormap; the theme's colormap is used.`);
    return this.#theme.colormap;
  }

  /** A palette lookup texture for a plugin. See `PluginContext.requestPaletteLut`. */
  paletteLut(client: LutClient, colors?: readonly string[]): PaletteLut {
    const subject = describePlugin(client.name);
    const lut = new PaletteLutImpl(client, (own) => this.resolvePalette(own, subject), (released) =>
      this.#followers.delete(released),
    );
    lut.setColors(colors);
    return this.#follow(lut, client);
  }

  /** A colormap lookup texture for a plugin. See `PluginContext.requestColormapLut`. */
  colormapLut(client: LutClient, colormap?: string): ColormapLut {
    const subject = describePlugin(client.name);
    const lut = new ColormapLutImpl(client, (own) => this.resolveColormap(own, subject), (released) =>
      this.#followers.delete(released),
    );
    lut.setColormap(colormap);
    return this.#follow(lut, client);
  }

  /**
   * Keeps a built LUT in step with the theme until it, or its plugin, is released, and rebuilds it
   * after a context restore.
   */
  #follow<T extends ColorLutImpl>(lut: T, client: LutClient): T {
    if (client.signal.aborted) {
      lut.release();
      return lut;
    }
    this.#followers.add(lut);
    client.signal.addEventListener('abort', () => lut.release(), { once: true });
    client.gpu.onRestore(() => lut.rebuild(), { signal: lut.signal });
    return lut;
  }

  #resolve(): ChartTheme {
    return this.#probe.use(() => {
      const computed = this.#host.ownerDocument.defaultView?.getComputedStyle(this.#host);
      const source: ThemeSource = {
        property: (name) => computed?.getPropertyValue(name).trim() ?? '',
        hostColor: computed?.color ?? '',
        hostFontFamily: computed?.fontFamily ?? '',
        color: (value) => this.#colors.resolve(value),
        fontFamily: (value) => (this.#probe.compute('font-family', value) === undefined ? undefined : value),
        fontSize: (value) => toPixels(this.#probe.compute('font-size', value)),
      };
      return resolveTheme(source, (problem) => this.#develop(problem));
    });
  }

  /** Reports an invalid theme value or plugin colour, in development builds only. */
  #develop(problem: string): void {
    if (process.env.NODE_ENV !== 'production') this.#report(new ChartGLError('INVALID_DATA', problem));
  }
}

/**
 * One colour lookup texture: a `size` × 1 RGBA8 texture, registered with its plugin's GPU access,
 * rebuilt when its colours change and after a context restore.
 */
abstract class ColorLutImpl implements ColorLut {
  /** The plugin it belongs to, for error messages. */
  readonly owner: string;
  readonly #gpu: PluginGpu;
  readonly #filter: number;
  readonly #onRelease: (lut: ColorLutImpl) => void;
  /** Aborts on release, removing the restore hook. */
  readonly #controller = new AbortController();
  #texture: WebGLTexture | undefined;
  #released = false;

  constructor(client: LutClient, filter: 'nearest' | 'linear', onRelease: (lut: ColorLutImpl) => void) {
    this.owner = client.name;
    this.#gpu = client.gpu;
    this.#filter = filter === 'nearest' ? client.gpu.gl.NEAREST : client.gpu.gl.LINEAR;
    this.#onRelease = onRelease;
  }

  get texture(): WebGLTexture | null {
    return this.#released || this.#gpu.contextLost || this.#texture === undefined ? null : this.#texture;
  }

  abstract get size(): number;

  /** Aborts when the LUT is released. */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    if (this.#texture !== undefined) this.#gpu.release(this.#texture);
    this.#texture = undefined;
    this.#controller.abort();
    this.#onRelease(this);
  }

  /** The theme changed: a LUT without colours of its own takes the new ones. */
  abstract themeChanged(): void;

  /** Rebuilds the texture after a context restore: the previous one died with the context. */
  rebuild(): void {
    this.#texture = undefined;
    if (!this.#released) this.#texture = createColorLutTexture(this.#gpu, this.bytes(), this.#filter);
  }

  /** The texels of the colours in effect. */
  protected abstract bytes(): Uint8Array;

  /**
   * Builds a texture for `bytes` and, once that succeeded, commits the new colours with `commit`
   * and deletes the previous texture. While the context is lost, it only commits: the restore
   * rebuilds. If building fails, the LUT keeps its previous colours and texture.
   */
  protected replace(bytes: Uint8Array, commit: () => void): void {
    if (this.#released) return;
    if (this.#gpu.contextLost) {
      commit();
      return;
    }
    const texture = createColorLutTexture(this.#gpu, bytes, this.#filter);
    const previous = this.#texture;
    this.#texture = texture;
    commit();
    if (previous !== undefined) this.#gpu.release(previous);
  }
}

class PaletteLutImpl extends ColorLutImpl implements PaletteLut {
  readonly #resolve: (colors: readonly string[] | undefined) => readonly string[];
  #following = true;
  #colors: readonly string[] = [];

  constructor(
    client: LutClient,
    resolve: (colors: readonly string[] | undefined) => readonly string[],
    onRelease: (lut: ColorLutImpl) => void,
  ) {
    super(client, 'nearest', onRelease);
    this.#resolve = resolve;
  }

  get colors(): readonly string[] {
    return this.#colors;
  }

  get size(): number {
    return this.#colors.length;
  }

  setColors(colors?: readonly string[]): void {
    const next = this.#resolve(colors);
    this.#following = colors === undefined || (Array.isArray(colors) && colors.length === 0);
    if (this.#colors.length > 0 && samePalette(next, this.#colors)) return;
    this.replace(lutBytes(next.map(normalizedRgba)), () => {
      this.#colors = next;
    });
  }

  themeChanged(): void {
    if (this.#following) this.setColors(undefined);
  }

  protected bytes(): Uint8Array {
    return lutBytes(this.#colors.map(normalizedRgba));
  }
}

class ColormapLutImpl extends ColorLutImpl implements ColormapLut {
  readonly #resolve: (name: string | undefined) => ThemeColormap;
  #following = true;
  #colormap: ThemeColormap | undefined;

  constructor(client: LutClient, resolve: (name: string | undefined) => ThemeColormap, onRelease: (lut: ColorLutImpl) => void) {
    super(client, 'linear', onRelease);
    this.#resolve = resolve;
  }

  get colormap(): ThemeColormap {
    // Set by the first setColormap(), which the controller calls before handing the LUT out.
    return this.#colormap as ThemeColormap;
  }

  get size(): number {
    return COLORMAP_LUT_SIZE;
  }

  setColormap(name?: string): void {
    const next = this.#resolve(name);
    this.#following = name === undefined;
    if (this.#colormap?.name === next.name) return;
    this.replace(sampleColormap(next), () => {
      this.#colormap = next;
    });
  }

  themeChanged(): void {
    if (this.#following) this.setColormap(undefined);
  }

  protected bytes(): Uint8Array {
    return sampleColormap(this.colormap);
  }
}

/** A colormap sampled at {@link COLORMAP_LUT_SIZE} evenly spaced values from 0 to 1, as texels. */
function sampleColormap(colormap: ThemeColormap): Uint8Array {
  const colors: Rgba[] = [];
  for (let index = 0; index < COLORMAP_LUT_SIZE; index++) {
    colors.push(normalizedRgba(colormap.interpolate(index / (COLORMAP_LUT_SIZE - 1))));
  }
  return lutBytes(colors);
}
