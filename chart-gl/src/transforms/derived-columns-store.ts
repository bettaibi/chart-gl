import type { ReadonlyColumnsStore } from '../data/columns-store.js';

/**
 * A columns store that a transform derives from its inputs and owns, such as stacked bounds or
 * histogram bins.
 *
 * Consumers read it like any columns store: the same columns, `revision` and `pendingChanges`. A
 * renderer that syncs it to the GPU acknowledges the sync with `acknowledgeSync()`, as the frame
 * does for series stores. Only the transform changes its data; it stays the same object for the
 * transform's lifetime, and is emptied when the transform is disposed.
 */
export interface DerivedColumnsStore extends ReadonlyColumnsStore {
  /**
   * Records that the consumer has synced the store's current contents: all pending counts read 0
   * and `replaced` reads `false` until the transform next changes it.
   */
  acknowledgeSync(): void;
}
