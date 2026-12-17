import { describe, expect, it } from 'vitest';

import {
  createColumnsStore,
  observeColumnsChanges,
  type ColumnsStore,
  type ReadonlyColumnsStore,
} from './columns-store.js';
import type { ColumnsPendingChanges } from './pending-changes.js';

const ramp = (length: number, start = 0) => Float64Array.from({ length }, (_, index) => start + index);

const NO_CHANGES: ColumnsPendingChanges = {
  replaced: false,
  addedAtHead: 0,
  addedAtTail: 0,
  removedFromHead: 0,
  removedFromTail: 0,
};

const pending = (changes: Partial<ColumnsPendingChanges>): ColumnsPendingChanges => ({ ...NO_CHANGES, ...changes });

/** An ordered store of `length` points (x = 0 … length - 1), all synced. */
function syncedStore(length: number): ColumnsStore {
  const store = createColumnsStore({ x: ramp(length), y: new Float32Array(length) }, { ordered: true });
  store.acknowledgeSync();
  return store;
}

const batch = (from: number, count: number) => ({ x: ramp(count, from), y: new Float32Array(count) });

describe('pending changes', () => {
  it('reports a new store as a full replacement, since nothing has been synced', () => {
    const store = createColumnsStore({ x: ramp(5), y: new Float32Array(5) });

    expect(store.pendingChanges).toEqual(pending({ replaced: true }));
  });

  it('reads zero everywhere once a sync is acknowledged', () => {
    const store = syncedStore(10);
    store.append(batch(10, 3));
    store.prepend(batch(-3, 3));
    store.trimHead(1);

    store.acknowledgeSync();

    expect(store.pendingChanges).toEqual(NO_CHANGES);
  });

  it('reports appended points as added at the tail and nothing else', () => {
    const store = syncedStore(1_000);

    store.append(batch(1_000, 10));

    expect(store.pendingChanges).toEqual(pending({ addedAtTail: 10 }));
  });

  it('reports prepended points as added at the head', () => {
    const store = syncedStore(1_000);

    store.prepend(batch(-3, 3));

    expect(store.pendingChanges).toEqual(pending({ addedAtHead: 3 }));
  });

  it('reports trimmed synced points as removed from the head or the tail', () => {
    const store = syncedStore(1_000);

    store.trimHead(5);
    store.trimTail(7);

    expect(store.pendingChanges).toEqual(pending({ removedFromHead: 5, removedFromTail: 7 }));
  });

  it('cancels points appended and then trimmed from the tail before the next sync', () => {
    const store = syncedStore(1_000);

    store.append(batch(1_000, 10));
    store.trimTail(4);

    expect(store.pendingChanges).toEqual(pending({ addedAtTail: 6, removedFromTail: 0 }));
  });

  it('cancels points prepended and then trimmed from the head before the next sync', () => {
    const store = syncedStore(1_000);

    store.prepend(batch(-3, 3));
    store.trimHead(3);

    expect(store.pendingChanges).toEqual(NO_CHANGES);
  });

  it('removes synced points once the new tail points are gone', () => {
    const store = syncedStore(100);

    store.append(batch(100, 10));
    store.trimTail(15);

    expect(store.pendingChanges).toEqual(pending({ addedAtTail: 0, removedFromTail: 5 }));
  });

  it('reaches the other end additions once the synced points are gone', () => {
    const fromHead = syncedStore(10);
    fromHead.append(batch(10, 5));
    fromHead.trimHead(12);

    const fromTail = syncedStore(10);
    fromTail.prepend(batch(-3, 3));
    fromTail.trimTail(Infinity);

    expect(fromHead.pendingChanges).toEqual(pending({ removedFromHead: 10, addedAtTail: 3 }));
    expect(fromTail.pendingChanges).toEqual(pending({ removedFromTail: 10 }));
    expect(fromTail.length).toBe(0);
  });

  it('keeps head and tail bookkeeping independent', () => {
    const store = syncedStore(100);

    store.prepend(batch(-2, 2));
    store.append(batch(100, 4));
    store.trimHead(3);
    store.trimTail(1);

    expect(store.pendingChanges).toEqual(pending({ removedFromHead: 1, addedAtTail: 3 }));
    expect(store.length).toBe(102);
  });

  it('expresses index-based removal and insertion with the same bookkeeping', () => {
    const store = syncedStore(10);

    store.insert(10, batch(10, 2));
    store.insert(0, batch(-1, 1));
    store.remove(0, 3);
    store.remove(7, 12);

    expect(store.pendingChanges).toEqual(pending({ removedFromHead: 2, addedAtTail: 0, removedFromTail: 1 }));
  });

  it('discards pending deltas on a full replacement, and reports only the replacement until the next sync', () => {
    const store = syncedStore(100);
    store.append(batch(100, 10));
    store.trimHead(5);

    store.replace({ x: ramp(50), y: new Float32Array(50) });
    store.append(batch(50, 5));
    store.trimHead(2);

    expect(store.pendingChanges).toEqual(pending({ replaced: true }));

    store.acknowledgeSync();
    store.append(batch(55, 1));

    expect(store.pendingChanges).toEqual(pending({ addedAtTail: 1 }));
  });

  it('returns a snapshot that later changes do not alter', () => {
    const store = syncedStore(10);
    const before = store.pendingChanges;

    store.append(batch(10, 1));

    expect(before).toEqual(NO_CHANGES);
  });
});

describe('revision', () => {
  it('increases on every kind of data mutation', () => {
    const store = syncedStore(100);
    const revisions = [store.revision];
    const mutations = [
      () => store.append(batch(100, 1)),
      () => store.prepend(batch(-1, 1)),
      () => store.trimHead(1),
      () => store.trimTail(1),
      () => store.insert(store.length, batch(200, 1)),
      () => store.remove(0, 1),
      () => store.replace({ x: ramp(3), y: new Float32Array(3) }),
    ];

    for (const mutate of mutations) {
      mutate();
      revisions.push(store.revision);
    }

    for (let index = 1; index < revisions.length; index++) {
      expect(revisions[index]).toBeGreaterThan(revisions[index - 1]);
    }
  });

  it('does not change on an acknowledged sync or an operation that changes nothing', () => {
    const store = syncedStore(10);
    const { revision } = store;

    store.acknowledgeSync();
    store.append(batch(10, 0));
    store.trimHead(0);
    store.trimTail(0);
    store.remove(4, 4);

    expect(store.revision).toBe(revision);
  });

  it('is not reused across stores', () => {
    const first = syncedStore(10);
    first.append(batch(10, 1));

    const second = syncedStore(10);

    expect(second.revision).toBeGreaterThan(first.revision);
  });

  it('does not change on a rejected operation', () => {
    const store = syncedStore(10);
    const { revision } = store;

    expect(() => store.append(batch(0, 2))).toThrow();
    expect(() => store.remove(2, 4)).toThrow();

    expect(store.revision).toBe(revision);
  });
});

describe('change observers', () => {
  it('start as a full replacement, since the observer has seen nothing yet', () => {
    const store = syncedStore(10);

    const observer = observeColumnsChanges(store);

    expect(observer?.pendingChanges).toEqual(pending({ replaced: true }));
  });

  it('track deltas independently of the frame\'s sync', () => {
    const store = syncedStore(100);
    const observer = observeColumnsChanges(store);
    observer?.acknowledge();

    store.append(batch(100, 10));
    store.acknowledgeSync();
    store.trimHead(4);

    expect(store.pendingChanges).toEqual(pending({ removedFromHead: 4 }));
    expect(observer?.pendingChanges).toEqual(pending({ addedAtTail: 10, removedFromHead: 4 }));
  });

  it('are acknowledged one by one, without touching the store\'s own pending changes', () => {
    const store = syncedStore(100);
    const first = observeColumnsChanges(store);
    const second = observeColumnsChanges(store);
    first?.acknowledge();
    second?.acknowledge();
    store.prepend(batch(-3, 3));

    first?.acknowledge();

    expect(first?.pendingChanges).toEqual(NO_CHANGES);
    expect(second?.pendingChanges).toEqual(pending({ addedAtHead: 3 }));
    expect(store.pendingChanges).toEqual(pending({ addedAtHead: 3 }));
  });

  it('report a replacement of the store', () => {
    const store = syncedStore(10);
    const observer = observeColumnsChanges(store);
    observer?.acknowledge();

    store.replace({ x: ramp(5), y: new Float32Array(5) });

    expect(observer?.pendingChanges).toEqual(pending({ replaced: true }));
  });

  it('stop tracking once released, and then report a replacement', () => {
    const store = syncedStore(10);
    const observer = observeColumnsChanges(store);
    observer?.acknowledge();

    observer?.release();
    observer?.release();
    store.append(batch(10, 2));
    observer?.acknowledge();

    expect(observer?.pendingChanges).toEqual(pending({ replaced: true }));
  });

  it('are not available for a store not made by createColumnsStore', () => {
    const store = syncedStore(3);
    // A custom implementation of the read-only interface, delegating to a real store.
    const custom: ReadonlyColumnsStore = {
      kind: 'columns',
      id: undefined,
      ordered: true,
      get length() {
        return store.length;
      },
      get revision() {
        return store.revision;
      },
      get x() {
        return store.x;
      },
      get y() {
        return store.y;
      },
      y0: undefined,
      category: undefined,
      size: undefined,
      color: undefined,
      origin: 0,
      pendingChanges: NO_CHANGES,
      relativeX: (start, end, target) => store.relativeX(start, end, target),
    };

    expect(observeColumnsChanges(custom)).toBeUndefined();
  });
});
