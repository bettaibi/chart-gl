import type { SearchEntry, SearchHit, SearchIndex, SearchPageResult } from '../types/search-types';

const MAX_PAGES = 10;
const MAX_HITS_PER_PAGE = 3;
const EXCERPT_LENGTH = 180;
const EXCERPT_LEAD = 60;

export function prepareSearchEntries(index: SearchIndex): SearchEntry[] {
  return index.pages.flatMap((page) =>
    page.sections.map((section, order) => ({
      url: section.id ? `${page.url}#${section.id}` : page.url,
      pageUrl: page.url,
      pageTitle: page.title,
      heading: section.heading,
      text: section.text,
      order,
      lowerPageTitle: page.title.toLowerCase(),
      lowerHeading: section.heading.toLowerCase(),
      lowerText: section.text.toLowerCase(),
    })),
  );
}

/** The distinct lower-cased words of a query. */
export function queryTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
}

function scoreEntry(entry: SearchEntry, terms: string[], phrase: string): number {
  let score = 0;
  for (const term of terms) {
    const inTitle = entry.lowerPageTitle.includes(term);
    const inHeading = entry.lowerHeading.includes(term);
    const inText = entry.lowerText.includes(term);
    // Every word must appear somewhere in the section or its page title.
    if (!inTitle && !inHeading && !inText) return 0;
    if (inTitle) score += 10;
    if (inHeading) score += 6;
    if (inText) score += 1;
  }
  if (entry.lowerPageTitle.includes(phrase)) score += 15;
  if (terms.length > 1) {
    if (entry.lowerHeading.includes(phrase)) score += 15;
    if (entry.lowerText.includes(phrase)) score += 5;
  }
  if (entry.lowerPageTitle === phrase) score += 30;
  if (entry.lowerHeading === phrase) score += 20;
  // Between otherwise equal matches, the written guides come before the generated API reference.
  if (!entry.pageUrl.startsWith('/api/')) score += 3;
  return score;
}

/** About EXCERPT_LENGTH characters of the section around the first match, cut at word boundaries. */
function excerptOf(entry: SearchEntry, terms: string[], phrase: string): string {
  const positions = [phrase, ...terms].map((term) => entry.lowerText.indexOf(term)).filter((index) => index >= 0);
  const match = positions.length > 0 ? Math.min(...positions) : 0;
  let start = Math.max(0, match - EXCERPT_LEAD);
  let end = Math.min(entry.text.length, start + EXCERPT_LENGTH);
  if (start > 0) {
    const space = entry.text.indexOf(' ', start);
    if (space !== -1 && space < match) start = space + 1;
  }
  if (end < entry.text.length) {
    const space = entry.text.lastIndexOf(' ', end);
    if (space > match) end = space;
  }
  return `${start > 0 ? '…' : ''}${entry.text.slice(start, end)}${end < entry.text.length ? '…' : ''}`;
}

/**
 * Finds the sections containing every word of the query, grouped by page. Pages are ordered by
 * their best section; a page shows its best few sections. Matches in page titles and headings
 * count more than matches in body text, and the whole phrase more than scattered words.
 */
export function searchDocs(entries: SearchEntry[], query: string): SearchPageResult[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const phrase = terms.join(' ');

  const pages = new Map<string, { title: string; best: number; scored: { entry: SearchEntry; score: number }[] }>();
  for (const entry of entries) {
    const score = scoreEntry(entry, terms, phrase);
    if (score === 0) continue;
    let page = pages.get(entry.pageUrl);
    if (!page) {
      page = { title: entry.pageTitle, best: 0, scored: [] };
      pages.set(entry.pageUrl, page);
    }
    page.best = Math.max(page.best, score);
    page.scored.push({ entry, score });
  }

  return [...pages.entries()]
    .sort(([, a], [, b]) => b.best - a.best)
    .slice(0, MAX_PAGES)
    .map(([pageUrl, page]) => ({
      pageUrl,
      pageTitle: page.title,
      hits: page.scored
        .sort((a, b) => b.score - a.score || a.entry.order - b.entry.order)
        .slice(0, MAX_HITS_PER_PAGE)
        .map(
          ({ entry }): SearchHit => ({
            url: entry.url,
            title: entry.heading || entry.pageTitle,
            excerpt: excerptOf(entry, terms, phrase),
          }),
        ),
    }));
}
