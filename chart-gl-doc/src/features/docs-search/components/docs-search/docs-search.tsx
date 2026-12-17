'use client';

import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { loadSearchEntries } from '../../api/search-index-api';
import { queryTerms, searchDocs } from '../../utils/search-docs';
import { HighlightedText } from '../highlighted-text/highlighted-text';

import type { SearchEntry } from '../../types/search-types';
import type { KeyboardEvent, MouseEvent } from 'react';

const SHORTCUT_IGNORED_TARGETS = new Set(['INPUT', 'SELECT', 'BUTTON', 'TEXTAREA']);

const subscribeToNothing = () => () => {};
const isMacPlatform = () => navigator.userAgent.includes('Mac');
const isServer = () => false;

const loadErrorMessage = (error: unknown) => {
  if (process.env.NODE_ENV !== 'production') {
    return 'The search index is built by `pnpm build` from the exported pages, so search works on the built site only, not under `next dev`.';
  }
  return error instanceof Error ? error.message : 'The search index could not be loaded.';
};

/**
 * The docs site search box, passed to Nextra's layout in place of its Pagefind search, which the
 * team CSP can't run. It searches the static index from `scripts/build-search-index.js`, fetched
 * on first focus. A combobox: arrows move through the results, Enter opens one, Escape clears.
 * `/` or Ctrl+K (⌘K on a Mac) focuses it.
 */
export function DocsSearch() {
  const router = useRouter();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const isMac = useSyncExternalStore(subscribeToNothing, isMacPlatform, isServer);
  const deferredQuery = useDeferredValue(query);

  const results = useMemo(() => (entries ? searchDocs(entries, deferredQuery) : []), [entries, deferredQuery]);
  const terms = useMemo(() => queryTerms(deferredQuery), [deferredQuery]);
  const hits = useMemo(() => results.flatMap((result) => result.hits), [results]);
  // Each page's first option index, for the options' ids and keyboard position.
  const firstHitIndexes = useMemo(
    () => results.map((_, index) => results.slice(0, index).reduce((count, result) => count + result.hits.length, 0)),
    [results],
  );
  const activeHitIndex = Math.min(activeIndex, hits.length - 1);
  const isOpen = isFocused && query.trim() !== '';
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      const input = inputRef.current;
      const active = document.activeElement;
      if (!input || (active && (SHORTCUT_IGNORED_TARGETS.has(active.tagName) || (active as HTMLElement).isContentEditable))) {
        return;
      }
      const isShortcut =
        event.key === '/' || (event.key === 'k' && !event.shiftKey && (isMacPlatform() ? event.metaKey : event.ctrlKey));
      // The layout renders one search box in the navbar and one in the mobile menu: only the
      // visible one takes the shortcut.
      if (!isShortcut || input.offsetParent === null) return;
      event.preventDefault();
      input.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!isOpen || activeHitIndex < 0) return;
    document.getElementById(`${listboxId}-option-${activeHitIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeHitIndex, listboxId]);

  const loadEntries = () => {
    if (entries) return;
    setLoadError(null);
    loadSearchEntries().then(setEntries, (error: unknown) => setLoadError(loadErrorMessage(error)));
  };

  const navigateTo = (url: string) => {
    const [path, hash] = url.split('#');
    setQuery('');
    inputRef.current?.blur();
    if (hash && path === window.location.pathname) {
      window.location.hash = hash;
      return;
    }
    router.push(url);
  };

  const handleFocus = () => {
    setIsFocused(true);
    loadEntries();
  };

  const handleBlur = () => {
    setIsFocused(false);
  };

  const handleChange = (value: string) => {
    setQuery(value);
    setActiveIndex(0);
    loadEntries();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (query) setQuery('');
      else inputRef.current?.blur();
      return;
    }
    if (!isOpen || hits.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((activeHitIndex + 1) % hits.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((activeHitIndex - 1 + hits.length) % hits.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      navigateTo(hits[activeHitIndex].url);
    }
  };

  const handleOptionClick = (event: MouseEvent<HTMLAnchorElement>, url: string) => {
    // Let the browser handle opening in a new tab or window.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateTo(url);
  };

  // Keeps focus in the input while a result is clicked, so the list doesn't close first.
  const handlePanelMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
  };

  return (
    <div className="relative flex items-center text-gray-900 dark:text-gray-300">
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label="Search documentation"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={isOpen && activeHitIndex >= 0 ? optionId(activeHitIndex) : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder="Search documentation…"
        value={query}
        onChange={(event) => handleChange(event.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className="w-full rounded-lg bg-black/5 px-3 py-2 text-base leading-tight outline-none transition-colors placeholder:text-gray-600 focus:bg-transparent focus-visible:ring-2 focus-visible:ring-primary md:w-64 md:text-sm dark:bg-gray-50/10 dark:placeholder:text-gray-400 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {isFocused ? null : (
        <kbd className="pointer-events-none absolute end-1.5 my-1.5 flex h-5 items-center gap-1 rounded border border-gray-200 bg-nextra-bg px-1.5 font-mono text-[11px] font-medium text-gray-600 select-none max-sm:hidden dark:border-neutral-800 dark:text-gray-400">
          {isMac ? '⌘K' : 'CTRL K'}
        </kbd>
      )}
      {isOpen ? (
        <div
          onMouseDown={handlePanelMouseDown}
          className="absolute end-0 top-full z-30 mt-2 max-h-[min(calc(100vh-8rem),400px)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-gray-200 bg-nextra-bg/90 py-2.5 shadow-xl backdrop-blur-md dark:border-neutral-800"
        >
          {loadError ? (
            <p role="alert" className="px-5 py-4 text-sm text-red-500">
              <b className="mb-1 block">Search is unavailable.</b>
              {loadError}
            </p>
          ) : null}
          {!loadError && !entries ? (
            <p role="status" className="px-5 py-4 text-sm text-gray-500">
              Loading…
            </p>
          ) : null}
          {!loadError && entries && hits.length === 0 ? (
            <p role="status" className="px-5 py-4 text-sm text-gray-500">
              No results found.
            </p>
          ) : null}
          <div id={listboxId} role="listbox" aria-label="Search results" hidden={hits.length === 0}>
            {results.map((result, groupIndex) => {
              const groupLabelId = `${listboxId}-group-${groupIndex}`;
              return (
                <div key={result.pageUrl} role="group" aria-labelledby={groupLabelId} className="not-first:mt-5">
                  <div
                    id={groupLabelId}
                    className="mx-2.5 mb-2 border-b border-black/10 px-2.5 pb-1.5 text-xs font-semibold text-gray-600 uppercase select-none dark:border-white/20 dark:text-gray-300"
                  >
                    {result.pageTitle}
                  </div>
                  {result.hits.map((hit, indexInGroup) => {
                    const index = firstHitIndexes[groupIndex] + indexInGroup;
                    const isActive = index === activeHitIndex;
                    return (
                      <NextLink
                        key={hit.url}
                        id={optionId(index)}
                        href={hit.url}
                        role="option"
                        aria-selected={isActive}
                        tabIndex={-1}
                        onClick={(event) => handleOptionClick(event, hit.url)}
                        onMouseMove={() => setActiveIndex(index)}
                        className={`mx-2.5 block scroll-m-12 rounded-md px-2.5 py-2 break-words ${isActive ? 'bg-primary/10 text-primary' : 'text-gray-800 dark:text-gray-300'}`}
                      >
                        <div className="text-base leading-5 font-semibold">
                          <HighlightedText text={hit.title} terms={terms} />
                        </div>
                        {hit.excerpt ? (
                          <div className="mt-1 text-sm leading-[1.35rem] text-gray-600 dark:text-gray-400">
                            <HighlightedText text={hit.excerpt} terms={terms} />
                          </div>
                        ) : null}
                      </NextLink>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
