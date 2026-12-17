/**
 * What changed in a store since its last acknowledged sync. Matrix and records stores only
 * change wholesale, so this is all they report.
 */
export interface StorePendingChanges {
  /**
   * `true` when consumers must discard what they synced from this store and sync all of it
   * again. It is set by a full replacement, and on a new store that has never been synced.
   */
  readonly replaced: boolean;
}

/**
 * What changed in a columns store since its last acknowledged sync, so a frame uploads only new
 * or removed ranges. These are time-chart's `pushed_front`, `pushed_back`, `poped_front` and
 * `poped_back` counters.
 *
 * The store's current points are, in order: `addedAtHead` new points, the points that survive
 * from the last sync, and `addedAtTail` new points. The removed counts are synced points no
 * longer in the store.
 *
 * While {@link StorePendingChanges.replaced} is `true` all four counts read 0: re-sync the whole
 * store instead of applying deltas.
 */
export interface ColumnsPendingChanges extends StorePendingChanges {
  /** Points prepended since the last sync and still in the store. */
  readonly addedAtHead: number;
  /** Points appended since the last sync and still in the store. */
  readonly addedAtTail: number;
  /** Synced points trimmed from the head since the last sync. */
  readonly removedFromHead: number;
  /** Synced points trimmed from the tail since the last sync. */
  readonly removedFromTail: number;
}

/** One end of a columns store. */
export type StoreEnd = 'head' | 'tail';

let lastRevision = 0;

/**
 * Revisions come from one counter shared by every store, so a revision is never reused, even
 * by another store. A cache keyed on a revision therefore also notices its store being swapped
 * for a different one.
 */
function nextRevision(): number {
  lastRevision += 1;
  return lastRevision;
}

/**
 * What changed since one consumer's last acknowledgement. Every store has one for the frame's
 * sync, and one more per observer (see {@link ChangeTracker.observe}).
 */
export class PendingDeltas {
  // A consumer that has never synced syncs all of the store.
  #replaced = true;
  #addedAtHead = 0;
  #addedAtTail = 0;
  #removedFromHead = 0;
  #removedFromTail = 0;
  // Points from the last sync still in the store, between the head and tail additions.
  #synced = 0;

  get replaced(): boolean {
    return this.#replaced;
  }

  /** Records `count` points added at one end. */
  added(end: StoreEnd, count: number): void {
    if (this.#replaced) return;
    if (end === 'head') this.#addedAtHead += count;
    else this.#addedAtTail += count;
  }

  /**
   * Records `count` points removed from one end. Points added since the last sync go first, so
   * adding then trimming within one frame leaves only what survives (time-chart's `pop` and
   * `shift`). Then synced points, then, once those are gone, the other end's additions.
   */
  removed(end: StoreEnd, count: number): void {
    if (this.#replaced) return;

    let remaining = count;
    const fromSameEnd = Math.min(remaining, end === 'head' ? this.#addedAtHead : this.#addedAtTail);
    if (end === 'head') this.#addedAtHead -= fromSameEnd;
    else this.#addedAtTail -= fromSameEnd;
    remaining -= fromSameEnd;

    const fromSynced = Math.min(remaining, this.#synced);
    this.#synced -= fromSynced;
    if (end === 'head') this.#removedFromHead += fromSynced;
    else this.#removedFromTail += fromSynced;
    remaining -= fromSynced;

    const fromOtherEnd = Math.min(remaining, end === 'head' ? this.#addedAtTail : this.#addedAtHead);
    if (end === 'head') this.#addedAtTail -= fromOtherEnd;
    else this.#addedAtHead -= fromOtherEnd;
  }

  /** Records a full replacement: pending deltas are discarded and the consumer re-syncs everything. */
  replacedAll(): void {
    this.#replaced = true;
    this.#resetCounts();
    this.#synced = 0;
  }

  /** Records that the consumer has synced the store's `length` current points. */
  acknowledge(length: number): void {
    this.#replaced = false;
    this.#resetCounts();
    this.#synced = length;
  }

  snapshot(): ColumnsPendingChanges {
    return {
      replaced: this.#replaced,
      addedAtHead: this.#addedAtHead,
      addedAtTail: this.#addedAtTail,
      removedFromHead: this.#removedFromHead,
      removedFromTail: this.#removedFromTail,
    };
  }

  #resetCounts(): void {
    this.#addedAtHead = 0;
    this.#addedAtTail = 0;
    this.#removedFromHead = 0;
    this.#removedFromTail = 0;
  }
}

/**
 * The revision and pending-change bookkeeping behind every store. Callers validate first and
 * report a change only once it has happened, with counts already clamped to what the store held.
 *
 * The frame's sync reads and acknowledges the store's own pending changes. A consumer that runs
 * at other times, such as a transform, observes the store instead: it gets deltas of its own,
 * acknowledged separately, so neither consumer can reset what the other has yet to see.
 */
export class ChangeTracker {
  #revision = nextRevision();
  readonly #sync = new PendingDeltas();
  readonly #observers = new Set<PendingDeltas>();

  get revision(): number {
    return this.#revision;
  }

  get replaced(): boolean {
    return this.#sync.replaced;
  }

  /** Records `count` points added at one end. */
  added(end: StoreEnd, count: number): void {
    if (count === 0) return;
    this.#revision = nextRevision();
    this.#sync.added(end, count);
    for (const observer of this.#observers) observer.added(end, count);
  }

  /** Records `count` points removed from one end. See {@link PendingDeltas.removed}. */
  removed(end: StoreEnd, count: number): void {
    if (count === 0) return;
    this.#revision = nextRevision();
    this.#sync.removed(end, count);
    for (const observer of this.#observers) observer.removed(end, count);
  }

  /** Records a full replacement: pending deltas are discarded and consumers re-sync everything. */
  replacedAll(): void {
    this.#revision = nextRevision();
    this.#sync.replacedAll();
    for (const observer of this.#observers) observer.replacedAll();
  }

  /** Records that the frame's sync has synced the store's `length` current points. */
  acknowledge(length: number): void {
    this.#sync.acknowledge(length);
  }

  columnsSnapshot(): ColumnsPendingChanges {
    return this.#sync.snapshot();
  }

  /**
   * Starts tracking changes for one more consumer. Its deltas start as a full replacement,
   * because it has synced nothing yet. Pass them to {@link ChangeTracker.unobserve} when done,
   * or the tracker keeps updating them.
   */
  observe(): PendingDeltas {
    const deltas = new PendingDeltas();
    this.#observers.add(deltas);
    return deltas;
  }

  /** Stops tracking changes for a consumer added by {@link ChangeTracker.observe}. */
  unobserve(deltas: PendingDeltas): void {
    this.#observers.delete(deltas);
  }
}
