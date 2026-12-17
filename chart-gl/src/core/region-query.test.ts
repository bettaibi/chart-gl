// The region-query contract (FEAT-024, AD-014): the core's aggregation of chart types'
// `hitTestRegion`, the highlight broadcast through `setSelection`, and the `select` event.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import { createHost, resetChartTestEnvironment, setUpChartTestEnvironment } from './fake-browser.test-helpers.js';
import type {
  ChartGLPlugin,
  PluginContext,
  PointSelection,
  SelectEvent,
  SelectionRegion,
  SelectionStyle,
} from './plugin-api.js';
import { testChartType, testPlugin } from './plugin-host.test-helpers.js';

const BOX: SelectionRegion = { shape: 'box', xMin: 0, xMax: 1, yMin: 0, yMax: 1 };
const errorWith = (code: string) => expect.objectContaining({ name: 'ChartGLError', code });

beforeEach(() => {
  setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** A chart with the given chart types, an observer plugin last, and collected errors and events. */
function regionChart(plugins: readonly ChartGLPlugin[]) {
  const observer = testPlugin('observer');
  const chart = new ChartCore(createHost().element, { plugins: [...plugins, observer] });
  const errors: ChartGLError[] = [];
  const selects: SelectEvent[] = [];
  chart.on('error', (error) => errors.push(error));
  chart.on('select', (event) => selects.push(event));
  const ctx: PluginContext = observer.contexts[0];
  return { chart, ctx, errors, selects };
}

const selection = (entries: Record<string, readonly number[]>): PointSelection =>
  new Map(Object.entries(entries).map(([id, indices]) => [id, Uint32Array.from(indices)]));

describe('hitTestRegion aggregation', () => {
  it('merges the chart types answers in plugin order, keeping the first answer for a series', () => {
    const first = vi.fn(() => selection({ a: [1, 2], b: [3] }));
    const second = vi.fn(() => selection({ b: [9], c: [4] }));
    const { ctx } = regionChart([
      testChartType('first', { regions: first }),
      testChartType('second', { regions: second }),
    ]);

    const merged = ctx.hitTestRegion(BOX);

    expect(first).toHaveBeenCalledWith(BOX);
    expect(second).toHaveBeenCalledWith(BOX);
    expect([...merged.keys()]).toEqual(['a', 'b', 'c']);
    expect([...merged.get('b')!]).toEqual([3]);
    expect([...merged.get('c')!]).toEqual([4]);
  });

  it('skips chart types without the contract and answers an empty map when none has it', () => {
    const { ctx } = regionChart([testChartType('line')]);

    expect(ctx.hitTestRegion(BOX).size).toBe(0);
  });

  it('reports which chart types support region queries', () => {
    const { ctx } = regionChart([
      testChartType('line'),
      testChartType('points', { regions: () => new Map() }),
      testPlugin('zoom'),
    ]);

    expect(ctx.regionQuerySupport()).toEqual({ chartTypes: ['line', 'points'], supporting: ['points'] });
  });

  it('reports a throwing or malformed answer once per run of failures and keeps the others', () => {
    let calls = 0;
    const { ctx, errors } = regionChart([
      testChartType('broken', {
        regions: () => {
          calls++;
          throw new Error('region failed');
        },
      }),
      testChartType('malformed', { regions: () => new Map([['a', [1, 2]]]) as unknown as PointSelection }),
      testChartType('ok', { regions: () => selection({ a: [5] }) }),
    ]);

    const first = ctx.hitTestRegion(BOX);
    const second = ctx.hitTestRegion(BOX);

    expect(calls).toBe(2);
    expect([...first.get('a')!]).toEqual([5]);
    expect([...second.get('a')!]).toEqual([5]);
    expect(errors.map((error) => error.message)).toEqual([
      'plugin "broken": hitTestRegion() threw.',
      'plugin "malformed": hitTestRegion() must return a Map of series ids to Uint32Arrays.',
    ]);
  });
});

describe('setSelection broadcast', () => {
  it('forwards the selection and a frozen style to every chart type that implements it', () => {
    const a = vi.fn<(selection: PointSelection | null, style: SelectionStyle) => void>();
    const b = vi.fn<(selection: PointSelection | null, style: SelectionStyle) => void>();
    const { ctx } = regionChart([
      testChartType('a', { selections: a }),
      testChartType('plain'),
      testChartType('b', { selections: b }),
    ]);
    const chosen = selection({ s: [1] });

    ctx.setSelection(chosen, { dimOpacity: 0.3 });
    ctx.setSelection(null, { dimOpacity: 0.3 });

    expect(a.mock.calls.map(([value]) => value)).toEqual([chosen, null]);
    expect(b.mock.calls.map(([value]) => value)).toEqual([chosen, null]);
    const [, style] = a.mock.calls[0];
    expect(style).toEqual({ dimOpacity: 0.3 });
    expect(Object.isFrozen(style)).toBe(true);
  });

  it.each([
    ['a selection that is not a Map', [1, 2], { dimOpacity: 0.2 }],
    ['indices that are not a Uint32Array', new Map([['a', [1]]]), { dimOpacity: 0.2 }],
    ['a dim opacity above 1', new Map(), { dimOpacity: 2 }],
    ['a dim opacity that is not a number', null, { dimOpacity: '0.2' }],
  ])('rejects %s with INVALID_PLUGIN', (_case, value, style) => {
    const forwarded = vi.fn();
    const { ctx } = regionChart([testChartType('points', { selections: forwarded })]);

    expect(() => ctx.setSelection(value as PointSelection, style as SelectionStyle)).toThrow(errorWith('INVALID_PLUGIN'));
    expect(forwarded).not.toHaveBeenCalled();
  });

  it('reports a chart type whose setSelection throws, and still reaches the others', () => {
    const reached = vi.fn();
    const { ctx, errors } = regionChart([
      testChartType('broken', {
        selections: () => {
          throw new Error('highlight failed');
        },
      }),
      testChartType('ok', { selections: reached }),
    ]);

    ctx.setSelection(null, { dimOpacity: 0.2 });

    expect(reached).toHaveBeenCalledTimes(1);
    expect(errors.map((error) => error.message)).toEqual(['plugin "broken": setSelection() threw.']);
  });
});

describe('highlight ownership', () => {
  it('clears the highlight when the plugin that showed it is removed, and not when another one is', () => {
    const forwarded = vi.fn<(selection: PointSelection | null, style: SelectionStyle) => void>();
    const points = testChartType('points', { selections: forwarded });
    const owner = testPlugin('owner');
    const other = testPlugin('other');
    const chart = new ChartCore(createHost().element, { plugins: [points, owner, other] });
    const chosen = selection({ a: [2] });
    owner.contexts[0].setSelection(chosen, { dimOpacity: 0.2 });

    chart.reconcilePlugins([points, owner]);
    expect(forwarded.mock.calls.map(([value]) => value)).toEqual([chosen]);

    chart.reconcilePlugins([points]);
    expect(forwarded.mock.calls.map(([value]) => value)).toEqual([chosen, null]);
  });

  it('forgets the owner once it clears its own highlight', () => {
    const forwarded = vi.fn<(selection: PointSelection | null, style: SelectionStyle) => void>();
    const points = testChartType('points', { selections: forwarded });
    const owner = testPlugin('owner');
    const chart = new ChartCore(createHost().element, { plugins: [points, owner] });
    owner.contexts[0].setSelection(selection({ a: [2] }), { dimOpacity: 0.2 });
    owner.contexts[0].setSelection(null, { dimOpacity: 0.2 });

    chart.reconcilePlugins([points]);

    expect(forwarded).toHaveBeenCalledTimes(2);
  });
});

describe('the select event', () => {
  it('is emitted by emitSelect with the selection and the region', () => {
    const { ctx, selects } = regionChart([]);
    const chosen = selection({ a: [0, 3] });

    ctx.emitSelect({ selection: chosen, region: BOX });
    ctx.emitSelect({ selection: new Map(), region: null });

    expect(selects).toEqual([
      { selection: chosen, region: BOX },
      { selection: new Map(), region: null },
    ]);
  });

  it.each([
    ['no event', undefined],
    ['a selection that is not a Map', { selection: {}, region: null }],
    ['a region that is not an object', { selection: new Map(), region: 'box' }],
  ])('rejects %s with INVALID_PLUGIN and emits nothing', (_case, event) => {
    const { ctx, selects } = regionChart([]);

    expect(() => ctx.emitSelect(event as SelectEvent)).toThrow(errorWith('INVALID_PLUGIN'));
    expect(selects).toEqual([]);
  });

  it('is not emitted once the plugin is disposed', () => {
    const { chart, ctx, selects } = regionChart([]);
    chart.reconcilePlugins([]);

    ctx.emitSelect({ selection: new Map(), region: null });

    expect(selects).toEqual([]);
  });
});

describe('contract checks', () => {
  it.each([
    ['hitTestRegion', '"hitTestRegion" must be a function when present.'],
    ['setSelection', '"setSelection" must be a function when present.'],
  ])('rejects a chart type whose %s is not a function', (method, message) => {
    const valid = testChartType('points');
    const definition: ChartGLPlugin = {
      ...valid,
      install: (ctx, options) => ({ ...valid.install(ctx, options), [method]: true }),
    };
    const chart = new ChartCore(createHost().element);

    expect(() => chart.reconcilePlugins([definition])).toThrow(new ChartGLError('INVALID_PLUGIN', `plugin "points": ${message}`));
  });
});
