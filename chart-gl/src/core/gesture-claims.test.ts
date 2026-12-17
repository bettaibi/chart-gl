import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { GestureCondition, GestureHandlers, HoverEvent, PluginContext } from './plugin-api.js';
import { pointer, testPlugin, type PointerInit } from './plugin-host.test-helpers.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** A plugin that claims gestures matching `condition`, logging every event it receives as `"<name> <type>"`. */
function dragPlugin(name: string, condition: GestureCondition, received: string[], signal?: AbortSignal) {
  const handlers: GestureHandlers = {
    start: (event) => received.push(`${name} start ${event.pointerId}`),
    move: (event) => received.push(`${name} move ${event.pointerId}`),
    end: (event) => received.push(`${name} end ${event.pointerId}`),
    cancel: (event) => received.push(`${name} cancel ${event.type}`),
  };
  return testPlugin(name, { install: (ctx) => ctx.onGesture(condition, handlers, { signal }) });
}

function gestureChart(...plugins: ReturnType<typeof dragPlugin>[]) {
  const chart = new ChartCore(createHost().element, { plugins });
  env.frames.flush();
  const errors: ChartGLError[] = [];
  chart.on('error', (error) => errors.push(error));
  return { chart, errors, surface: chart.layers.eventSurface };
}

/** A full drag: down, two moves, up. */
function drag(surface: HTMLElement, init: PointerInit = {}): void {
  pointer(surface, 'pointerdown', init);
  pointer(surface, 'pointermove', { ...init, x: 10 });
  pointer(surface, 'pointermove', { ...init, x: 20 });
  pointer(surface, 'pointerup', init);
}

describe('gesture claiming', () => {
  it('gives a Shift + left drag only to the plugin that activates on Shift, not to the plain-drag plugin', () => {
    const received: string[] = [];
    const { surface } = gestureChart(
      dragPlugin('pan', { buttons: [0] }, received),
      dragPlugin('select', { buttons: [0], modifiers: ['shift'] }, received),
    );

    drag(surface, { shiftKey: true });
    drag(surface);

    expect(received).toEqual([
      'select start 1',
      'select move 1',
      'select move 1',
      'select end 1',
      'pan start 1',
      'pan move 1',
      'pan move 1',
      'pan end 1',
    ]);
  });

  it('lets exactly one of two matching plugins claim a gesture: the later in the array, drawn on top, is offered it first', () => {
    const received: string[] = [];
    const { surface } = gestureChart(dragPlugin('below', {}, received), dragPlugin('above', {}, received));

    drag(surface);

    expect(received).toEqual(['above start 1', 'above move 1', 'above move 1', 'above end 1']);
  });

  it('offers a gesture to one plugin registrations in the order it made them', () => {
    const received: string[] = [];
    const plugin = testPlugin('p', {
      install(ctx) {
        ctx.onGesture({ modifiers: 'any' }, { start: () => received.push('first') });
        ctx.onGesture({}, { start: () => received.push('second') });
      },
    });
    const chart = new ChartCore(createHost().element, { plugins: [plugin] });

    pointer(chart.layers.eventSurface, 'pointerdown');

    expect(received).toEqual(['first']);
  });

  it('gives a gesture no plugin condition matches to no plugin, while hover keeps working', () => {
    const received: string[] = [];
    const { chart, surface } = gestureChart(dragPlugin('pan', { buttons: [0] }, received));
    const hovers: HoverEvent[] = [];
    chart.on('hover', (event) => hovers.push(event));

    pointer(surface, 'pointerdown', { button: 2, x: 5 });
    pointer(surface, 'pointermove', { button: 2, x: 6 });
    env.frames.flush();
    pointer(surface, 'pointerup', { button: 2 });

    expect(received).toEqual([]);
    expect(hovers.map((event) => event.pointer)).toEqual([{ x: 6, y: 0 }]);
  });

  it('matches buttons, modifiers and pointer types exactly as the condition says', () => {
    const received: string[] = [];
    const { surface } = gestureChart(
      dragPlugin('touch', { pointerTypes: ['touch'], buttons: 'any', modifiers: 'any' }, received),
      dragPlugin('ctrl-middle', { buttons: [1], modifiers: ['ctrl'] }, received),
    );

    pointer(surface, 'pointerdown', { pointerType: 'mouse', button: 1, ctrlKey: true, shiftKey: true, pointerId: 1 });
    pointer(surface, 'pointerdown', { pointerType: 'mouse', button: 1, ctrlKey: true, pointerId: 2 });
    pointer(surface, 'pointerdown', { pointerType: 'touch', altKey: true, pointerId: 3 });
    pointer(surface, 'pointerdown', { pointerType: 'pen', pointerId: 4 });

    expect(received).toEqual(['ctrl-middle start 2', 'touch start 3']);
  });

  it('tells every plugin whether a pointer gesture is claimed', () => {
    const received: string[] = [];
    const observer = testPlugin('observer');
    const chart = new ChartCore(createHost().element, { plugins: [observer, dragPlugin('pan', {}, received)] });
    const [ctx] = observer.contexts;
    const surface = chart.layers.eventSurface;

    pointer(surface, 'pointerdown', { pointerId: 7 });
    expect(ctx.isPointerClaimed(7)).toBe(true);
    expect(ctx.isPointerClaimed(8)).toBe(false);

    pointer(surface, 'pointerup', { pointerId: 7 });
    expect(ctx.isPointerClaimed(7)).toBe(false);
  });

  it('captures the pointer to the event surface while a gesture is claimed', () => {
    const { surface } = gestureChart(dragPlugin('pan', {}, []));

    pointer(surface, 'pointerdown', { pointerId: 4 });
    expect(surface.hasPointerCapture(4)).toBe(true);

    pointer(surface, 'pointerup', { pointerId: 4 });
    expect(surface.hasPointerCapture(4)).toBe(false);
  });

  it('releases the claim on pointer-up, so the next pointer-down is offered afresh', () => {
    const received: string[] = [];
    const { surface } = gestureChart(dragPlugin('pan', {}, received), dragPlugin('select', { modifiers: ['shift'] }, received));

    pointer(surface, 'pointerdown');
    pointer(surface, 'pointerup');
    pointer(surface, 'pointerdown', { shiftKey: true });

    expect(received).toEqual(['pan start 1', 'pan end 1', 'select start 1']);
  });

  it('releases the claim on pointer-cancel, delivering cancel only', () => {
    const received: string[] = [];
    const { surface } = gestureChart(dragPlugin('pan', {}, received));

    pointer(surface, 'pointerdown');
    pointer(surface, 'pointercancel');
    pointer(surface, 'pointermove');
    pointer(surface, 'pointerup');

    expect(received).toEqual(['pan start 1', 'pan cancel pointercancel']);
  });

  it('cancels the gesture when its pointer capture is lost without a pointer-up', () => {
    const received: string[] = [];
    const { surface } = gestureChart(dragPlugin('pan', {}, received));

    pointer(surface, 'pointerdown');
    pointer(surface, 'lostpointercapture');
    pointer(surface, 'pointermove');

    expect(received).toEqual(['pan start 1', 'pan cancel lostpointercapture']);
  });

  it('keeps gestures of different pointers apart', () => {
    const received: string[] = [];
    const { surface } = gestureChart(dragPlugin('pan', { pointerTypes: ['touch'] }, received));

    pointer(surface, 'pointerdown', { pointerType: 'touch', pointerId: 1 });
    pointer(surface, 'pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: false });
    pointer(surface, 'pointerup', { pointerType: 'touch', pointerId: 1 });
    pointer(surface, 'pointermove', { pointerType: 'touch', pointerId: 2, isPrimary: false });

    expect(received).toEqual(['pan start 1', 'pan start 2', 'pan end 1', 'pan move 2']);
  });

  it('sends the rest of a gesture to no plugin when the claiming plugin is disposed mid-gesture, then offers the next pointer-down afresh', () => {
    const received: string[] = [];
    const below = dragPlugin('below', {}, received);
    const { chart, surface } = gestureChart(below, dragPlugin('above', {}, received));

    pointer(surface, 'pointerdown');
    chart.reconcilePlugins([below]);
    pointer(surface, 'pointermove');
    pointer(surface, 'pointerup');
    pointer(surface, 'pointerdown');

    expect(received).toEqual(['above start 1', 'below start 1']);
    expect(surface.hasPointerCapture(1)).toBe(true);
  });

  it('stops offering gestures to a registration whose own signal aborted, releasing its claim', () => {
    const received: string[] = [];
    const registration = new AbortController();
    const { chart, surface } = gestureChart(dragPlugin('pan', {}, received, registration.signal));

    pointer(surface, 'pointerdown');
    registration.abort();
    pointer(surface, 'pointermove');
    pointer(surface, 'pointerup');
    pointer(surface, 'pointerdown');

    expect(received).toEqual(['pan start 1']);
    expect(chart.layers.eventSurface.hasPointerCapture(1)).toBe(false);
  });

  it('reports a throwing handler and still ends the gesture on pointer-up', () => {
    const plugin = testPlugin('broken', {
      install: (ctx: PluginContext) =>
        ctx.onGesture(
          {},
          {
            start: () => {
              throw new Error('start failed');
            },
            end: () => {
              throw new Error('end failed');
            },
          },
        ),
    });
    const chart = new ChartCore(createHost().element, { plugins: [plugin] });
    const errors: ChartGLError[] = [];
    chart.on('error', (error) => errors.push(error));
    const surface = chart.layers.eventSurface;

    pointer(surface, 'pointerdown');
    pointer(surface, 'pointerup');

    expect(errors.map((error) => error.message)).toEqual([
      'plugin "broken": a gesture handler threw.',
      'plugin "broken": a gesture handler threw.',
    ]);
    expect(plugin.contexts[0].isPointerClaimed(1)).toBe(false);
  });

  it.each([
    ['a missing start handler', {}, {}, 'the handlers must be an object with a start() method.'],
    ['a non-function move handler', {}, { start: () => {}, move: 3 }, 'handlers.move must be a function.'],
    ['buttons that are not integers', { buttons: ['left'] }, { start: () => {} }, '"buttons" must be an array of PointerEvent.button values, or "any".'],
    ['an unknown modifier', { modifiers: ['hyper'] }, { start: () => {} }, '"modifiers" must be an array of "shift", "alt", "ctrl" and "meta", or "any".'],
    ['an unknown pointer type', { pointerTypes: ['stylus'] }, { start: () => {} }, '"pointerTypes" must be an array of "mouse", "pen" and "touch", or "any".'],
  ])('rejects %s with INVALID_PLUGIN', (_case, condition, handlers, problem) => {
    const plugin = testPlugin('p', {
      install: (ctx) => ctx.onGesture(condition as GestureCondition, handlers as GestureHandlers),
    });

    expect(() => new ChartCore(createHost().element, { plugins: [plugin] })).toThrow(
      expect.objectContaining({ code: 'INVALID_PLUGIN', message: `plugin "p": onGesture(): ${problem}` }),
    );
  });

  it('ignores a registration made after the plugin was disposed', () => {
    const received: string[] = [];
    const late = testPlugin('late');
    const chart = new ChartCore(createHost().element, { plugins: [late] });
    const [ctx] = late.contexts;
    chart.reconcilePlugins([]);

    ctx.onGesture({}, { start: () => received.push('late') });
    pointer(chart.layers.eventSurface, 'pointerdown');

    expect(received).toEqual([]);
  });
});
