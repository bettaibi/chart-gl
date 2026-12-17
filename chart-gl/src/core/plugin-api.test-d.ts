import { describe, expectTypeOf, it } from 'vitest';

import type {
  BoxRegion,
  ChartEventMap,
  ChartGLPlugin,
  ChartPart,
  ChartState,
  ChartTheme,
  ColorLut,
  ColormapLut,
  ChartTypePlugin,
  ChartTypePluginInstance,
  FeaturePlugin,
  FrameContext,
  GlViewport,
  GpuLimits,
  Hit,
  HitTestResult,
  HoverEvent,
  LassoRegion,
  LegendItem,
  PaletteLut,
  PluginApiOf,
  PluginContext,
  PluginGpu,
  PluginName,
  PlotPoint,
  PointSelection,
  RegionQuerySupport,
  Rgba,
  SelectEvent,
  SelectionRegion,
  SelectionShape,
  SelectionStyle,
  SeriesSignal,
  SeriesState,
  ThemeColormap,
  ThemeOverlayColors,
} from '../index.js';
import { ChartCore } from './chart-core.js';

interface ZoomApi {
  zoomIn(): void;
}
interface ZoomOptions {
  readonly speed?: number;
  readonly name?: string;
}
interface LineApi {
  highlight(seriesId: string): void;
}

/** A factory shaped like the built-ins: its name option overrides the default name, typed as a literal. */
declare function chartZoom<const TName extends string = 'chartZoom'>(
  options?: ZoomOptions & { readonly name?: TName },
): FeaturePlugin<TName, ZoomApi, ZoomOptions>;
declare function lineChart(): ChartTypePlugin<'lineChart', LineApi>;
declare const host: HTMLElement;

describe('plugin(name)', () => {
  it('returns the api type of the plugin with that name in the chart plugin list', () => {
    const chart = new ChartCore(host, { plugins: [lineChart(), chartZoom({ name: 'zoom' })] });

    expectTypeOf(chart.plugin('zoom')).toEqualTypeOf<ZoomApi | undefined>();
    expectTypeOf(chart.plugin('lineChart')).toEqualTypeOf<LineApi | undefined>();
  });

  it('uses the factory default name when no name option is given', () => {
    const chart = new ChartCore(host, { plugins: [chartZoom()] });

    expectTypeOf(chart.plugin('chartZoom')).toEqualTypeOf<ZoomApi | undefined>();
  });

  it('rejects a name that is not in a typed plugin list', () => {
    const chart = new ChartCore(host, { plugins: [chartZoom({ name: 'zoom' })] });

    // @ts-expect-error 'missing' names no plugin in the list.
    chart.plugin('missing');
  });

  it('accepts any name, returning unknown, for an untyped plugin list', () => {
    const plugins: readonly ChartGLPlugin[] = [];
    const chart = new ChartCore(host, { plugins });

    expectTypeOf(chart.plugin('anything')).toEqualTypeOf<unknown>();
    expectTypeOf(new ChartCore(host).plugin('anything')).toEqualTypeOf<unknown>();
  });

  it('types names and api lookups from a plugin list type', () => {
    type Plugins = readonly [ChartTypePlugin<'lineChart', LineApi>, FeaturePlugin<'zoom', ZoomApi, ZoomOptions>];

    expectTypeOf<PluginName<Plugins>>().toEqualTypeOf<'lineChart' | 'zoom'>();
    expectTypeOf<PluginApiOf<Plugins, 'zoom'>>().toEqualTypeOf<ZoomApi>();
    expectTypeOf<PluginApiOf<readonly [FeaturePlugin<string, ZoomApi>], 'zoom'>>().toEqualTypeOf<ZoomApi>();
    expectTypeOf<PluginApiOf<readonly ChartGLPlugin[], 'zoom'>>().toEqualTypeOf<unknown>();
  });
});

describe('plugin definitions', () => {
  it('accepts any typed definition in a plugin array', () => {
    expectTypeOf(chartZoom()).toExtend<ChartGLPlugin>();
    expectTypeOf(lineChart()).toExtend<ChartGLPlugin>();
    expectTypeOf([chartZoom(), lineChart()]).toExtend<readonly ChartGLPlugin[]>();
  });

  it('requires chart-type instances to implement hitTest and legendItems', () => {
    const complete: ChartTypePlugin = {
      name: 'custom',
      type: 'custom',
      kind: 'chart-type',
      supportedCoordinates: ['cartesian'],
      accepts: (series) => series.store.kind === 'columns',
      install: () => ({ hitTest: () => [], legendItems: () => [] }),
    };
    expectTypeOf(complete.install).returns.toEqualTypeOf<ChartTypePluginInstance>();

    const incomplete: ChartTypePlugin = {
      name: 'custom',
      type: 'custom',
      kind: 'chart-type',
      supportedCoordinates: ['cartesian'],
      accepts: () => true,
      // @ts-expect-error legendItems is missing.
      install: () => ({ hitTest: () => [] }),
    };
    expectTypeOf(incomplete).toExtend<ChartGLPlugin>();
  });

  it('lets interaction and decoration plugins return a bare instance, typing update with their options', () => {
    const plugin: FeaturePlugin<'grid', never, { readonly lines: number }> = {
      name: 'grid',
      type: 'chartGrid',
      kind: 'decoration',
      supportedCoordinates: ['cartesian', 'polar'],
      options: { lines: 5 },
      install: () => ({
        update: (options) => expectTypeOf(options).toEqualTypeOf<{ readonly lines: number }>(),
      }),
    };
    expectTypeOf(plugin.kind).toEqualTypeOf<'interaction' | 'decoration'>();
    // install receives the options too, their function values wrapped so they stay current.
    expectTypeOf(plugin.install).parameters.toEqualTypeOf<[PluginContext, { readonly lines: number }]>();
    expectTypeOf<ChartTypePlugin<'line', never, { readonly width: number }>['install']>().parameters.toEqualTypeOf<
      [PluginContext, { readonly width: number }]
    >();

    // @ts-expect-error a decoration is not a chart type.
    const wrongKind: FeaturePlugin = { ...plugin, kind: 'chart-type' };
    expectTypeOf(wrongKind).toBeObject();
  });

  it('types the contract results', () => {
    expectTypeOf<ChartTypePluginInstance['hitTest']>().returns.toEqualTypeOf<readonly HitTestResult[]>();
    expectTypeOf<HitTestResult['position']>().toEqualTypeOf<PlotPoint>();
    expectTypeOf<Hit['plugin']>().toEqualTypeOf<string>();
    expectTypeOf<LegendItem['toggle']>().toEqualTypeOf<() => void>();
  });
});

describe('PluginContext', () => {
  it('types each signal payload', () => {
    const ctx = {} as PluginContext;

    ctx.on('frame', (frame) => expectTypeOf(frame).toEqualTypeOf<FrameContext>());
    ctx.on('data', (signal) => expectTypeOf(signal).toEqualTypeOf<SeriesSignal>());
    ctx.on('legenditems', (payload) => expectTypeOf(payload).toEqualTypeOf<undefined>());
    ctx.onChartEvent('hover', (event) => expectTypeOf(event).toEqualTypeOf<HoverEvent>());
    // @ts-expect-error not a core signal.
    ctx.on('hover', () => {});
  });

  it('exposes DOM surfaces, series access and an abort signal', () => {
    const ctx = {} as PluginContext;

    expectTypeOf(ctx.svgGroup).toEqualTypeOf<SVGGElement>();
    expectTypeOf(ctx.htmlContainer).toEqualTypeOf<HTMLDivElement>();
    expectTypeOf(ctx.eventSurface).toEqualTypeOf<HTMLElement>();
    expectTypeOf(ctx.signal).toEqualTypeOf<AbortSignal>();
    expectTypeOf(ctx.listSeries()).toEqualTypeOf<readonly SeriesState[]>();
    expectTypeOf(ctx.coordinateSystem).toEqualTypeOf<'cartesian' | 'polar'>();
  });
});

describe('GPU access (FEAT-007)', () => {
  it('gives a plugin its GPU access, sharing the chart\'s WebGL2 context', () => {
    const gpu = ({} as PluginContext).requestGpu();

    expectTypeOf(gpu).toEqualTypeOf<PluginGpu>();
    expectTypeOf(gpu.gl).toEqualTypeOf<WebGL2RenderingContext>();
    expectTypeOf(gpu.limits).toEqualTypeOf<GpuLimits>();
    expectTypeOf(gpu.limits.maxTextureSize).toEqualTypeOf<number>();
    expectTypeOf(gpu.plotViewport).toEqualTypeOf<GlViewport>();
    expectTypeOf(gpu.contextLost).toEqualTypeOf<boolean>();
    expectTypeOf(gpu.debug).toEqualTypeOf<boolean>();
  });

  it('registers a resource by kind, returning it typed', () => {
    const gpu = {} as PluginGpu;

    expectTypeOf(gpu.register('buffer', gpu.gl.createBuffer())).toEqualTypeOf<WebGLBuffer>();
    expectTypeOf(gpu.register('vertex-array', gpu.gl.createVertexArray())).toEqualTypeOf<WebGLVertexArrayObject>();
    expectTypeOf(gpu.release).returns.toEqualTypeOf<boolean>();
    // @ts-expect-error not a resource kind.
    gpu.register('canvas', gpu.gl.createBuffer());
  });

  it('takes a restore hook with an optional signal', () => {
    const gpu = {} as PluginGpu;

    gpu.onRestore(() => {});
    gpu.onRestore(() => {}, { signal: new AbortController().signal });
    expectTypeOf(gpu.onRestore).parameter(0).toEqualTypeOf<() => void>();
  });

  it('adds context-lost to the chart states and types the context events', () => {
    expectTypeOf<ChartState>().toEqualTypeOf<'active' | 'context-lost' | 'disposed'>();
    expectTypeOf<ChartEventMap['contextlost']>().toEqualTypeOf<undefined>();
    expectTypeOf<ChartEventMap['contextrestored']>().toEqualTypeOf<undefined>();
  });
});

describe('theming (FEAT-008)', () => {
  it('gives plugins the resolved theme, read-only, and sends it as the theme signal', () => {
    const ctx = {} as PluginContext;

    expectTypeOf(ctx.theme).toEqualTypeOf<ChartTheme>();
    expectTypeOf(ctx.theme.palette).toEqualTypeOf<readonly string[]>();
    expectTypeOf(ctx.theme.fontSize).toEqualTypeOf<number>();
    expectTypeOf(ctx.theme.tooltip).toEqualTypeOf<ThemeOverlayColors>();
    expectTypeOf(ctx.theme.colormap).toEqualTypeOf<ThemeColormap>();
    expectTypeOf(ctx.theme.colormap.interpolate).toEqualTypeOf<(t: number) => string>();
    ctx.on('theme', (theme) => expectTypeOf(theme).toEqualTypeOf<ChartTheme>());
    // @ts-expect-error the theme is read-only.
    ctx.theme.gridColor = 'red';
  });

  it('resolves per-plugin colours against the theme', () => {
    const ctx = {} as PluginContext;

    expectTypeOf(ctx.parseColor('red')).toEqualTypeOf<Rgba | undefined>();
    expectTypeOf<Rgba>().toEqualTypeOf<readonly [number, number, number, number]>();
    expectTypeOf(ctx.resolvePalette()).toEqualTypeOf<readonly string[]>();
    expectTypeOf(ctx.resolvePalette(['red'])).toEqualTypeOf<readonly string[]>();
    expectTypeOf(ctx.resolveColormap('viridis')).toEqualTypeOf<ThemeColormap>();
  });

  it('hands out palette and colormap lookup textures on request', () => {
    const ctx = {} as PluginContext;
    const palette = ctx.requestPaletteLut();
    const colormap = ctx.requestColormapLut('magma');

    expectTypeOf(palette).toEqualTypeOf<PaletteLut>();
    expectTypeOf(colormap).toEqualTypeOf<ColormapLut>();
    expectTypeOf(palette).toMatchTypeOf<ColorLut>();
    expectTypeOf(colormap).toMatchTypeOf<ColorLut>();
    expectTypeOf(palette.texture).toEqualTypeOf<WebGLTexture | null>();
    expectTypeOf(palette.setColors).parameter(0).toEqualTypeOf<readonly string[] | undefined>();
    expectTypeOf(colormap.setColormap).parameter(0).toEqualTypeOf<string | undefined>();
  });

  it('names the core shadow parts', () => {
    expectTypeOf<ChartPart>().toEqualTypeOf<'background' | 'plot-area' | 'svg-overlay' | 'html-overlay'>();
  });

  it('exposes refreshTheme() on the core', () => {
    expectTypeOf<ChartCore['refreshTheme']>().toEqualTypeOf<() => void>();
    expectTypeOf<ChartCore['theme']>().toEqualTypeOf<ChartTheme>();
  });
});

describe('region queries (FEAT-024)', () => {
  it('types the regions in data space, discriminated by shape', () => {
    expectTypeOf<SelectionRegion>().toEqualTypeOf<BoxRegion | LassoRegion>();
    expectTypeOf<SelectionShape>().toEqualTypeOf<'box' | 'lasso'>();
    expectTypeOf<BoxRegion['xMin']>().toEqualTypeOf<number>();
    expectTypeOf<LassoRegion['points']>().toEqualTypeOf<readonly { readonly x: number; readonly y: number }[]>();
  });

  it('types a selection as series ids to Uint32Arrays, and the select event', () => {
    expectTypeOf<PointSelection>().toEqualTypeOf<ReadonlyMap<string, Uint32Array>>();
    expectTypeOf<ChartEventMap['select']>().toEqualTypeOf<SelectEvent>();
    expectTypeOf<SelectEvent['selection']>().toEqualTypeOf<PointSelection>();
    expectTypeOf<SelectEvent['region']>().toEqualTypeOf<SelectionRegion | null>();
    expectTypeOf<SelectionStyle['dimOpacity']>().toEqualTypeOf<number>();
  });

  it('makes the chart-type contract optional', () => {
    expectTypeOf<ChartTypePluginInstance['hitTestRegion']>().toEqualTypeOf<
      ((region: SelectionRegion) => PointSelection) | undefined
    >();
    expectTypeOf<ChartTypePluginInstance['setSelection']>().toEqualTypeOf<
      ((selection: PointSelection | null, style: SelectionStyle) => void) | undefined
    >();
    const bare: ChartTypePluginInstance = { hitTest: () => [], legendItems: () => [] };
    void bare;
  });

  it('gives plugins the aggregate query, the highlight broadcast and the select emitter', () => {
    expectTypeOf<PluginContext['hitTestRegion']>().toEqualTypeOf<(region: SelectionRegion) => PointSelection>();
    expectTypeOf<PluginContext['regionQuerySupport']>().toEqualTypeOf<() => RegionQuerySupport>();
    expectTypeOf<PluginContext['setSelection']>().toEqualTypeOf<
      (selection: PointSelection | null, style: SelectionStyle) => void
    >();
    expectTypeOf<PluginContext['emitSelect']>().toEqualTypeOf<(event: SelectEvent) => void>();
  });
});
