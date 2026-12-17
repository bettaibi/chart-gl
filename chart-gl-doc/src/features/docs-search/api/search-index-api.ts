import { prepareSearchEntries } from '../utils/search-docs';

import type { SearchEntry, SearchIndex } from '../types/search-types';

const SEARCH_INDEX_URL = '/search-index.json';

let entriesPromise: Promise<SearchEntry[]> | null = null;

/**
 * Fetches the static search index once per page load and prepares it for matching. Every search
 * box on the page shares the one request. A failed request is forgotten, so the next focus retries.
 */
export function loadSearchEntries(): Promise<SearchEntry[]> {
  entriesPromise ??= fetch(SEARCH_INDEX_URL)
    .then(async (response) => {
      if (!response.ok) throw new Error(`The search index request failed with status ${response.status}.`);
      const index = (await response.json()) as SearchIndex;
      return prepareSearchEntries(index);
    })
    .catch((error: unknown) => {
      entriesPromise = null;
      throw error;
    });
  return entriesPromise;
}
