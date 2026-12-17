import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartGLError } from '../data/chart-gl-error.js';
import { ChartCore } from './chart-core.js';
import { resolveCoordinates } from './coordinate-system.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import type { ChartGLPlugin, CoordinateSystem, PluginContext } from './plugin-api.js';
import { testChartType, testPlugin } from './plugin-host.test-helpers.js';
import type { ViewportChangeEvent } from './viewport-types.js';

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

type Coordinates = readonly CoordinateSystem[];

function chartType<const TName extends string>(name: TName, coordinates: Coordinates = ['cartesian']) {
  return { ...testChartType(name), supportedCoordinates: coordinates };
}

function feature<const TName extends string>(name: TName, coordinates: Coordinates = ['cartesian']) {
  return { ...testPlugin(name), supportedCoordinates: coordinates };
}

/** The names of the given plugins that are installed: their latest context hasn't been aborted. */
function installed(...plugins: readonly (ChartGLPlugin & { readonly contexts: readonly PluginContext[] })[]): string[] {
  return plugins.filter(({ contexts }) => contexts.length > 0 && !contexts[contexts.length - 1].signal.aborted).map(({ name }) => name);
}

function rejections(definitions: readonly ChartGLPlugin[]) {
  const { system, rejected } = resolveCoordinates(definitions);
  return {
    system,
    rejected: [...rejected].map(([definition, error]) => [definition.name, error.code]),
  };
}

describe('resolveCoordinates', () => {
  it('makes a chart with no chart-type plugin Cartesian', () => {
    expect(rejections([])).toEqual({ system: 'cartesian', rejected: [] });
    expect(rejections([feature('tooltip')])).toEqual({ system: 'cartesian', rejected: [] });
  });

  it('makes a chart whose chart types all support Cartesian coordinates Cartesian', () => {
    expect(rejections([chartType('line'), chartType('bars', ['cartesian', 'polar']), feature('zoom')])).toEqual({
      system: 'cartesian',
      rejected: [],
    });
  });

  it('makes a chart with one polar-only chart type polar', () => {
    expect(rejections([chartType('pie', ['polar']), feature('legend', ['cartesian', 'polar'])])).toEqual({
      system: 'polar',
      rejected: [],
    });
  });

  it('rejects the chart types that do not share the first chart type’s system', () => {
    expect(rejections([chartType('line'), chartType('pie', ['polar']), chartType('scatter')])).toEqual({
      system: 'cartesian',
      rejected: [['pie', 'COORDINATE_CONFLICT']],
    });
    expect(rejections([chartType('pie', ['polar']), chartType('line')])).toEqual({
      system: 'polar',
      rejected: [['line', 'COORDINATE_CONFLICT']],
    });
  });

  it('prefers Cartesian coordinates when the first chart type supports both', () => {
    expect(rejections([chartType('any', ['cartesian', 'polar']), chartType('pie', ['polar']), chartType('line')])).toEqual({
      system: 'cartesian',
      rejected: [['pie', 'COORDINATE_CONFLICT']],
    });
  });

  it('allows one chart type on a polar chart, rejecting the others', () => {
    const { system, rejected } = resolveCoordinates([chartType('pie', ['polar']), chartType('radar', ['polar'])]);

    expect(system).toBe('polar');
    expect([...rejected.keys()].map((definition) => definition.name)).toEqual(['radar']);
    expect(rejected.values().next().value?.message).toBe(
      'plugin "radar": a polar chart takes exactly one chart-type plugin, and plugin "pie" comes first.',
    );
  });

  it('rejects other plugins that do not support the chart’s system, in array order', () => {
    expect(rejections([feature('zoom'), chartType('pie', ['polar']), chartType('line'), feature('legend', ['polar'])])).toEqual({
      system: 'polar',
      rejected: [
        ['zoom', 'UNSUPPORTED_COORDINATES'],
        ['line', 'COORDINATE_CONFLICT'],
      ],
    });
  });

  it('names the plugin, its coordinates and the plugins that decided the system', () => {
    const { rejected } = resolveCoordinates([chartType('line'), chartType('area'), chartType('pie', ['polar']), feature('brush')]);
    const messages = [...rejected.values()].map((error) => error.message);

    expect(messages).toEqual([
      'plugin "pie": it supports polar coordinates, but the chart-type plugins "line", "area" make the chart cartesian. A chart\'s chart-type plugins must share one coordinate system.',
    ]);
    expect(resolveCoordinates([chartType('pie', ['polar']), feature('brush')]).rejected.values().next().value?.message).toBe(
      'plugin "brush": it supports cartesian coordinates only, and the chart is polar.',
    );
  });
});

describe('Coordinate systems on a chart', () => {
  /** A chart that installs `plugins` once it's listening, so it hears errors their install reports. */
  function chartWith(plugins: readonly ChartGLPlugin[]) {
    const host = createHost(800, 400);
    const chart = new ChartCore(host.element, { padding: 0 });
    const errors: ChartGLError[] = [];
    const changes: ViewportChangeEvent[] = [];
    chart.on('error', (error) => errors.push(error));
    chart.on('viewportchange', (state) => changes.push(state));
    chart.reconcilePlugins(plugins);
    return { chart, errors, changes };
  }

  it('takes its system from the plugins option at construction', () => {
    const pie = chartType('pie', ['polar']);
    const chart = new ChartCore(createHost().element, { plugins: [pie] });

    expect(chart.coordinateSystem).toBe('polar');
    expect(pie.contexts[0].coordinateSystem).toBe('polar');
  });

  it('is Cartesian with no plugins, with x and y scales', () => {
    const { chart } = chartWith([]);

    expect(chart.coordinateSystem).toBe('cartesian');
    expect(chart.viewport.state.coordinateSystem).toBe('cartesian');
    expect(chart.viewport.scales.coordinateSystem).toBe('cartesian');
  });

  it('is polar with a polar chart type, which every plugin context reports', () => {
    const pie = chartType('pie', ['polar']);
    const legend = feature('legend', ['cartesian', 'polar']);
    const { chart } = chartWith([pie, legend]);

    expect(chart.coordinateSystem).toBe('polar');
    expect(chart.viewport.state.coordinateSystem).toBe('polar');
    expect(chart.viewport.scales.coordinateSystem).toBe('polar');
    expect(pie.contexts[0].coordinateSystem).toBe('polar');
    expect(legend.contexts[0].coordinateSystem).toBe('polar');
  });

  describe('in development builds', () => {
    it('throws COORDINATE_CONFLICT for mixed chart types, installing nothing', () => {
      const line = chartType('line');
      const pie = chartType('pie', ['polar']);

      expect(() => chartWith([line, pie])).toThrow(expect.objectContaining({ code: 'COORDINATE_CONFLICT' }));
      expect(line.contexts).toEqual([]);
    });

    it('throws UNSUPPORTED_COORDINATES for a Cartesian-only plugin on a polar chart', () => {
      expect(() => chartWith([chartType('pie', ['polar']), feature('zoom')])).toThrow(
        expect.objectContaining({ code: 'UNSUPPORTED_COORDINATES', message: expect.stringContaining('plugin "zoom"') }),
      );
    });

    it('throws before changing anything when new plugins would switch the system with a plugin that cannot follow', () => {
      const line = chartType('line');
      const zoom = feature('zoom');
      const pie = chartType('pie', ['polar']);
      const { chart } = chartWith([line, zoom]);

      expect(() => chart.reconcilePlugins([pie, zoom])).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_COORDINATES' }));
      expect(chart.coordinateSystem).toBe('cartesian');
      expect(installed(line, zoom, pie)).toEqual(['line', 'zoom']);
    });
  });

  describe('in production builds', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production');
    });

    it('skips and reports the chart type that conflicts, installing the others', () => {
      const line = chartType('line');
      const pie = chartType('pie', ['polar']);
      const { chart, errors } = chartWith([line, pie]);

      expect(chart.coordinateSystem).toBe('cartesian');
      expect(installed(line, pie)).toEqual(['line']);
      expect(errors.map((error) => error.code)).toEqual(['COORDINATE_CONFLICT']);
    });

    it('skips and reports a second polar chart type', () => {
      const pie = chartType('pie', ['polar']);
      const radar = chartType('radar', ['polar']);
      const { chart, errors } = chartWith([pie, radar]);

      expect(chart.coordinateSystem).toBe('polar');
      expect(installed(pie, radar)).toEqual(['pie']);
      expect(errors.map((error) => error.code)).toEqual(['COORDINATE_CONFLICT']);
    });

    it('skips and reports an interaction plugin that does not support the system', () => {
      const pie = chartType('pie', ['polar']);
      const zoom = feature('zoom');
      const { chart, errors } = chartWith([pie, zoom]);

      expect(chart.coordinateSystem).toBe('polar');
      expect(installed(pie, zoom)).toEqual(['pie']);
      expect(errors.map((error) => error.code)).toEqual(['UNSUPPORTED_COORDINATES']);
    });

    it('re-derives the system when plugins change at runtime, disposing plugins that cannot follow', () => {
      const line = chartType('line');
      const zoom = feature('zoom');
      const legend = feature('legend', ['cartesian', 'polar']);
      const pie = chartType('pie', ['polar']);
      const { chart, errors, changes } = chartWith([line, zoom, legend]);
      chart.addSeries({ id: 'a', data: { x: [0, 10], y: [0, 1] } });
      env.frames.flush();
      const cartesianScales = chart.viewport.scales;
      changes.length = 0;

      chart.reconcilePlugins([pie, zoom, legend]);

      expect(chart.coordinateSystem).toBe('polar');
      expect(installed(line, zoom, legend, pie)).toEqual(['legend', 'pie']);
      expect(legend.contexts).toHaveLength(1);
      expect(legend.contexts[0].coordinateSystem).toBe('polar');
      expect(errors.map((error) => error.code)).toEqual(['UNSUPPORTED_COORDINATES']);
      expect(chart.viewport.scales).not.toBe(cartesianScales);
      expect(chart.viewport.scales.coordinateSystem).toBe('polar');

      env.frames.flush();
      expect(changes).toHaveLength(1);
      expect(changes[0].coordinateSystem).toBe('polar');

      chart.reconcilePlugins([line, legend]);
      env.frames.flush();
      expect(chart.coordinateSystem).toBe('cartesian');
      expect(chart.viewport.state.coordinateSystem).toBe('cartesian');
      expect(changes).toHaveLength(2);
    });
  });
});
