import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRecordsStore } from '../data/records-store.js';
import { ChartCore } from './chart-core.js';
import { createHost, resetChartTestEnvironment, setUpChartTestEnvironment } from './fake-browser.test-helpers.js';
import type { SeriesState } from './plugin-api.js';
import { testChartType, testPlugin } from './plugin-host.test-helpers.js';

beforeEach(() => {
  setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/**
 * Silences and records development warnings. Reached through `globalThis` because the console
 * lint rule, which keeps the library itself from writing to the console, flags any direct use.
 */
function spyOnWarnings() {
  return vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});
}

const columnsOnly = (series: SeriesState) => series.store.kind === 'columns';

function chartWithSeries() {
  const chart = new ChartCore(createHost().element);
  chart.addSeries({ id: 'loss', data: { x: [0, 1], y: [1, 0] } });
  chart.addSeries({ id: 'accuracy', data: { x: [0, 1], y: [0, 1] } });
  chart.addSeries({ id: 'slices', data: createRecordsStore([{ label: 'a', value: 1 }]) });
  return chart;
}

const ids = (series: readonly SeriesState[]) => series.map((entry) => entry.id);

describe('series assignment', () => {
  it('draws every series a chart-type plugin accepts by default, in series order', () => {
    const chart = chartWithSeries();
    const line = testChartType('line', { accepts: columnsOnly });
    const pie = testChartType('pie', { accepts: (series) => series.store.kind === 'records' });

    chart.reconcilePlugins([line, pie]);

    expect(ids(line.contexts[0].drawnSeries())).toEqual(['loss', 'accuracy']);
    expect(ids(pie.contexts[0].drawnSeries())).toEqual(['slices']);
  });

  it('follows the series list as series are added and removed', () => {
    const chart = chartWithSeries();
    const line = testChartType('line', { accepts: columnsOnly });
    chart.reconcilePlugins([line]);

    chart.addSeries({ id: 'lr', data: { x: [0], y: [0] } });
    chart.removeSeries('loss');

    expect(ids(line.contexts[0].drawnSeries())).toEqual(['accuracy', 'lr']);
  });

  it('restricts a chart-type plugin to the series ids of its series option, among those it accepts', () => {
    const chart = chartWithSeries();
    const line = testChartType('line', { series: ['accuracy', 'missing'], accepts: columnsOnly });

    chart.reconcilePlugins([line]);

    expect(ids(line.contexts[0].drawnSeries())).toEqual(['accuracy']);
  });

  it('applies a changed restriction to the installed plugin without reinstalling it', () => {
    const chart = chartWithSeries();
    const installed = testChartType('line', { series: ['loss'] });
    chart.reconcilePlugins([installed]);
    const changed = testChartType('line', { series: ['accuracy'] });

    chart.reconcilePlugins([changed]);

    expect(changed.contexts).toHaveLength(0);
    expect(ids(installed.contexts[0].drawnSeries())).toEqual(['accuracy']);
  });

  it('draws nothing for plugins that are not chart types', () => {
    const chart = chartWithSeries();
    const tooltip = testPlugin('tooltip');

    chart.reconcilePlugins([tooltip]);

    expect(tooltip.contexts[0].drawnSeries()).toEqual([]);
  });

  it('warns in development, once, naming the series and the plugins, when unrestricted chart types both draw a series', () => {
    const warn = spyOnWarnings();
    const chart = chartWithSeries();

    chart.reconcilePlugins([
      testChartType('line', { accepts: columnsOnly }),
      testChartType('area', { accepts: (series) => series.id === 'loss' }),
    ]);
    chart.series('loss').replace({ x: [0], y: [0] });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      'chart-gl: series "loss" is drawn by more than one chart-type plugin: "line", "area". ' +
        'Restrict each chart-type plugin to the series it should draw with its series option.',
    );
  });

  it('warns about a series added later that two unrestricted chart types accept', () => {
    const warn = spyOnWarnings();
    const chart = new ChartCore(createHost().element, {
      plugins: [testChartType('line', { accepts: columnsOnly }), testChartType('scatter', { accepts: columnsOnly })],
    });
    expect(warn).not.toHaveBeenCalled();

    chart.addSeries({ id: 'points', data: { x: [0], y: [0] } });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('series "points"');
  });

  it('draws the series with each plugin and warns not, once either plugin is restricted', () => {
    const warn = spyOnWarnings();
    const chart = chartWithSeries();
    const line = testChartType('line', { accepts: columnsOnly });
    const area = testChartType('area', { accepts: columnsOnly, series: ['loss'] });

    chart.reconcilePlugins([line, area]);

    expect(warn).not.toHaveBeenCalled();
    expect(ids(line.contexts[0].drawnSeries())).toEqual(['loss', 'accuracy']);
    expect(ids(area.contexts[0].drawnSeries())).toEqual(['loss']);
  });

  it('never warns in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = spyOnWarnings();
    const chart = chartWithSeries();

    chart.reconcilePlugins([testChartType('line'), testChartType('area')]);
    chart.addSeries({ id: 'more', data: { x: [0], y: [0] } });

    expect(warn).not.toHaveBeenCalled();
  });

  it('treats a throwing accepts as not accepting, reporting it once', () => {
    const chart = chartWithSeries();
    const messages: string[] = [];
    chart.on('error', (error) => messages.push(error.message));
    const broken = testChartType('broken', {
      accepts: () => {
        throw new Error('accepts failed');
      },
    });

    chart.reconcilePlugins([broken]);

    expect(broken.contexts[0].drawnSeries()).toEqual([]);
    expect(messages).toEqual(['plugin "broken": accepts() threw.']);
  });
});
