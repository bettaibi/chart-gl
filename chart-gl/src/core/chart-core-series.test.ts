import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createColumnsStore } from '../data/columns-store.js';
import { createMatrixStore } from '../data/matrix-store.js';
import { createRecordsStore } from '../data/records-store.js';
import type { DataChangeEvent, SeriesSignal, SeriesSync } from './chart-events.js';
import { ChartCore } from './chart-core.js';
import {
  createHost,
  resetChartTestEnvironment,
  setUpChartTestEnvironment,
  type ChartTestEnvironment,
} from './fake-browser.test-helpers.js';
import { defaultPalette } from './theme.js';

const DEFAULT_PALETTE = defaultPalette();

const INVALID_DATA = expect.objectContaining({ name: 'ChartGLError', code: 'INVALID_DATA' });

const ramp = (length: number, start = 0) => Float64Array.from({ length }, (_, index) => start + index);

let env: ChartTestEnvironment;

beforeEach(() => {
  env = setUpChartTestEnvironment();
});

afterEach(resetChartTestEnvironment);

/**
 * A drawn chart recording its `datachange` events, its data and style signals, and the sync work
 * of each frame. Call `frame()` to run the next frame; it returns that frame's sync work.
 */
function recordingChart() {
  const host = createHost().element;
  const chart = new ChartCore(host);
  const dataChanges: DataChangeEvent[] = [];
  const signals: SeriesSignal[] = [];
  // Held in an object: TypeScript doesn't see the hook assigning a local variable.
  const lastFrame: { syncs?: readonly SeriesSync[] } = {};
  chart.on('datachange', (event) => dataChanges.push(event));
  chart.onSignal('data', (signal) => signals.push(signal));
  chart.addFrameHook('sync', (frame) => {
    lastFrame.syncs = frame.syncs;
  });
  const frameCount = vi.fn();
  chart.on('frame', frameCount);

  return {
    chart,
    host,
    dataChanges,
    signals,
    frameCount,
    /** Runs the next frame and returns its sync work: `undefined` if no frame ran. */
    frame(): readonly SeriesSync[] | undefined {
      lastFrame.syncs = undefined;
      env.frames.flush();
      return lastFrame.syncs;
    },
    reset() {
      dataChanges.length = 0;
      signals.length = 0;
      frameCount.mockClear();
    },
  };
}

/** The sync work of one frame, as `id: changes`. */
function describeSyncs(syncs: readonly SeriesSync[] | undefined) {
  return syncs?.map((sync) => ({ id: sync.series.id, ...sync.changes }));
}

const FULL = { replaced: true, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0 };
const NONE = { replaced: false, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0 };

describe('ChartCore series: adding', () => {
  it('announces an added series as a data change, and syncs its whole store on the next frame', () => {
    const recorder = recordingChart();
    recorder.frame();
    const store = createColumnsStore({ x: ramp(10), y: ramp(10) });

    recorder.chart.addSeries({ id: 'loss', data: store });

    expect(recorder.dataChanges).toEqual([{ seriesId: 'loss', kind: 'added' }]);
    expect(recorder.signals).toEqual([{ type: 'data', seriesId: 'loss', kind: 'added' }]);
    const syncs = recorder.frame();
    expect(describeSyncs(syncs)).toEqual([{ id: 'loss', ...FULL }]);
    expect(syncs![0].store).toBe(store);
    expect(recorder.chart.getSeries('loss')!.store).toBe(store);
  });

  it('creates a columns store from columns, adopting typed arrays, and from { x, y } points', () => {
    const { chart } = recordingChart();
    const x = ramp(3);

    chart.addSeries({ id: 'columns', data: { x, y: [1, 2, 3] } });
    chart.addSeries({ id: 'points', data: [{ x: 1, y: 2 }, { x: 2, y: 4 }] });

    const columns = chart.getSeries('columns')!.store;
    const points = chart.getSeries('points')!.store;
    expect(columns.kind === 'columns' && columns.x).toBe(x);
    expect(columns.kind === 'columns' && columns.id).toBe('columns');
    expect(points.kind === 'columns' && [...points.y[0]]).toEqual([2, 4]);
  });

  it('holds matrix and records stores, and fully syncs them when added', () => {
    const recorder = recordingChart();
    recorder.frame();

    recorder.chart.addSeries({ id: 'attention', data: createMatrixStore({ values: [1, 2, 3, 4], rows: 2, columns: 2 }) });
    recorder.chart.addSeries({ id: 'shares', data: createRecordsStore([{ label: 'A', value: 1 }]) });

    expect(describeSyncs(recorder.frame())).toEqual([
      { id: 'attention', replaced: true },
      { id: 'shares', replaced: true },
    ]);
  });

  it('defaults the name to the id, visibility to visible and the colour to the palette, in insertion order', () => {
    const { chart } = recordingChart();

    chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    chart.addSeries({ id: 'b', name: 'Bee', color: 'red', visible: false, data: { x: [], y: [] } });
    chart.addSeries({ id: 'c', data: { x: [], y: [] } });

    expect(chart.listSeries().map(({ id, name, color, visible }) => ({ id, name, color, visible }))).toEqual([
      { id: 'a', name: 'a', color: DEFAULT_PALETTE[0], visible: true },
      { id: 'b', name: 'Bee', color: 'red', visible: false },
      { id: 'c', name: 'c', color: DEFAULT_PALETTE[2], visible: true },
    ]);
  });

  it('repeats the palette when there are more series than colours', () => {
    const { chart } = recordingChart();

    for (let index = 0; index <= DEFAULT_PALETTE.length; index++) {
      chart.addSeries({ id: `s${index}`, data: { x: [], y: [] } });
    }

    expect(chart.getSeries(`s${DEFAULT_PALETTE.length}`)!.color).toBe(DEFAULT_PALETTE[0]);
  });

  it('rejects a duplicate id with INVALID_DATA and leaves the existing series unchanged', () => {
    const recorder = recordingChart();
    const original = createColumnsStore({ x: [1], y: [1] });
    recorder.chart.addSeries({ id: 'loss', data: original });
    recorder.reset();

    expect(() => recorder.chart.addSeries({ id: 'loss', data: { x: [5], y: [5] } })).toThrow(INVALID_DATA);

    expect(recorder.chart.listSeries()).toHaveLength(1);
    expect(recorder.chart.getSeries('loss')!.store).toBe(original);
    expect(recorder.dataChanges).toEqual([]);
  });

  it.each([
    ['an empty id', { id: '', data: { x: [], y: [] } }],
    ['an id that is not a string', { id: 7 as never, data: { x: [], y: [] } }],
    ['a name that is not a string', { id: 'a', name: 3 as never, data: { x: [], y: [] } }],
    ['a colour that is not a string', { id: 'a', color: 0xff0000 as never, data: { x: [], y: [] } }],
    ['a visibility that is not a boolean', { id: 'a', visible: 'yes' as never, data: { x: [], y: [] } }],
    ['columns of unequal length', { id: 'a', data: { x: [1, 2, 3], y: [1, 2] } }],
    ['no data', { id: 'a', data: undefined as never }],
  ])('rejects %s with INVALID_DATA and adds nothing', (_, definition) => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'existing', data: { x: [], y: [] } });
    recorder.reset();

    expect(() => recorder.chart.addSeries(definition)).toThrow(INVALID_DATA);

    expect(recorder.chart.listSeries().map((series) => series.id)).toEqual(['existing']);
    expect(recorder.dataChanges).toEqual([]);
  });
});

describe('ChartCore series: streaming', () => {
  it('syncs only the 100 appended points on the next frame, and announces the append', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'loss', data: { x: ramp(1000), y: ramp(1000) } });
    recorder.frame();
    recorder.reset();

    recorder.chart.series('loss').append({ x: ramp(100, 1000), y: ramp(100) });

    expect(recorder.dataChanges).toEqual([{ seriesId: 'loss', kind: 'appended' }]);
    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'loss', ...NONE, addedAtTail: 100 }]);
  });

  it('announces prepends and trims, and syncs only their deltas', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: ramp(10, 10), y: ramp(10) } });
    recorder.frame();
    recorder.reset();

    const series = recorder.chart.series('a');
    series.prepend({ x: ramp(5, 5), y: ramp(5) });
    series.trimTail(3);
    series.trimHead(7);

    expect(recorder.dataChanges.map((event) => event.kind)).toEqual(['prepended', 'trimmed', 'trimmed']);
    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...NONE, removedFromHead: 2, removedFromTail: 3 }]);
  });

  it('accumulates every change made before a frame into that frame', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    recorder.frame();

    for (let index = 1; index <= 30; index++) {
      recorder.chart.series('a').append({ x: [index], y: [index] });
      recorder.chart.update();
    }

    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...NONE, addedAtTail: 30 }]);
  });

  it('syncs a change made through the store itself on the next frame, without announcing it', () => {
    const recorder = recordingChart();
    const store = createColumnsStore({ x: [0], y: [0] });
    recorder.chart.addSeries({ id: 'a', data: store });
    recorder.frame();
    recorder.reset();

    store.append({ x: [1, 2], y: [1, 2] });
    expect(env.frames.pending).toBe(0);
    recorder.chart.update();

    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...NONE, addedAtTail: 2 }]);
    expect(recorder.dataChanges).toEqual([]);
  });

  it('schedules a frame for each data change', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    recorder.frame();

    recorder.chart.series('a').append({ x: [1], y: [1] });

    expect(env.frames.pending).toBe(1);
  });

  it('treats a call that changes no data as no change: no event, no frame', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [0], y: [0] } });
    recorder.frame();
    recorder.reset();

    recorder.chart.series('a').append({ x: [], y: [] });
    recorder.chart.series('a').trimHead(0);

    expect(recorder.dataChanges).toEqual([]);
    expect(env.frames.pending).toBe(0);
  });

  it('propagates INVALID_DATA from the store and leaves the series unchanged', () => {
    const recorder = recordingChart();
    const store = createColumnsStore({ x: [1, 2], y: [1, 2] });
    recorder.chart.addSeries({ id: 'a', data: store });
    recorder.reset();
    const revision = store.revision;

    expect(() => recorder.chart.series('a').append({ x: [3, 4], y: [3] })).toThrow(INVALID_DATA);
    expect(() => recorder.chart.series('a').trimHead(-1)).toThrow(INVALID_DATA);

    expect(store.revision).toBe(revision);
    expect(store.length).toBe(2);
    expect(recorder.dataChanges).toEqual([]);
  });

  it('rejects streaming into a series that holds no columns store', () => {
    const { chart } = recordingChart();
    chart.addSeries({ id: 'm', data: createMatrixStore({ values: [1], rows: 1, columns: 1 }) });

    expect(() => chart.series('m').append({ x: [1], y: [1] })).toThrow(INVALID_DATA);
    expect(() => chart.series('m').trimTail(1)).toThrow(INVALID_DATA);
  });
});

describe('ChartCore series: replacing', () => {
  it('fully re-syncs only the replaced series, and announces the replacement', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    recorder.chart.addSeries({ id: 'b', data: { x: [1], y: [1] } });
    recorder.frame();
    recorder.reset();
    const store = createColumnsStore({ x: [1, 2], y: [3, 4] });

    recorder.chart.series('a').replace(store);

    expect(recorder.dataChanges).toEqual([{ seriesId: 'a', kind: 'replaced' }]);
    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...FULL }]);
    expect(recorder.chart.getSeries('a')!.store).toBe(store);
  });

  it('fully re-syncs a replacement store even if it was acknowledged before', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    recorder.frame();
    const store = createColumnsStore({ x: [1, 2], y: [3, 4] });
    store.acknowledgeSync();

    recorder.chart.series('a').replace(store);

    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...FULL }]);
  });

  it('replaces with new columns through a new store, ordered if the old one was', () => {
    const { chart } = recordingChart();
    const original = createColumnsStore({ x: [1, 2], y: [1, 2] }, { ordered: true });
    chart.addSeries({ id: 'a', data: original });

    chart.series('a').replace({ x: [5, 6, 7], y: [1, 2, 3] });

    const store = chart.getSeries('a')!.store;
    expect(store).not.toBe(original);
    expect(store.kind === 'columns' && [store.length, store.ordered]).toEqual([3, true]);
    expect([...original.x]).toEqual([1, 2]);
    expect(() => chart.series('a').replace({ x: [3, 1], y: [1, 2] })).toThrow(INVALID_DATA);
  });

  it('rejects invalid replacement data and keeps the current store', () => {
    const recorder = recordingChart();
    const store = createColumnsStore({ x: [1], y: [1] });
    recorder.chart.addSeries({ id: 'a', data: store });
    recorder.reset();

    expect(() => recorder.chart.series('a').replace({ x: [1, 2], y: [1] })).toThrow(INVALID_DATA);

    expect(recorder.chart.getSeries('a')!.store).toBe(store);
    expect(recorder.dataChanges).toEqual([]);
  });
});

describe('ChartCore series: style', () => {
  it('announces a colour change as a style change, without touching the store, and runs one frame', () => {
    const recorder = recordingChart();
    const store = createColumnsStore({ x: [1], y: [1] });
    recorder.chart.addSeries({ id: 'a', data: store });
    recorder.frame();
    recorder.reset();
    const revision = store.revision;

    recorder.chart.series('a').setStyle({ color: '#e4572e' });

    expect(store.revision).toBe(revision);
    expect(recorder.dataChanges).toEqual([]);
    expect(recorder.signals).toEqual([{ type: 'style', seriesId: 'a', fields: ['color'] }]);
    expect(recorder.chart.getSeries('a')!.color).toBe('#e4572e');
    expect(recorder.frame()).toEqual([]);
    expect(recorder.frameCount).toHaveBeenCalledOnce();
  });

  it('reports every style property that changed, and nothing for values that did not', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', name: 'A', data: { x: [], y: [] } });
    recorder.frame();
    recorder.reset();

    recorder.chart.series('a').setStyle({ name: 'Alpha', visible: false });
    recorder.chart.series('a').setStyle({ name: 'Alpha', visible: false, color: DEFAULT_PALETTE[0] });

    expect(recorder.signals).toEqual([{ type: 'style', seriesId: 'a', fields: ['name', 'visible'] }]);
    const { name, visible } = recorder.chart.getSeries('a')!;
    expect({ name, visible }).toEqual({ name: 'Alpha', visible: false });
  });

  it('does nothing, not even a frame, for a style that changes nothing', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    recorder.frame();
    recorder.reset();

    recorder.chart.series('a').setStyle({});
    recorder.chart.series('a').setStyle({ visible: true });

    expect(recorder.signals).toEqual([]);
    expect(env.frames.pending).toBe(0);
  });

  it('goes back to the palette colour when the colour is set to null', () => {
    const { chart } = recordingChart();
    chart.addSeries({ id: 'a', color: 'red', data: { x: [], y: [] } });

    chart.series('a').setStyle({ color: null });

    expect(chart.getSeries('a')!.color).toBe(DEFAULT_PALETTE[0]);
  });

  it('rejects a style value of the wrong type and changes nothing', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    recorder.reset();

    expect(() => recorder.chart.series('a').setStyle({ name: 'b', visible: 1 as never })).toThrow(INVALID_DATA);

    expect(recorder.chart.getSeries('a')!.name).toBe('a');
    expect(recorder.signals).toEqual([]);
  });

  it('recolours uncoloured series from a new theme palette, announcing each as a style change', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    recorder.chart.addSeries({ id: 'b', color: 'red', data: { x: [], y: [] } });
    recorder.reset();

    recorder.host.style.setProperty('--chartgl-palette', '#000, #111');
    recorder.chart.refreshTheme();

    expect(recorder.chart.listSeries().map((series) => series.color)).toEqual(['rgb(0, 0, 0)', 'red']);
    expect(recorder.signals).toEqual([{ type: 'style', seriesId: 'a', fields: ['color'] }]);
  });
});

describe('ChartCore series: removing', () => {
  it('announces the removal, and consumers release what they cached from the series', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'first', data: { x: [1], y: [1] } });
    recorder.chart.addSeries({ id: 'second', data: { x: [1], y: [1] } });
    // A consumer, such as a renderer, caching a resource per series.
    const cache = new Map(recorder.chart.listSeries().map((series) => [series.id, { released: false }]));
    recorder.chart.onSignal('data', (signal) => {
      if (signal.type === 'data' && signal.kind === 'removed') {
        cache.get(signal.seriesId)!.released = true;
        cache.delete(signal.seriesId);
      }
    });
    const first = cache.get('first')!;
    recorder.frame();
    recorder.reset();

    expect(recorder.chart.removeSeries('first')).toBe(true);

    expect(recorder.dataChanges).toEqual([{ seriesId: 'first', kind: 'removed' }]);
    expect(first.released).toBe(true);
    expect([...cache.keys()]).toEqual(['second']);
    expect(recorder.chart.getSeries('first')).toBeUndefined();
    expect(recorder.chart.listSeries().map((series) => series.id)).toEqual(['second']);
    expect(recorder.frame()).toEqual([]);
  });

  it('announces the default colour shift of the series after a removed one as a style change', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    recorder.chart.addSeries({ id: 'b', data: { x: [], y: [] } });
    recorder.chart.addSeries({ id: 'c', color: 'red', data: { x: [], y: [] } });
    recorder.reset();

    recorder.chart.removeSeries('a');

    expect(recorder.signals).toEqual([
      { type: 'data', seriesId: 'a', kind: 'removed' },
      { type: 'style', seriesId: 'b', fields: ['color'] },
    ]);
    expect(recorder.chart.getSeries('b')!.color).toBe(DEFAULT_PALETTE[0]);
  });

  it('returns false, and announces nothing, for an unknown id', () => {
    const recorder = recordingChart();

    expect(recorder.chart.removeSeries('missing')).toBe(false);
    expect(recorder.dataChanges).toEqual([]);
  });

  it('does no sync work for a series added and removed before any frame', () => {
    const recorder = recordingChart();
    recorder.frame();

    recorder.chart.addSeries({ id: 'brief', data: { x: ramp(5), y: ramp(5) } });
    recorder.chart.removeSeries('brief');

    expect(recorder.frame()).toEqual([]);
    expect(recorder.chart.listSeries()).toEqual([]);
  });

  it('rejects calls through the API of a removed series', () => {
    const { chart } = recordingChart();
    chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    const series = chart.series('a');

    chart.removeSeries('a');

    expect(() => series.append({ x: [2], y: [2] })).toThrow(INVALID_DATA);
    expect(() => series.setStyle({ visible: false })).toThrow(INVALID_DATA);
  });
});

describe('ChartCore series: lookup and errors', () => {
  it('rejects series() for an unknown id, naming the series', () => {
    const { chart } = recordingChart();

    expect(() => chart.series('missing')).toThrow(INVALID_DATA);
    expect(() => chart.series('missing')).toThrow('series "missing": no series has this id.');
  });

  it('names the series in its errors, never a data value', () => {
    const { chart } = recordingChart();
    chart.addSeries({ id: 'loss', data: { x: [1234.5678], y: [8765.4321] } });

    let message = '';
    try {
      chart.addSeries({ id: 'loss', data: { x: [1234.5678], y: [8765.4321] } });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toBe('series "loss": a series with this id already exists.');
  });

  it('keeps the series list stable between changes, and replaces it after one', () => {
    const { chart } = recordingChart();
    chart.addSeries({ id: 'a', data: { x: [], y: [] } });
    const list = chart.listSeries();

    expect(chart.listSeries()).toBe(list);
    chart.addSeries({ id: 'b', data: { x: [], y: [] } });
    expect(chart.listSeries()).not.toBe(list);
    expect(list).toHaveLength(1);
  });
});

describe('ChartCore series: acknowledgement', () => {
  it('acknowledges every store after a frame, so their pending changes read zero', () => {
    const recorder = recordingChart();
    const a = createColumnsStore({ x: [1], y: [1] });
    const b = createMatrixStore({ values: [1], rows: 1, columns: 1 });
    recorder.chart.addSeries({ id: 'a', data: a });
    recorder.chart.addSeries({ id: 'b', data: b });
    recorder.chart.series('a').append({ x: [2], y: [2] });

    recorder.frame();

    expect(a.pendingChanges).toEqual(NONE);
    expect(b.pendingChanges).toEqual({ replaced: false });
    expect(recorder.frame()).toBeUndefined();
  });

  it('fully re-syncs a series changed during a frame, after its changes were collected', () => {
    const recorder = recordingChart();
    recorder.chart.addSeries({ id: 'a', data: { x: [1], y: [1] } });
    recorder.frame();
    let appended = false;
    recorder.chart.addFrameHook('plugins', () => {
      if (appended) return;
      appended = true;
      recorder.chart.series('a').append({ x: [2], y: [2] });
    });

    recorder.chart.update();
    expect(describeSyncs(recorder.frame())).toEqual([]);

    expect(describeSyncs(recorder.frame())).toEqual([{ id: 'a', ...FULL }]);
  });
});
