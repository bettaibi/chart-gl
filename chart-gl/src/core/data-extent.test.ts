import { describe, expect, it } from 'vitest';

import type { ReadonlyColumnsStore } from '../data/columns-store.js';
import { createColumnsStore } from '../data/columns-store.js';
import type { ColumnsPendingChanges } from '../data/pending-changes.js';
import { createRecordsStore } from '../data/records-store.js';
import type { SeriesSync } from './chart-events.js';
import { DataExtentTracker, finiteExtent } from './data-extent.js';
import type { SeriesState } from './series-registry.js';

function seriesOf(id: string, store: SeriesState['store']): SeriesState {
  return { id, name: id, color: '#000', visible: true, store };
}

/** One frame's sync of `series`, as the registry reports it, then acknowledged. */
function frame(tracker: DataExtentTracker, ...series: SeriesState[]): void {
  const syncs: SeriesSync[] = [];
  for (const entry of series) {
    const { store } = entry;
    if (store.kind === 'columns') syncs.push({ series: entry, store, changes: store.pendingChanges });
    else syncs.push({ series: entry, store, changes: store.pendingChanges });
  }
  tracker.applySyncs(syncs);
  for (const entry of series) (entry.store as unknown as { acknowledgeSync(): void }).acknowledgeSync();
}

describe('finiteExtent', () => {
  it('skips NaN and infinities', () => {
    expect(finiteExtent([3, NaN, -Infinity, 1, Infinity, 7])).toEqual([1, 7]);
    expect(finiteExtent([NaN, Infinity])).toBeUndefined();
    expect(finiteExtent([5, 1, 9], 1, 2)).toEqual([1, 1]);
  });
});

describe('DataExtentTracker', () => {
  it('scans a new series in full: x from its first and last point when ordered, y over every column', () => {
    const tracker = new DataExtentTracker();
    const store = createColumnsStore({ x: [10, 50, 90], y: [[-3.2, 7.9, 0], [1, 2, 3]] }, { ordered: true });

    frame(tracker, seriesOf('a', store));

    expect(tracker.extent('x')).toEqual([10, 90]);
    expect(tracker.extent('y')).toEqual([-3.2, 7.9].map(Math.fround));
  });

  it('grows with appended and prepended points', () => {
    const tracker = new DataExtentTracker();
    const store = createColumnsStore({ x: [10, 20], y: [0, 1] }, { ordered: true });
    const series = seriesOf('a', store);
    frame(tracker, series);

    store.append({ x: [30, 40], y: [5, -2] });
    frame(tracker, series);
    expect(tracker.extent('x')).toEqual([10, 40]);
    expect(tracker.extent('y')).toEqual([-2, 5]);

    store.prepend({ x: [0], y: [9] });
    frame(tracker, series);
    expect(tracker.extent('x')).toEqual([0, 40]);
    expect(tracker.extent('y')).toEqual([-2, 9]);
  });

  it('follows trims on ordered x, but never shrinks y after a trim (time-chart behaviour)', () => {
    const tracker = new DataExtentTracker();
    const store = createColumnsStore({ x: [0, 1, 2, 3], y: [100, 1, 2, -100] }, { ordered: true });
    const series = seriesOf('a', store);
    frame(tracker, series);

    store.trimHead(1);
    store.trimTail(1);
    frame(tracker, series);

    expect(tracker.extent('x')).toEqual([1, 2]);
    expect(tracker.extent('y')).toEqual([-100, 100]);
  });

  it('grows unordered x incrementally and keeps it after trims', () => {
    const tracker = new DataExtentTracker();
    const store = createColumnsStore({ x: [5, -5, 2], y: [0, 0, 0] });
    const series = seriesOf('scatter', store);
    frame(tracker, series);
    expect(tracker.extent('x')).toEqual([-5, 5]);

    store.append({ x: [20, 3], y: [0, 0] });
    frame(tracker, series);
    expect(tracker.extent('x')).toEqual([-5, 20]);

    store.trimTail(2);
    frame(tracker, series);
    expect(tracker.extent('x')).toEqual([-5, 20]);
  });

  it('rescans a replaced series, which can shrink its extent', () => {
    const tracker = new DataExtentTracker();
    const store = createColumnsStore({ x: [0, 100], y: [-50, 50] }, { ordered: true });
    const series = seriesOf('a', store);
    frame(tracker, series);

    store.replace({ x: [10, 20], y: [1, 2] });
    frame(tracker, series);

    expect(tracker.extent('x')).toEqual([10, 20]);
    expect(tracker.extent('y')).toEqual([1, 2]);
  });

  it('forgets a removed series and unions the others', () => {
    const tracker = new DataExtentTracker();
    const a = seriesOf('a', createColumnsStore({ x: [0, 10], y: [0, 1] }, { ordered: true }));
    const b = seriesOf('b', createColumnsStore({ x: [5, 50], y: [-1, 0.5] }, { ordered: true }));
    frame(tracker, a, b);
    expect(tracker.extent('x')).toEqual([0, 50]);

    tracker.remove('b');

    expect(tracker.extent('x')).toEqual([0, 10]);
    expect(tracker.extent('y')).toEqual([0, 1]);
  });

  it('leaves out excluded series, and series without columns', () => {
    const tracker = new DataExtentTracker();
    const a = seriesOf('a', createColumnsStore({ x: [0, 10], y: [0, 1] }, { ordered: true }));
    const b = seriesOf('b', createColumnsStore({ x: [5, 50], y: [-1, 0.5] }, { ordered: true }));
    const pie = seriesOf('pie', createRecordsStore([{ label: 'A', value: 1e9 }]));
    frame(tracker, a, b, pie);

    expect(tracker.extent('x', new Set([b]))).toEqual([0, 10]);
    expect(tracker.extent('x', new Set([a, b]))).toBeUndefined();
  });

  it('treats a series re-added under the same id as new', () => {
    const tracker = new DataExtentTracker();
    frame(tracker, seriesOf('a', createColumnsStore({ x: [0, 100], y: [0, 100] }, { ordered: true })));

    const readded = seriesOf('a', createColumnsStore({ x: [1, 2], y: [1, 2] }, { ordered: true }));
    // Not "replaced": the registry would report one, but the tracker doesn't rely on it.
    tracker.applySyncs([{ series: readded, store: readded.store as ReadonlyColumnsStore, changes: delta({ addedAtTail: 0 }) }]);

    expect(tracker.extent('x')).toEqual([1, 2]);
  });

  it('reads only the appended points: O(k) per frame, not O(series length)', () => {
    const tracker = new DataExtentTracker();
    const length = 10_000;
    const x = Float64Array.from({ length }, (_, index) => Math.sin(index) * 1000);
    const y = Float32Array.from({ length }, (_, index) => Math.cos(index));
    const counted = countingStore(x, y);
    const series = seriesOf('big', counted.store);
    tracker.applySyncs([{ series, store: counted.store, changes: delta({ replaced: true }) }]);
    expect(counted.reads()).toBe(2 * length);

    counted.reset();
    counted.grow(5);
    tracker.applySyncs([{ series, store: counted.store, changes: delta({ addedAtTail: 5 }) }]);

    // Five x values and five y values.
    expect(counted.reads()).toBe(10);
  });
});

function delta(changes: Partial<ColumnsPendingChanges>): ColumnsPendingChanges {
  return { replaced: false, addedAtHead: 0, addedAtTail: 0, removedFromHead: 0, removedFromTail: 0, ...changes };
}

/** An unordered columns store over arrays that count their element reads. */
function countingStore(x: Float64Array, y: Float32Array) {
  let reads = 0;
  let length = x.length;
  const count = <T extends Float64Array | Float32Array>(array: T): T =>
    new Proxy(array, {
      get(target, property) {
        if (typeof property === 'string' && /^\d+$/.test(property)) reads += 1;
        return Reflect.get(target, property, target) as unknown;
      },
    });
  let xView = count(x);
  let yView = count(y);
  const store = {
    kind: 'columns',
    id: undefined,
    ordered: false,
    get length() {
      return length;
    },
    get x() {
      return xView;
    },
    get y() {
      return [yView];
    },
  } as unknown as ReadonlyColumnsStore;
  return {
    store,
    reads: () => reads,
    reset: () => {
      reads = 0;
    },
    grow(added: number) {
      const nextX = new Float64Array(length + added);
      nextX.set(x);
      const nextY = new Float32Array(length + added);
      nextY.set(y);
      for (let index = length; index < length + added; index++) {
        nextX[index] = index;
        nextY[index] = index;
      }
      length += added;
      xView = count(nextX);
      yView = count(nextY);
    },
  };
}
