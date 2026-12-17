import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { ChartGLPlugin, HoverEvent, LegendItem } from './plugin-api.js';
import { hitAt, pointer, testChartType, testPlugin } from './plugin-host.test-helpers.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/**
 * A 600 × 400 chart with the default padding, so a 545 × 370 plot area, its first frame drawn,
 * collecting `hover` and `frame` events.
 */
function hoverChart(plugins: readonly ChartGLPlugin[] = []) {
  const chart = new ChartCore(createHost(600, 400).element, { plugins });
  env.frames.flush();
  const hovers: HoverEvent[] = [];
  const frames = vi.fn();
  const errors: ChartGLError[] = [];
  chart.on('hover', (event) => hovers.push(event));
  chart.on('frame', frames);
  chart.on('error', (error) => errors.push(error));
  return { chart, hovers, frames, errors, surface: chart.layers.eventSurface };
}

describe('hover pipeline', () => {
  it('emits one hover event per frame with every chart-type plugin hit, in plugin order, and the pointer position', () => {
    const first = testChartType('first', { hits: () => [hitAt('a', 3, 100, 50, 2)] });
    const second = testChartType('second', { hits: () => [hitAt('b', 7, 120, 60, 5)] });
    const { hovers, surface } = hoverChart([first, testPlugin('between'), second]);

    pointer(surface, 'pointermove', { x: 110, y: 55 });
    env.frames.flush();

    expect(hovers).toEqual([
      {
        pointer: { x: 110, y: 55 },
        hits: [
          { plugin: 'first', seriesId: 'a', index: 3, values: { x: 3, y: 3 }, position: { x: 100, y: 50 }, distance: 2 },
          { plugin: 'second', seriesId: 'b', index: 7, values: { x: 7, y: 7 }, position: { x: 120, y: 60 }, distance: 5 },
        ],
      },
    ]);
    expect(first.hitTest).toHaveBeenCalledWith({ x: 110, y: 55 });
  });

  it('converts client coordinates to plot-area pixels with the event surface position when the frame runs', () => {
    const line = testChartType('line');
    const { chart, hovers, surface } = hoverChart([line]);
    let top = 60;
    vi.spyOn(surface, 'getBoundingClientRect').mockImplementation(() =>
      DOMRect.fromRect({ x: 145, y: top, width: 545, height: 370 }),
    );

    pointer(surface, 'pointermove', { x: 245, y: 90 });
    env.frames.flush();
    // The page scrolls 20 px under the stationary pointer, then the data changes.
    top = 40;
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    env.frames.flush();

    expect(hovers.map((event) => event.pointer)).toEqual([
      { x: 100, y: 30 },
      { x: 100, y: 50 },
    ]);
    expect(line.hitTest).toHaveBeenLastCalledWith({ x: 100, y: 50 });
  });

  it('coalesces 20 pointer moves within one frame into one hit test per chart-type plugin and one hover event', () => {
    const first = testChartType('first');
    const second = testChartType('second');
    const { hovers, surface } = hoverChart([first, second]);

    for (let move = 0; move < 20; move++) pointer(surface, 'pointermove', { x: move, y: move });
    env.frames.flush();

    expect(first.hitTest).toHaveBeenCalledOnce();
    expect(second.hitTest).toHaveBeenCalledOnce();
    expect(first.hitTest).toHaveBeenCalledWith({ x: 19, y: 19 });
    expect(hovers).toHaveLength(1);
  });

  it('hit-tests without redrawing: a pointer-only tick runs no plugin frame listener and emits no frame event', () => {
    const drawn = vi.fn();
    const { hovers, frames, surface } = hoverChart([testChartType('line'), testPlugin('p', { install: (ctx) => ctx.on('frame', drawn) })]);
    drawn.mockClear();

    pointer(surface, 'pointermove', { x: 10, y: 10 });

    expect(env.frames.flush()).toBe(1);
    expect(hovers).toHaveLength(1);
    expect(drawn).not.toHaveBeenCalled();
    expect(frames).not.toHaveBeenCalled();
  });

  it('hit-tests once, after the plugins drew, when a pointer move and a redraw fall in the same frame', () => {
    const order: string[] = [];
    const line = testChartType('line', {
      install: (ctx) => ctx.on('frame', () => order.push('frame')),
      hits: () => {
        order.push('hitTest');
        return [];
      },
    });
    const { chart, surface } = hoverChart([line]);
    order.length = 0;

    pointer(surface, 'pointermove', { x: 10, y: 10 });
    chart.update();
    env.frames.flush();

    expect(order).toEqual(['frame', 'hitTest']);
  });

  it('drops hits whose position falls outside the plot area, keeping those on its edges', () => {
    const line = testChartType('line', {
      hits: () => [
        hitAt('inside', 0, 545, 370),
        hitAt('right', 1, 545.5, 100),
        hitAt('above', 2, 100, -1),
        hitAt('left', 3, -0.1, 100),
        hitAt('below', 4, 100, 371),
        hitAt('corner', 5, 0, 0),
      ],
    });
    const { hovers, surface } = hoverChart([line]);

    pointer(surface, 'pointermove', { x: 200, y: 200 });
    env.frames.flush();

    expect(hovers[0].hits.map((hit) => hit.seriesId)).toEqual(['inside', 'corner']);
  });

  it('hit-tests again under a stationary pointer when data is appended, and emits a new hover event', () => {
    const line = testChartType('line');
    const { chart, hovers, surface } = hoverChart([line]);
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    pointer(surface, 'pointermove', { x: 30, y: 40 });
    env.frames.flush();
    line.hitTest.mockClear();

    chart.series('a').append({ x: [1], y: [1] });
    env.frames.flush();

    expect(line.hitTest).toHaveBeenCalledOnce();
    expect(line.hitTest).toHaveBeenCalledWith({ x: 30, y: 40 });
    expect(hovers).toHaveLength(2);
  });

  it('hit-tests again under a stationary pointer when the viewport changes in a frame', () => {
    const line = testChartType('line');
    const { chart, hovers, surface } = hoverChart([line]);
    pointer(surface, 'pointermove', { x: 30, y: 40 });
    env.frames.flush();
    line.hitTest.mockClear();

    chart.viewport.request({ x: [0, 0.5] });
    env.frames.flush();

    expect(line.hitTest).toHaveBeenCalledOnce();
    expect(hovers).toHaveLength(2);
  });

  it('hit-tests again when a series style changes or the chart is resized', () => {
    const line = testChartType('line');
    const host = createHost(600, 400);
    const chart = new ChartCore(host.element, { plugins: [line] });
    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    env.frames.flush();
    pointer(chart.layers.eventSurface, 'pointermove', { x: 30, y: 40 });
    env.frames.flush();
    line.hitTest.mockClear();

    chart.series('a').setStyle({ visible: false });
    env.frames.flush();
    host.setSize(500, 400);
    chart.resize();
    env.frames.flush();

    expect(line.hitTest).toHaveBeenCalledTimes(2);
  });

  it('does not hit-test again on a frame where nothing it depends on changed', () => {
    const line = testChartType('line');
    const { chart, surface } = hoverChart([line]);
    pointer(surface, 'pointermove', { x: 30, y: 40 });
    env.frames.flush();
    line.hitTest.mockClear();

    chart.update();
    env.frames.flush();

    expect(line.hitTest).not.toHaveBeenCalled();
  });

  it('does not hit-test when data changes while the pointer is away', () => {
    const line = testChartType('line');
    const { chart, hovers } = hoverChart([line]);

    chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    env.frames.flush();

    expect(line.hitTest).not.toHaveBeenCalled();
    expect(hovers).toEqual([]);
  });

  it.each(['pointerleave', 'pointercancel'])(
    'emits exactly one hover event with no pointer and no hits on %s',
    (type) => {
      const { hovers, surface } = hoverChart([testChartType('line', { hits: () => [hitAt('a', 0, 5, 5)] })]);
      pointer(surface, 'pointermove', { x: 5, y: 5 });
      env.frames.flush();

      pointer(surface, type);
      pointer(surface, 'pointerleave');
      env.frames.flush();

      expect(hovers).toHaveLength(2);
      expect(hovers[1]).toEqual({ pointer: null, hits: [] });
    },
  );

  it('drops a pending move when the pointer leaves before the frame, emitting nothing', () => {
    const line = testChartType('line');
    const { hovers, surface } = hoverChart([line]);

    pointer(surface, 'pointermove', { x: 5, y: 5 });
    pointer(surface, 'pointerleave');
    env.frames.flush();

    expect(line.hitTest).not.toHaveBeenCalled();
    expect(hovers).toEqual([]);
  });

  it('emits one leave event when a captured drag carries the pointer out of the plot area, and hovers again on return', () => {
    const { hovers, surface } = hoverChart([testChartType('line')]);
    pointer(surface, 'pointermove', { x: 5, y: 5 });
    env.frames.flush();

    pointer(surface, 'pointermove', { x: 700, y: 5 });
    env.frames.flush();
    pointer(surface, 'pointermove', { x: 800, y: 5 });
    env.frames.flush();
    pointer(surface, 'pointermove', { x: 6, y: 5 });
    env.frames.flush();

    expect(hovers.map((event) => event.pointer)).toEqual([{ x: 5, y: 5 }, null, { x: 6, y: 5 }]);
  });

  it('emits hover events with no hits when no chart-type plugin is installed', () => {
    const { hovers, surface } = hoverChart([testPlugin('p')]);

    pointer(surface, 'pointermove', { x: 5, y: 6 });
    env.frames.flush();

    expect(hovers).toEqual([{ pointer: { x: 5, y: 6 }, hits: [] }]);
  });

  it('keeps emitting hover events with no hits after the last chart-type plugin is removed', () => {
    const { chart, hovers, surface } = hoverChart([testChartType('line', { hits: () => [hitAt('a', 0, 5, 5)] })]);
    pointer(surface, 'pointermove', { x: 5, y: 5 });
    env.frames.flush();

    chart.reconcilePlugins([]);
    env.frames.flush();

    expect(hovers.map((event) => event.hits.length)).toEqual([1, 0]);
    expect(hovers[1].pointer).toEqual({ x: 5, y: 5 });
  });

  it('treats touch and pen input like mouse input', () => {
    const { hovers, surface } = hoverChart([testChartType('line')]);

    pointer(surface, 'pointerdown', { x: 10, y: 20, pointerType: 'touch' });
    env.frames.flush();
    pointer(surface, 'pointermove', { x: 11, y: 21, pointerType: 'pen' });
    env.frames.flush();
    pointer(surface, 'pointerleave', { pointerType: 'pen' });

    expect(hovers.map((event) => event.pointer)).toEqual([{ x: 10, y: 20 }, { x: 11, y: 21 }, null]);
  });

  it('ignores pointers that are not primary, such as a second finger', () => {
    const { hovers, surface } = hoverChart([testChartType('line')]);
    pointer(surface, 'pointermove', { x: 10, y: 20, pointerType: 'touch' });
    env.frames.flush();

    pointer(surface, 'pointermove', { x: 90, y: 90, pointerType: 'touch', pointerId: 2, isPrimary: false });
    pointer(surface, 'pointerleave', { pointerType: 'touch', pointerId: 2, isPrimary: false });
    env.frames.flush();

    expect(hovers).toHaveLength(1);
  });

  it('reports a throwing hitTest once per run of failures, and still emits the other plugins hits', () => {
    const broken = testChartType('broken', {
      hits: () => {
        throw new Error('hitTest failed');
      },
    });
    const ok = testChartType('ok', { hits: () => [hitAt('a', 0, 5, 5)] });
    const { hovers, errors, surface } = hoverChart([broken, ok]);

    for (let move = 0; move < 3; move++) {
      pointer(surface, 'pointermove', { x: move, y: 5 });
      env.frames.flush();
    }

    expect(hovers.map((event) => event.hits.map((hit) => hit.plugin))).toEqual([['ok'], ['ok'], ['ok']]);
    expect(errors.map((error) => error.message)).toEqual(['plugin "broken": hitTest() threw.']);
  });

  it('lets plugins query the aggregate hit test directly', () => {
    const observer = testPlugin('observer');
    hoverChart([testChartType('line', { hits: () => [hitAt('a', 0, 5, 5), hitAt('b', 1, -5, 5)] }), observer]);

    expect(observer.contexts[0].hitTest({ x: 5, y: 5 })).toEqual([
      { plugin: 'line', seriesId: 'a', index: 0, values: { x: 0, y: 0 }, position: { x: 5, y: 5 }, distance: 0 },
    ]);
  });

  it('carries an item label and colour when a hit gives them, and adds no such keys when it does not', () => {
    const pie = testChartType('pie', {
      hits: () => [
        { ...hitAt('shares', 1, 10, 10), label: 'Slice B', color: '#ff0000' },
        { ...hitAt('shares', 2, 12, 12), label: 42 as unknown as string, color: undefined },
        hitAt('plain', 3, 14, 14),
      ],
    });
    const { hovers, surface } = hoverChart([pie]);

    pointer(surface, 'pointermove', { x: 10, y: 10 });
    env.frames.flush();

    const [labelled, malformed, plain] = hovers[0].hits;
    expect(labelled).toMatchObject({ seriesId: 'shares', index: 1, label: 'Slice B', color: '#ff0000' });
    // Only strings are carried: anything else is left out rather than passed on to consumers.
    expect(Object.keys(malformed)).not.toContain('label');
    expect(Object.keys(malformed)).not.toContain('color');
    expect(Object.keys(plain)).toEqual(['plugin', 'seriesId', 'index', 'values', 'position', 'distance']);
  });

  it('delivers hover events to plugins subscribed through their context', () => {
    const seen: HoverEvent[] = [];
    const { surface } = hoverChart([testPlugin('tooltip', { install: (ctx) => ctx.onChartEvent('hover', (event) => seen.push(event)) })]);

    pointer(surface, 'pointermove', { x: 3, y: 4 });
    env.frames.flush();

    expect(seen).toEqual([{ pointer: { x: 3, y: 4 }, hits: [] }]);
  });
});

describe('legend items', () => {
  function item(id: string, toggle = () => {}): LegendItem {
    return { id, label: id.toUpperCase(), color: 'red', visible: true, toggle };
  }

  it('aggregates every chart-type plugin items in plugin order, naming the plugin of each', () => {
    const observer = testPlugin('observer');
    hoverChart([
      testChartType('first', { items: () => [item('a'), item('b')] }),
      testPlugin('between'),
      testChartType('second', { items: () => [item('a')] }),
      observer,
    ]);

    const items = observer.contexts[0].legendItems();

    expect(items.map(({ plugin, id, label }) => `${plugin}/${id}/${label}`)).toEqual(['first/a/A', 'first/b/B', 'second/a/A']);
  });

  it('toggles through the plugin item, reporting a throwing toggle', () => {
    const toggle = vi.fn();
    const observer = testPlugin('observer');
    const { errors } = hoverChart([
      testChartType('line', {
        items: () => [
          item('a', toggle),
          item('b', () => {
            throw new Error('toggle failed');
          }),
        ],
      }),
      observer,
    ]);
    const [a, b] = observer.contexts[0].legendItems();

    a.toggle();
    b.toggle();

    expect(toggle).toHaveBeenCalledOnce();
    expect(errors.map((error) => error.message)).toEqual(['plugin "line": a legend item toggle threw.']);
  });

  it('returns no items when no chart-type plugin is installed', () => {
    const observer = testPlugin('observer');
    hoverChart([observer]);

    expect(observer.contexts[0].legendItems()).toEqual([]);
  });

  it('notifies legenditems subscribers when a chart-type plugin signals that its items changed', () => {
    const notified = vi.fn();
    const line = testChartType('line');
    hoverChart([line, testPlugin('legend', { install: (ctx) => ctx.on('legenditems', notified) })]);
    notified.mockClear();

    line.contexts[0].notifyLegendItemsChanged();

    expect(notified).toHaveBeenCalledOnce();
  });

  it('reports a throwing legendItems and leaves its items out', () => {
    const observer = testPlugin('observer');
    const { errors } = hoverChart([
      testChartType('broken', {
        items: () => {
          throw new Error('legendItems failed');
        },
      }),
      testChartType('ok', { items: () => [item('a')] }),
      observer,
    ]);

    expect(observer.contexts[0].legendItems().map((entry) => entry.plugin)).toEqual(['ok']);
    expect(errors.map((error) => error.message)).toEqual(['plugin "broken": legendItems() threw.']);
  });
});
