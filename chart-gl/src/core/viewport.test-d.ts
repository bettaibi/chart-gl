import type { ScaleLinear, ScaleTime } from 'd3-scale';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  AxisState,
  CartesianScales,
  CartesianViewportState,
  ChartGLErrorCode,
  CoordinateSystem,
  Domain,
  ExtentProvider,
  IndexLabels,
  PluginContext,
  PluginViewport,
  PolarScales,
  PolarViewportState,
  ViewportApi,
  ViewportChangeEvent,
  ViewportConstraints,
  ViewportOptions,
  ViewportRequest,
  ViewportScales,
  ViewportState,
  XAxisMode,
} from '../index.js';
import { ChartCore } from './chart-core.js';

declare const host: HTMLElement;
declare const ctx: PluginContext;
declare const state: ViewportState;
declare const scales: ViewportScales;

describe('the viewport on the chart and plugin contexts', () => {
  it('is a ViewportApi on the chart and a PluginViewport on a plugin context', () => {
    const chart = new ChartCore(host);

    expectTypeOf(chart.viewport).toEqualTypeOf<ViewportApi>();
    expectTypeOf(ctx.viewport).toEqualTypeOf<PluginViewport>();
    expectTypeOf(ctx.viewport).toExtend<ViewportApi>();
    expectTypeOf(chart.coordinateSystem).toEqualTypeOf<CoordinateSystem>();
  });

  it('passes the committed state to viewportchange listeners', () => {
    const chart = new ChartCore(host);

    chart.on('viewportchange', (event) => {
      expectTypeOf(event).toEqualTypeOf<ViewportChangeEvent>();
      expectTypeOf(event).toEqualTypeOf<ViewportState>();
    });
  });
});

describe('ViewportState', () => {
  it('narrows on its coordinate system', () => {
    if (state.coordinateSystem === 'cartesian') {
      expectTypeOf(state).toEqualTypeOf<CartesianViewportState>();
      expectTypeOf(state.x.mode).toEqualTypeOf<XAxisMode>();
      expectTypeOf(state.y.mode).toEqualTypeOf<'auto' | 'fixed'>();
      expectTypeOf(state.x.domain).toEqualTypeOf<Domain>();
    } else {
      expectTypeOf(state).toEqualTypeOf<PolarViewportState>();
      expectTypeOf(state.radius).toExtend<AxisState>();
      // @ts-expect-error A polar viewport has no x axis.
      void state.x;
    }
  });

  it('is read-only', () => {
    if (state.coordinateSystem !== 'cartesian') return;
    // @ts-expect-error Domains are read-only tuples.
    state.x.domain[0] = 1;
    // @ts-expect-error The state's fields are read-only.
    state.x = state.y;
  });
});

describe('ViewportScales', () => {
  it('narrows to d3 scales for each coordinate system', () => {
    if (scales.coordinateSystem === 'cartesian') {
      expectTypeOf(scales).toEqualTypeOf<CartesianScales>();
      expectTypeOf(scales.x).toEqualTypeOf<ScaleLinear<number, number> | ScaleTime<number, number>>();
      expectTypeOf(scales.y).toEqualTypeOf<ScaleLinear<number, number>>();
    } else {
      expectTypeOf(scales).toEqualTypeOf<PolarScales>();
      expectTypeOf(scales.angle).toEqualTypeOf<ScaleLinear<number, number>>();
    }
  });
});

describe('ViewportRequest', () => {
  it('takes domains per axis, modes and the user-interaction flag', () => {
    expectTypeOf<{ x: [number, number]; userInteraction: true }>().toExtend<ViewportRequest>();
    expectTypeOf<{ modes: { x: 'follow'; y: 'fixed' } }>().toExtend<ViewportRequest>();
    expectTypeOf<{ angle: readonly [0, 1] }>().toExtend<ViewportRequest>();
  });

  it('rejects a follow mode for y, and domains that are not pairs', () => {
    expectTypeOf<{ modes: { y: 'follow' } }>().not.toExtend<ViewportRequest>();
    expectTypeOf<{ x: number[] }>().not.toExtend<ViewportRequest>();
    expectTypeOf<{ x: [number, number, number] }>().not.toExtend<ViewportRequest>();
  });
});

describe('ViewportOptions and constraints', () => {
  it('accepts the initial modes, domains, scale types and constraints', () => {
    expectTypeOf({
      x: { mode: 'follow', domain: [0, 100], type: 'time', bounds: 'data', maxExtent: 1_000 },
      y: { mode: 'fixed', domain: [-1, 1], bounds: [-10, 10], minExtent: 0.1 },
      aspectLock: true,
    } as const).toExtend<ViewportOptions>();
  });

  it('offers the time scale type on x only', () => {
    expectTypeOf<{ x: { type: 'index' }; y: { type: 'index' } }>().toExtend<ViewportOptions>();
    expectTypeOf<{ y: { type: 'time' } }>().not.toExtend<ViewportOptions>();
    ctx.viewport.setScaleType('x', 'index');
    ctx.viewport.setScaleType('y', 'index');
    ctx.viewport.setScaleType('x', undefined);
    // @ts-expect-error A y axis is never a time axis.
    ctx.viewport.setScaleType('y', 'time');
  });

  it('reports constraints fully resolved', () => {
    expectTypeOf<ViewportConstraints['x']['bounds']>().toEqualTypeOf<'data' | Domain>();
    expectTypeOf<ViewportConstraints['aspectLock']>().toEqualTypeOf<boolean>();
  });
});

describe('PluginViewport additions', () => {
  it('takes extent providers that may skip axes, and index labels as a list or a lookup', () => {
    expectTypeOf<() => { y: Domain }>().toExtend<ExtentProvider>();
    expectTypeOf<() => undefined>().toExtend<ExtentProvider>();
    expectTypeOf<readonly string[]>().toExtend<IndexLabels>();
    expectTypeOf<readonly number[]>().not.toExtend<IndexLabels>();
    expectTypeOf<(index: number) => string | undefined>().toExtend<IndexLabels>();
    expectTypeOf(chartIndexLabel()).toEqualTypeOf<string | undefined>();
  });

  it('adds the new error codes', () => {
    expectTypeOf<'COORDINATE_CONFLICT'>().toExtend<ChartGLErrorCode>();
    expectTypeOf<'UNSUPPORTED_COORDINATES'>().toExtend<ChartGLErrorCode>();
    expectTypeOf<'SCALE_DOMAIN_MUTATED'>().toExtend<ChartGLErrorCode>();
  });
});

function chartIndexLabel() {
  return new ChartCore(host).viewport.indexLabel('x', 3);
}
