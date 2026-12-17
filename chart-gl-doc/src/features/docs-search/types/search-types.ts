/** One part of a page: the text from one h2/h3 heading to the next. */
export interface SearchIndexSection {
  /** The heading's id; empty for the text before the page's first heading. */
  id: string;
  heading: string;
  text: string;
}

export interface SearchIndexPage {
  /** The page's path, with its trailing slash. */
  url: string;
  title: string;
  sections: SearchIndexSection[];
}

/** The shape of `search-index.json`, written by `scripts/build-search-index.js`. */
export interface SearchIndex {
  version: 1;
  pages: SearchIndexPage[];
}

/** A section prepared for matching: its link and lower-cased text. */
export interface SearchEntry {
  url: string;
  pageUrl: string;
  pageTitle: string;
  heading: string;
  text: string;
  /** Position of the section in its page, to keep page order between equal scores. */
  order: number;
  lowerPageTitle: string;
  lowerHeading: string;
  lowerText: string;
}

export interface SearchHit {
  url: string;
  title: string;
  excerpt: string;
}

export interface SearchPageResult {
  pageUrl: string;
  pageTitle: string;
  hits: SearchHit[];
}
