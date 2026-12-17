import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { PluginContext, TouchHandling } from './plugin-api.js';
import { testPlugin } from './plugin-host.test-helpers.js';
import { touchActionFor } from './touch-action.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/** A plugin that sets `handling` at install and keeps its context. */
function touchPlugin(name: string, handling?: TouchHandling) {
  return testPlugin(name, {
    install: (ctx: PluginContext) => {
      if (handling !== undefined) ctx.setTouchHandling(handling);
    },
  });
}

describe('touchActionFor', () => {
  it('leaves the property unset when nothing is handled, and keeps the gestures no plugin handles', () => {
    expect(touchActionFor([])).toBeUndefined();
    expect(touchActionFor([{ panX: false }])).toBeUndefined();
    expect(touchActionFor([{ pinchZoom: true }])).toBe('pan-x pan-y');
    expect(touchActionFor([{ panX: true }, { pinchZoom: true }])).toBe('pan-y');
    expect(touchActionFor([{ panY: true }])).toBe('pan-x pinch-zoom');
    expect(touchActionFor([{ panX: true, panY: true }, { pinchZoom: true }])).toBe('none');
  });
});

describe('PluginContext.setTouchHandling', () => {
  it("combines every plugin's handling into the event surface's touch-action, whichever plugins are installed", () => {
    const zoom = touchPlugin('zoom', { pinchZoom: true });
    const pan = touchPlugin('pan', { panX: true });
    const chart = new ChartCore(createHost().element, { plugins: [zoom, pan] });
    const surface = chart.layers.eventSurface;

    expect(surface.style.getPropertyValue('touch-action')).toBe('pan-y');

    chart.reconcilePlugins([pan]);
    expect(surface.style.getPropertyValue('touch-action')).toBe('pan-y pinch-zoom');

    chart.reconcilePlugins([zoom]);
    expect(surface.style.getPropertyValue('touch-action')).toBe('pan-x pan-y');
  });

  it('replaces what the plugin said before, and undefined drops it', () => {
    const plugin = touchPlugin('pan', { panX: true });
    const chart = new ChartCore(createHost().element, { plugins: [plugin] });
    const surface = chart.layers.eventSurface;
    const ctx = plugin.contexts[0];

    ctx.setTouchHandling({ panY: true });
    expect(surface.style.getPropertyValue('touch-action')).toBe('pan-x pinch-zoom');

    ctx.setTouchHandling(undefined);
    expect(surface.style.getPropertyValue('touch-action')).toBe('');
  });

  it('restores the event surface when the last plugin is removed, and when the chart is disposed', () => {
    const first = touchPlugin('zoom', { pinchZoom: true });
    const chart = new ChartCore(createHost().element, { plugins: [first] });
    const surface = chart.layers.eventSurface;

    chart.reconcilePlugins([]);
    expect(surface.style.getPropertyValue('touch-action')).toBe('');

    const second = touchPlugin('pan', { panX: true, panY: true });
    chart.reconcilePlugins([second]);
    expect(surface.style.getPropertyValue('touch-action')).toBe('pinch-zoom');
    chart.dispose();
    expect(surface.style.getPropertyValue('touch-action')).toBe('');
  });

  it('ignores a disposed plugin, and rejects a handling that is not an object of booleans', () => {
    const plugin = touchPlugin('pan');
    const chart = new ChartCore(createHost().element, { plugins: [plugin] });
    const surface = chart.layers.eventSurface;
    const ctx = plugin.contexts[0];

    expect(() => ctx.setTouchHandling({ panX: 'yes' } as unknown as TouchHandling)).toThrow(ChartGLError);
    expect(() => ctx.setTouchHandling(null as unknown as TouchHandling)).toThrow(/setTouchHandling/);

    chart.reconcilePlugins([]);
    ctx.setTouchHandling({ panX: true });
    expect(surface.style.getPropertyValue('touch-action')).toBe('');
    env.frames.flush();
  });
});
