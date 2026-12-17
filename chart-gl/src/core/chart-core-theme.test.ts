import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore, type ChartCoreInit } from './chart-core.js';
import {
  createHost,
  inheritCustomProperties,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import { installFakeWebGL, type FakeGl, type FakeWebGLSetup } from './fake-webgl.test-helpers.js';
import type { ChartGLPlugin, ChartTheme, ColormapLut, PaletteLut, PluginContext } from './plugin-api.js';
import { gpuPlugin, testPlugin } from './plugin-host.test-helpers.js';
import { defaultPalette } from './theme.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(() => {
  resetChartTestEnvironment();
  document.documentElement.removeAttribute('style');
});

/** A 400 × 300 host in the document, with `properties` set on it as inline custom properties. */
function themedHost(properties: Record<string, string> = {}) {
  const host = createHost(400, 300);
  for (const [name, value] of Object.entries(properties)) host.element.style.setProperty(name, value);
  return host;
}

/** A chart on `host`, collecting every error it reports from the start of its constructor. */
function chartOn(host: HTMLElement, init: ChartCoreInit = {}) {
  const errors: ChartGLError[] = [];
  const chart = new ChartCore(host, { ...init, onError: (error) => errors.push(error) });
  return { chart, errors };
}

/** Sets custom properties on `element`, as a page switching theme would. */
function setProperties(element: HTMLElement, properties: Record<string, string>): void {
  for (const [name, value] of Object.entries(properties)) element.style.setProperty(name, value);
}

/** A decoration that draws an SVG line and an HTML label from the theme, and restyles on `theme`. */
function themedDecoration(name = 'decoration') {
  const drawn: { line?: SVGLineElement; label?: HTMLDivElement } = {};
  const themes: ChartTheme[] = [];
  const plugin = testPlugin(name, {
    kind: 'decoration',
    install: (ctx) => {
      const line = ctx.svgGroup.ownerDocument.createElementNS(SVG_NS, 'line');
      const label = ctx.htmlContainer.ownerDocument.createElement('div');
      const style = (theme: ChartTheme) => {
        line.setAttribute('stroke', theme.gridColor);
        label.style.setProperty('color', theme.textColor);
      };
      style(ctx.theme);
      ctx.svgGroup.append(line);
      ctx.htmlContainer.append(label);
      ctx.on('theme', (theme) => {
        themes.push(theme);
        style(theme);
      });
      Object.assign(drawn, { line, label });
    },
  });
  return Object.assign(plugin, { drawn, themes });
}

/** A GPU plugin that requests a palette and a colormap LUT, optionally with its own colormap. */
function lutPlugin(name: string, options: { colormap?: string; colors?: readonly string[] } = {}) {
  const luts: { palette?: PaletteLut; colormap?: ColormapLut } = {};
  const contexts: PluginContext[] = [];
  const plugin = gpuPlugin(name, {
    install: (_gpu, ctx) => {
      contexts.push(ctx);
      luts.palette = ctx.requestPaletteLut(options.colors);
      luts.colormap = ctx.requestColormapLut(options.colormap);
      return {
        update: (next: { colormap?: string }) => luts.colormap!.setColormap(next.colormap),
      };
    },
  });
  return Object.assign(plugin, { luts, contexts });
}

/** A GPU chart with `plugins`, after its first frame. */
function gpuChart(plugins: readonly ChartGLPlugin[], properties: Record<string, string> = {}, setup: FakeWebGLSetup = {}) {
  const webgl = installFakeWebGL(setup);
  const host = themedHost(properties);
  const { chart, errors } = chartOn(host.element, { plugins, padding: 0, pixelRatio: 1 });
  env.frames.flush();
  return { webgl, host, chart, errors, fake: webgl.contexts[0] as FakeGl };
}

/** A texture's texels as `[r, g, b, a]` arrays. */
function texels(fake: FakeGl, texture: WebGLTexture | null): number[][] {
  const data = fake.textureData(texture);
  if (data === undefined) return [];
  return Array.from({ length: data.length / 4 }, (_, index) => [...data.subarray(index * 4, index * 4 + 4)]);
}

describe('theme: resolution at mount', () => {
  it('reads the --chartgl-* properties set on the host', () => {
    const host = themedHost({ '--chartgl-text-color': '#111111', '--chartgl-grid-color': 'rgb(1, 2, 3)' });

    const { chart, errors } = chartOn(host.element);

    expect(chart.theme.textColor).toBe('rgb(17, 17, 17)');
    expect(chart.theme.gridColor).toBe('rgb(1, 2, 3)');
    expect(errors).toEqual([]);
  });

  it('reads properties inherited from :root and from ancestors, and a value on the host overrides them', () => {
    inheritCustomProperties();
    document.documentElement.style.setProperty('--chartgl-text-color', '#0000ff');
    document.documentElement.style.setProperty('--chartgl-grid-color', '#00ff00');
    const section = document.createElement('section');
    section.style.setProperty('--chartgl-axis-color', '#ff0000');
    document.body.append(section);
    const host = themedHost({ '--chartgl-grid-color': '#000000' });
    section.append(host.element);

    const { chart } = chartOn(host.element);

    expect(chart.theme.textColor).toBe('rgb(0, 0, 255)');
    expect(chart.theme.axisColor).toBe('rgb(255, 0, 0)');
    expect(chart.theme.gridColor).toBe('rgb(0, 0, 0)');
  });

  it('gives plugins the page colours at install: text and grid lines drawn from the theme use them', () => {
    inheritCustomProperties();
    document.documentElement.style.setProperty('--chartgl-text-color', 'rgb(10, 10, 10)');
    document.documentElement.style.setProperty('--chartgl-grid-color', 'rgb(200, 200, 200)');
    const decoration = themedDecoration();

    chartOn(themedHost().element, { plugins: [decoration] });

    expect(decoration.drawn.line!.getAttribute('stroke')).toBe('rgb(200, 200, 200)');
    expect(decoration.drawn.label!.style.getPropertyValue('color')).toBe('rgb(10, 10, 10)');
  });

  it("takes the host's computed colour as the text colour when no property is set", () => {
    const host = themedHost();
    host.element.style.setProperty('color', 'rgb(10, 20, 30)');

    expect(chartOn(host.element).chart.theme.textColor).toBe('rgb(10, 20, 30)');
  });

  it('resolves for a chart with no series, its background taken from the theme', () => {
    const host = themedHost({ '--chartgl-background': 'rgb(1, 2, 3)' });

    const { chart, errors } = chartOn(host.element);

    expect(chart.listSeries()).toEqual([]);
    expect(chart.background).toBe('rgb(1, 2, 3)');
    const background = host.element.shadowRoot!.querySelector<HTMLElement>('.background')!;
    expect(background.style.backgroundColor).toBe('');
    expect(getComputedStyle(background).backgroundColor).toBe('rgb(1, 2, 3)');
    expect(errors).toEqual([]);
  });

  it("lets the background option override the theme's background", () => {
    const host = themedHost({ '--chartgl-background': 'rgb(1, 2, 3)' });

    const { chart } = chartOn(host.element, { background: 'rgb(9, 9, 9)' });

    expect(chart.background).toBe('rgb(9, 9, 9)');
    expect(chart.theme.background).toBe('rgb(1, 2, 3)');
  });

  it('never reads styles during frames: only at mount and on refreshTheme()', () => {
    const { chart } = chartOn(themedHost().element);
    chart.addSeries({ id: 'a', data: { x: [1, 2], y: [1, 2] } });
    const reads = vi.spyOn(window, 'getComputedStyle');

    env.frames.flush();
    chart.update();
    env.frames.flush();

    expect(reads).not.toHaveBeenCalled();
  });
});

describe('theme: series and category colours', () => {
  const palette = { '--chartgl-palette': '#ff0000, #00ff00, #0000ff' };
  const series = (id: string, color?: string) => ({ id, color, data: { x: [], y: [] } });

  it('gives uncoloured series the palette colours in series order', () => {
    const { chart } = chartOn(themedHost(palette).element);

    for (const id of ['a', 'b', 'c']) chart.addSeries(series(id));

    expect(chart.listSeries().map((entry) => entry.color)).toEqual(['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)']);
  });

  it('keeps an explicit colour whatever the palette, counting it for the positions of the others', () => {
    const { chart } = chartOn(themedHost(palette).element);

    chart.addSeries(series('a', '#123456'));
    chart.addSeries(series('b'));
    chart.addSeries(series('c'));

    expect(chart.listSeries().map((entry) => entry.color)).toEqual(['#123456', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)']);
  });

  it('repeats the palette in order when there are more series than colours', () => {
    const { chart } = chartOn(themedHost({ '--chartgl-palette': 'red, blue' }).element);

    for (const id of ['a', 'b', 'c']) chart.addSeries(series(id));

    expect(chart.getSeries('c')!.color).toBe('rgb(255, 0, 0)');
  });

  it('gives a single uncoloured series the first palette colour', () => {
    const { chart } = chartOn(themedHost().element);

    chart.addSeries(series('only'));

    expect(chart.getSeries('only')!.color).toBe(defaultPalette()[0]);
  });
});

describe('theme: refreshTheme()', () => {
  it('re-reads changed properties and updates SVG, HTML and series colours, then redraws once', () => {
    const decoration = themedDecoration();
    const host = themedHost({ '--chartgl-grid-color': '#eeeeee', '--chartgl-palette': 'red, blue' });
    const { chart } = chartOn(host.element, { plugins: [decoration] });
    chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    env.frames.flush();

    setProperties(host.element, {
      '--chartgl-grid-color': '#333333',
      '--chartgl-text-color': '#fafafa',
      '--chartgl-palette': 'yellow, blue',
    });
    chart.refreshTheme();

    expect(chart.theme.gridColor).toBe('rgb(51, 51, 51)');
    expect(decoration.themes).toEqual([chart.theme]);
    expect(decoration.drawn.line!.getAttribute('stroke')).toBe('rgb(51, 51, 51)');
    expect(decoration.drawn.label!.style.getPropertyValue('color')).toBe('rgb(250, 250, 250)');
    expect(chart.getSeries('a')!.color).toBe('rgb(255, 255, 0)');
    expect(env.frames.flush()).toBe(1);
  });

  it('sends plugins the theme signal after the series style changes, with the theme ctx.theme returns', () => {
    const order: string[] = [];
    let context: PluginContext | undefined;
    const plugin = testPlugin('watcher', {
      install: (ctx) => {
        context = ctx;
        ctx.on('data', (signal) => order.push(`${signal.type} ${signal.seriesId}`));
        ctx.on('theme', (theme) => order.push(theme === ctx.theme ? 'theme (current)' : 'theme (stale)'));
      },
    });
    const host = themedHost();
    const { chart } = chartOn(host.element, { plugins: [plugin] });
    chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    const before = context!.theme;
    order.length = 0;

    host.element.style.setProperty('--chartgl-palette', 'red');
    chart.refreshTheme();

    expect(order).toEqual(['style a', 'theme (current)']);
    expect(context!.theme).not.toBe(before);
    expect(context!.theme).toBe(chart.theme);
  });

  it("sends no theme signal when nothing changed, but still redraws", () => {
    const decoration = themedDecoration();
    const { chart } = chartOn(themedHost({ '--chartgl-grid-color': '#eee' }).element, { plugins: [decoration] });
    const before = chart.theme;
    env.frames.flush();

    chart.refreshTheme();

    expect(decoration.themes).toEqual([]);
    expect(chart.theme).toBe(before);
    expect(env.frames.flush()).toBe(1);
  });

  it('throws CHART_DISPOSED after dispose in development builds', () => {
    const { chart } = chartOn(themedHost().element);
    chart.dispose();

    expect(() => chart.refreshTheme()).toThrow(expect.objectContaining({ code: 'CHART_DISPOSED' }));
  });

  it('does nothing after dispose in production builds', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const host = themedHost();
    const { chart } = chartOn(host.element);
    chart.dispose();
    const reads = vi.spyOn(window, 'getComputedStyle');

    expect(() => chart.refreshTheme()).not.toThrow();
    expect(reads).not.toHaveBeenCalled();
    expect(env.frames.pending).toBe(0);
  });
});

describe('theme: plugin context', () => {
  it('parses colours as the theme does, for GPU uniforms', () => {
    const plugin = testPlugin('reader');
    chartOn(themedHost().element, { plugins: [plugin] });
    const [ctx] = plugin.contexts;

    expect(ctx.parseColor('#ff0000')).toEqual([1, 0, 0, 1]);
    expect(ctx.parseColor('rgba(0, 0, 255, 0.5)')).toEqual([0, 0, 1, 0.5]);
    expect(ctx.parseColor('nope')).toBeUndefined();
  });

  it("resolves a plugin's own colormap for that plugin only, while others keep the theme's", () => {
    const heatmap = testPlugin('heatmap');
    const scatter = testPlugin('scatter');
    chartOn(themedHost({ '--chartgl-colormap': 'magma' }).element, { plugins: [heatmap, scatter] });

    expect(heatmap.contexts[0].resolveColormap('turbo').name).toBe('interpolateTurbo');
    expect(scatter.contexts[0].resolveColormap().name).toBe('interpolateMagma');
    expect(scatter.contexts[0].theme.colormap.name).toBe('interpolateMagma');
  });

  it("falls back to the theme's colormap for an unknown name, reporting it in development naming the plugin", () => {
    const plugin = testPlugin('heatmap');
    const { errors } = chartOn(themedHost().element, { plugins: [plugin] });

    expect(plugin.contexts[0].resolveColormap('rainbowish').name).toBe('interpolateViridis');
    expect(errors).toEqual([expect.objectContaining({ code: 'INVALID_DATA' })]);
    expect(errors[0].message).toBe(
      'plugin "heatmap": the colormap name isn\'t a d3-scale-chromatic colormap; the theme\'s colormap is used.',
    );
  });

  it("resolves a plugin's own colours, an invalid entry taking the theme palette's colour, an empty list the theme's", () => {
    const plugin = testPlugin('pie');
    const { chart, errors } = chartOn(themedHost({ '--chartgl-palette': 'red, green, blue' }).element, {
      plugins: [plugin],
    });
    const [ctx] = plugin.contexts;

    expect(ctx.resolvePalette(['#000000', 'private-label'])).toEqual(['rgb(0, 0, 0)', 'rgb(0, 128, 0)']);
    expect(ctx.resolvePalette([])).toBe(chart.theme.palette);
    expect(ctx.resolvePalette()).toBe(chart.theme.palette);
    expect(errors.map((error) => error.message)).toEqual([
      'plugin "pie": entry 2 of the colour list isn\'t a CSS colour the browser accepts; the theme palette\'s colour is used.',
    ]);
  });

  it('reports nothing about plugin colours in production builds', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const plugin = testPlugin('pie');
    const { errors } = chartOn(themedHost().element, { plugins: [plugin] });

    plugin.contexts[0].resolvePalette(['nope']);
    plugin.contexts[0].resolveColormap('nope');

    expect(errors).toEqual([]);
  });
});

describe('theme: validation at mount', () => {
  it('replaces an invalid palette entry and reports it in development, naming the property, through onError', () => {
    const { chart, errors } = chartOn(themedHost({ '--chartgl-palette': 'red, not-a-colour' }).element);

    expect(chart.theme.palette).toEqual(['rgb(255, 0, 0)', defaultPalette()[1]]);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe('INVALID_DATA');
    expect(errors[0].message).toContain('--chartgl-palette');
    expect(errors[0].message).not.toContain('not-a-colour');
  });

  it('uses the default colormap for an unknown name, reporting it in development', () => {
    const { chart, errors } = chartOn(themedHost({ '--chartgl-colormap': 'nope' }).element);

    expect(chart.theme.colormap.name).toBe('interpolateViridis');
    expect(errors.map((error) => error.message)).toEqual([
      "theme: --chartgl-colormap isn't the name of a d3-scale-chromatic colormap; the default is used.",
    ]);
  });

  it('falls back silently in production builds', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const { chart, errors } = chartOn(themedHost({ '--chartgl-grid-color': 'nope', '--chartgl-colormap': 'nope' }).element);

    expect(chart.theme.gridColor).toBe('rgb(229, 231, 235)');
    expect(errors).toEqual([]);
  });
});

describe('theme: shadow parts and styles', () => {
  it('exposes the background, plot area and overlays as named shadow parts', () => {
    const { element } = themedHost();
    chartOn(element);
    const root = element.shadowRoot!;

    expect(root.querySelector('.background')!.getAttribute('part')).toBe('background');
    expect(root.querySelector('.event-surface')!.getAttribute('part')).toBe('plot-area');
    expect(root.querySelector('.svg-overlay')!.getAttribute('part')).toBe('svg-overlay');
    expect(root.querySelector('.html-overlay')!.getAttribute('part')).toBe('html-overlay');
  });

  it('styles the background and the overlays from the custom properties, without setting any of them', () => {
    const { element } = themedHost();
    chartOn(element);
    const css = element.shadowRoot!.querySelector('style')!.textContent!;

    expect(css).toMatch(/\.background \{\s*background-color: var\(--chartgl-background, transparent\);/);
    expect(css).toMatch(
      /\.svg-overlay,\s*\.html-overlay \{\s*color: var\(--chartgl-text-color\);\s*font-family: var\(--chartgl-font-family\);\s*font-size: var\(--chartgl-font-size, 12px\);/,
    );
    expect(css).not.toMatch(/--chartgl-[\w-]+\s*:/);
  });

  it('lets the HTML overlay follow a changed property before refreshTheme(), through var()', () => {
    const { element } = themedHost({ '--chartgl-text-color': 'rgb(1, 2, 3)' });
    chartOn(element);
    const overlay = element.shadowRoot!.querySelector<HTMLElement>('.html-overlay')!;
    expect(getComputedStyle(overlay).color).toBe('rgb(1, 2, 3)');

    element.style.setProperty('--chartgl-text-color', 'rgb(4, 5, 6)');

    expect(getComputedStyle(overlay).color).toBe('rgb(4, 5, 6)');
  });
});

describe('theme: GPU clear colour', () => {
  it("clears the canvas to the theme's background, read again on refreshTheme()", () => {
    const { host, chart, fake } = gpuChart([gpuPlugin('line')], { '--chartgl-background': 'rgb(255, 0, 0)' });
    expect(fake.entries('clearColor').at(-1)).toBe('clearColor(1, 0, 0, 1)');

    host.element.style.setProperty('--chartgl-background', 'rgb(0, 0, 255)');
    chart.refreshTheme();
    env.frames.flush();

    expect(fake.entries('clearColor').at(-1)).toBe('clearColor(0, 0, 1, 1)');
  });
});

describe('theme: lookup textures', () => {
  it('creates no texture and no WebGL context for a chart whose plugins only read the theme', () => {
    const decoration = themedDecoration();
    const reader = testPlugin('reader', { install: (ctx) => void ctx.resolvePalette(['red']) });
    const { webgl, chart } = gpuChart([decoration, reader]);

    expect(webgl.getContext).not.toHaveBeenCalled();
    expect(webgl.contexts).toHaveLength(0);
    expect(chart.gpu).toBeUndefined();
  });

  it('builds a palette LUT holding the palette, one RGBA8 texel per colour, read with NEAREST', () => {
    const plugin = lutPlugin('scatter');
    const { fake } = gpuChart([plugin], { '--chartgl-palette': 'red, rgba(0, 0, 255, 0.5)' });
    const lut = plugin.luts.palette!;

    expect(lut.size).toBe(2);
    expect(lut.colors).toEqual(['rgb(255, 0, 0)', 'rgba(0, 0, 255, 0.5)']);
    expect(texels(fake, lut.texture)).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 128],
    ]);
    expect(fake.log).toContain(`texStorage2D(${fake.gl.TEXTURE_2D}, 1, ${fake.gl.RGBA8}, 2, 1)`);
    expect(fake.log).toContain(`texParameteri(${fake.gl.TEXTURE_2D}, ${fake.gl.TEXTURE_MIN_FILTER}, ${fake.gl.NEAREST})`);
  });

  it('builds a colormap LUT of 256 texels sampled from 0 to 1, read with LINEAR', () => {
    const plugin = lutPlugin('heatmap');
    const { fake } = gpuChart([plugin]);
    const lut = plugin.luts.colormap!;
    const data = texels(fake, lut.texture);

    expect(lut.size).toBe(256);
    expect(lut.colormap.name).toBe('interpolateViridis');
    expect(data).toHaveLength(256);
    expect(data[0]).toEqual([68, 1, 84, 255]);
    expect(data[255]).toEqual([253, 231, 37, 255]);
    expect(fake.log).toContain(`texParameteri(${fake.gl.TEXTURE_2D}, ${fake.gl.TEXTURE_MIN_FILTER}, ${fake.gl.LINEAR})`);
  });

  it('rebuilds only the palette LUT when only the palette changes, and never re-uploads series data', () => {
    const uploads = vi.fn();
    const plugin = lutPlugin('scatter');
    const data = gpuPlugin('data', {
      install: (gpu, ctx) => {
        ctx.on('frame', (frame) => {
          for (const sync of frame.syncs) {
            uploads(sync.series.id);
            gpu.gl.bufferData(gpu.gl.ARRAY_BUFFER, 8, gpu.gl.STATIC_DRAW);
          }
        });
      },
    });
    const { host, chart, fake } = gpuChart([plugin, data], { '--chartgl-palette': 'red, blue' });
    chart.addSeries({ id: 'big', data: { x: [1, 2, 3], y: [1, 2, 3] } });
    env.frames.flush();
    expect(uploads).toHaveBeenCalledTimes(1);
    const paletteTexture = plugin.luts.palette!.texture;
    const colormapTexture = plugin.luts.colormap!.texture;
    const bufferUploads = fake.entries('bufferData').length;
    const syncs: number[] = [];
    chart.addFrameHook('sync', (frame) => syncs.push(frame.syncs.length));

    host.element.style.setProperty('--chartgl-palette', 'green, blue');
    chart.refreshTheme();
    env.frames.flush();

    expect(plugin.luts.palette!.texture).not.toBe(paletteTexture);
    expect(fake.deleted).toContain(paletteTexture);
    expect(texels(fake, plugin.luts.palette!.texture)[0]).toEqual([0, 128, 0, 255]);
    expect(plugin.luts.colormap!.texture).toBe(colormapTexture);
    expect(syncs).toEqual([0]);
    expect(uploads).toHaveBeenCalledTimes(1);
    expect(fake.entries('bufferData')).toHaveLength(bufferUploads);
  });

  it("keeps a plugin's own colormap through theme changes, and rebuilds only that plugin's LUT when its option changes", () => {
    const own = lutPlugin('heatmap', { colormap: 'magma' });
    const themed = lutPlugin('density');
    const { host, chart } = gpuChart([own, themed]);
    const ownTexture = own.luts.colormap!.texture;
    const themedTexture = themed.luts.colormap!.texture;

    host.element.style.setProperty('--chartgl-colormap', 'turbo');
    chart.refreshTheme();

    expect(own.luts.colormap!.colormap.name).toBe('interpolateMagma');
    expect(own.luts.colormap!.texture).toBe(ownTexture);
    expect(themed.luts.colormap!.colormap.name).toBe('interpolateTurbo');
    expect(themed.luts.colormap!.texture).not.toBe(themedTexture);

    const themedAfterRefresh = themed.luts.colormap!.texture;
    chart.reconcilePlugins([{ ...own, options: { colormap: 'plasma' } }, themed]);

    expect(own.luts.colormap!.colormap.name).toBe('interpolatePlasma');
    expect(themed.luts.colormap!.texture).toBe(themedAfterRefresh);
  });

  it('follows the theme again once its own colormap is unset', () => {
    const plugin = lutPlugin('heatmap', { colormap: 'magma' });
    const { host, chart } = gpuChart([plugin]);
    const lut = plugin.luts.colormap!;

    lut.setColormap(undefined);
    expect(lut.colormap.name).toBe('interpolateViridis');
    host.element.style.setProperty('--chartgl-colormap', 'cividis');
    chart.refreshTheme();

    expect(lut.colormap.name).toBe('interpolateCividis');
  });

  it('does not rebuild a LUT whose colours resolve the same', () => {
    const plugin = lutPlugin('scatter');
    const { fake } = gpuChart([plugin]);
    const created = fake.entries('createTexture').length;

    plugin.luts.palette!.setColors([...defaultPalette()]);
    plugin.luts.colormap!.setColormap('VIRIDIS');

    expect(fake.entries('createTexture')).toHaveLength(created);
  });

  it('rebuilds LUTs after a context loss and restore, with the same colours as before', () => {
    const plugin = lutPlugin('heatmap');
    const { fake } = gpuChart([plugin], { '--chartgl-palette': 'red, blue' });
    const paletteBefore = texels(fake, plugin.luts.palette!.texture);
    const colormapBefore = texels(fake, plugin.luts.colormap!.texture);

    fake.loseContextExtension.loseContext();
    expect(plugin.luts.palette!.texture).toBeNull();
    expect(plugin.luts.colormap!.texture).toBeNull();
    fake.loseContextExtension.restoreContext();

    expect(plugin.luts.palette!.texture).not.toBeNull();
    expect(texels(fake, plugin.luts.palette!.texture)).toEqual(paletteBefore);
    expect(texels(fake, plugin.luts.colormap!.texture)).toEqual(colormapBefore);
  });

  it('takes a theme change made during a context loss at the restore', () => {
    const plugin = lutPlugin('scatter');
    const { host, chart, fake } = gpuChart([plugin], { '--chartgl-palette': 'red' });

    fake.loseContextExtension.loseContext();
    host.element.style.setProperty('--chartgl-palette', 'blue');
    chart.refreshTheme();
    expect(plugin.luts.palette!.colors).toEqual(['rgb(0, 0, 255)']);
    fake.loseContextExtension.restoreContext();

    expect(texels(fake, plugin.luts.palette!.texture)).toEqual([[0, 0, 255, 255]]);
  });

  it('deletes LUT textures when released, when the plugin is removed and when the chart is disposed', () => {
    const first = lutPlugin('first');
    const second = lutPlugin('second');
    const { chart, fake } = gpuChart([first, second]);
    const released = first.luts.palette!.texture;

    first.luts.palette!.release();
    expect(first.luts.palette!.texture).toBeNull();
    expect(fake.deleted).toContain(released);

    const firstColormap = first.luts.colormap!.texture;
    chart.reconcilePlugins([second]);
    expect(fake.deleted).toContain(firstColormap);

    const secondTextures = [second.luts.palette!.texture, second.luts.colormap!.texture];
    chart.dispose();
    expect(fake.deleted).toEqual(expect.arrayContaining(secondTextures));
  });

  it("fails a palette longer than the GPU's maximum texture width with DATA_TOO_LARGE, skipping only that plugin", () => {
    // 2048 is WebGL2's guaranteed minimum, and the stub's limit here.
    const plugin = lutPlugin('scatter', { colors: Array.from({ length: 2049 }, () => 'red') });
    const other = gpuPlugin('line');
    const { chart, errors } = gpuChart([plugin, other], {}, { parameters: { 0x0d33: 2048 } });

    expect(errors.map((error) => error.code)).toEqual(['DATA_TOO_LARGE']);
    expect(plugin.luts.colormap).toBeUndefined();
    expect(other.granted).toHaveLength(1);
    expect(() => env.frames.flush()).not.toThrow();
    expect(chart.gpu).toBeDefined();
  });
});
