import { createRef, type CSSProperties, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import { describe, expectTypeOf, it } from 'vitest';

import {
  ChartGL,
  type ChartEventListener,
  type ChartGLError,
  type ChartGLPlugin,
  type ChartGLHandle,
  type ChartGLProps,
  type ChartTypePlugin,
  type FeaturePlugin,
  type HoverEvent,
  type ListenOptions,
  type PaddingOption,
  type SelectEvent,
  type SeriesApi,
  type SeriesDefinition,
  type ViewportApi,
  type ViewportChangeEvent,
  type ViewportOptions,
} from '../index.js';

interface ZoomApi {
  zoomIn(): void;
}
interface LineApi {
  highlight(seriesId: string): void;
}

declare function chartZoom<const TName extends string = 'chartZoom'>(options?: {
  readonly name?: TName;
}): FeaturePlugin<TName, ZoomApi>;
declare function lineChart(): ChartTypePlugin<'lineChart', LineApi>;

// These files are type-checked only, never run: calling ChartGL directly checks its props exactly
// as JSX does for a function component.

describe('ChartGL', () => {
  it('is a component taking ChartGLProps and a ref', () => {
    expectTypeOf(ChartGL({ accessibleName: 'Loss' })).toEqualTypeOf<ReactElement>();
    expectTypeOf(ChartGL({})).toEqualTypeOf<ReactElement>();

    // @ts-expect-error not a prop.
    ChartGL({ accessibleName: 'Loss', width: 400 });
  });

  it('accepts a ref typed with the default handle, whatever the plugins', () => {
    const ref = createRef<ChartGLHandle>();

    ChartGL({ ref, accessibleName: 'Loss', plugins: [lineChart(), chartZoom()] });
    ChartGL({ ref: (handle: ChartGLHandle | null) => void handle });
  });

  it('accepts a ref typed with its plugin list, whose handle types plugin(name)', () => {
    const plugins = [lineChart(), chartZoom({ name: 'zoom' })] as const;
    const ref = createRef<ChartGLHandle<typeof plugins>>();

    ChartGL({ ref, plugins, accessibleName: 'Loss' });

    expectTypeOf(ref).toEqualTypeOf<RefObject<ChartGLHandle<typeof plugins> | null>>();
    const handle = {} as ChartGLHandle<typeof plugins>;
    expectTypeOf(handle.plugin('zoom')).toEqualTypeOf<ZoomApi | undefined>();
    expectTypeOf(handle.plugin('lineChart')).toEqualTypeOf<LineApi | undefined>();
    // @ts-expect-error no plugin of that name in the list.
    handle.plugin('chartZoom');
  });

  it('types the onReady handle from inline plugins', () => {
    ChartGL({
      accessibleName: 'Loss',
      plugins: [lineChart(), chartZoom({ name: 'zoom' })],
      onReady: (handle) => {
        expectTypeOf(handle.plugin('zoom')).toEqualTypeOf<ZoomApi | undefined>();
        // @ts-expect-error no plugin of that name in the list.
        handle.plugin('pan');
      },
    });
  });

  it('rejects a ref typed with a different plugin list', () => {
    const ref = createRef<ChartGLHandle<readonly [FeaturePlugin<'pan', { pan(): void }>]>>();

    // @ts-expect-error the handle would not have a pan plugin.
    ChartGL({ ref, plugins: [chartZoom({ name: 'zoom' })] });
  });
});

describe('ChartGLProps', () => {
  it('types the data and option props', () => {
    expectTypeOf<ChartGLProps['plugins']>().toEqualTypeOf<readonly ChartGLPlugin[] | undefined>();
    expectTypeOf<ChartGLProps['series']>().toEqualTypeOf<readonly SeriesDefinition[] | undefined>();
    expectTypeOf<ChartGLProps['padding']>().toEqualTypeOf<PaddingOption | undefined>();
    expectTypeOf<ChartGLProps['background']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChartGLProps['pixelRatio']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<ChartGLProps['viewport']>().toEqualTypeOf<ViewportOptions | undefined>();
    expectTypeOf<ChartGLProps['debugWebGL']>().toEqualTypeOf<boolean | undefined>();
  });

  it('types the presentation props', () => {
    expectTypeOf<ChartGLProps['accessibleName']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChartGLProps['accessibleDescription']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChartGLProps['fallback']>().toEqualTypeOf<ReactNode>();
    expectTypeOf<ChartGLProps['className']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChartGLProps['style']>().toEqualTypeOf<CSSProperties | undefined>();
  });

  it('types the callbacks', () => {
    expectTypeOf<NonNullable<ChartGLProps['onError']>>().parameters.toEqualTypeOf<[ChartGLError]>();
    expectTypeOf<NonNullable<ChartGLProps['onViewportChange']>>().parameters.toEqualTypeOf<[ViewportChangeEvent]>();
    expectTypeOf<NonNullable<ChartGLProps['onHover']>>().parameters.toEqualTypeOf<[HoverEvent]>();
    expectTypeOf<NonNullable<ChartGLProps['onSelect']>>().parameters.toEqualTypeOf<[SelectEvent]>();
    expectTypeOf<NonNullable<ChartGLProps['onReady']>>().parameters.toEqualTypeOf<[ChartGLHandle]>();
  });

  it('accepts series given as points, columns or a store, with an optional style', () => {
    const series: SeriesDefinition[] = [
      { id: 'points', data: { x: [0, 1], y: [1, 2] } },
      { id: 'columns', name: 'Loss', color: '#f00', visible: false, data: { x: new Float64Array(2), y: [new Float32Array(2)] } },
    ];
    ChartGL({ series, accessibleName: 'Loss' });

    // @ts-expect-error a series needs an id.
    ChartGL({ series: [{ data: { x: [0], y: [1] } }] });
  });

  it('accepts a padding number or per-side object', () => {
    ChartGL({ padding: 8 });
    ChartGL({ padding: { top: 8, left: 40 } });
  });
});

describe('ChartGLHandle', () => {
  it('types its members', () => {
    const handle = {} as ChartGLHandle;

    expectTypeOf(handle.update).toEqualTypeOf<() => void>();
    expectTypeOf(handle.series).toEqualTypeOf<(id: string) => SeriesApi>();
    expectTypeOf(handle.viewport).toEqualTypeOf<ViewportApi>();
    expectTypeOf(handle.resize).toEqualTypeOf<() => void>();
    expectTypeOf(handle.refreshTheme).toEqualTypeOf<() => void>();
    expectTypeOf(handle.plugin('anything')).toEqualTypeOf<unknown>();
    expectTypeOf(handle.on<'frame'>).parameters.toEqualTypeOf<[
      'frame',
      ChartEventListener<'frame'>,
      ListenOptions?,
    ]>();
    expectTypeOf(handle.off<'frame'>).parameters.toEqualTypeOf<['frame', ChartEventListener<'frame'>]>();
  });

  it('has no members that would bypass the props', () => {
    const handle = {} as ChartGLHandle;

    // @ts-expect-error series are added through the series prop.
    void handle.addSeries;
    // @ts-expect-error the chart is disposed by unmounting ChartGL.
    void handle.dispose;
  });

  it('streams data through series(id) without React', () => {
    const ref: Ref<ChartGLHandle> = createRef<ChartGLHandle>();
    const handle = (ref as RefObject<ChartGLHandle | null>).current;

    handle?.series('loss').append({ x: [3], y: [4] });
    handle?.update();
  });
});
