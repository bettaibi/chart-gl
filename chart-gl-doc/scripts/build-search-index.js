// Builds the docs site search index from the static export (FEAT-015 FR 19).
// Runs after `next build`: reads every exported page's <main>, splits it into sections at its
// h2/h3 headings (whose ids are the ones Nextra rendered, so result links always resolve), and
// writes out/search-index.json for the search box (src/features/docs-search).
// Pagefind is not used: its WebAssembly needs 'wasm-unsafe-eval', which the team CSP forbids.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const OUT_DIR = join(import.meta.dirname, '..', 'out');
const INDEX_FILE = join(OUT_DIR, 'search-index.json');
// Exported but not documentation: build checks (FEAT-009) and the error pages.
const EXCLUDED = [/^checks\//, /^404\//, /^_not-found\//];
// Elements whose text is never searchable.
const SKIPPED_ELEMENTS = new Set(['script', 'style', 'svg', 'button', 'template', 'noscript']);
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const BLOCK_ELEMENTS = new Set(['p', 'li', 'tr', 'td', 'th', 'pre', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'ul', 'ol', 'blockquote', 'br', 'dt', 'dd']);
const SECTION_HEADINGS = new Set(['h2', 'h3']);

if (!existsSync(OUT_DIR)) {
  console.error('build-search-index: out/ does not exist; run `next build` first');
  process.exit(1);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function pageUrl(file) {
  const path = relative(OUT_DIR, file).split(sep).join('/');
  return `/${path.replace(/index\.html$/, '')}`;
}

// Walks the HTML inside <main> as a flat tag stream. The export is React's own well-formed
// output, so a tag scanner is enough; no attribute value in it contains a raw '>'.
function extractSections(html) {
  const start = html.indexOf('<main');
  const end = html.lastIndexOf('</main>');
  if (start === -1 || end === -1) return null;
  const main = html.slice(start, end);

  let title = '';
  const sections = [];
  let current = { id: '', heading: '', text: '' };
  let heading = null; // { tag, id, text } while inside an h1/h2/h3
  const skipStack = []; // tag names of open elements whose content is skipped
  const openTags = []; // to find the close of a skipped element of the same name

  const appendText = (text) => {
    if (heading) heading.text += text;
    else current.text += text;
  };

  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|<!--[\s\S]*?-->/g;
  let cursor = 0;
  for (let match = tagPattern.exec(main); match; match = tagPattern.exec(main)) {
    if (skipStack.length === 0 && match.index > cursor) appendText(decodeEntities(main.slice(cursor, match.index)));
    cursor = tagPattern.lastIndex;
    if (match[0].startsWith('<!--')) continue;

    const [, closing, rawName, attributes, selfClosing] = match;
    const name = rawName.toLowerCase();

    if (closing) {
      // Pop to the matching open element.
      const index = openTags.lastIndexOf(name);
      if (index === -1) continue;
      openTags.length = index;
      let closedSkipped = false;
      while (skipStack.length > 0 && skipStack.at(-1) >= index) {
        skipStack.pop();
        closedSkipped = true;
      }
      if (closedSkipped || skipStack.length > 0) continue;
      if (heading && heading.tag === name) {
        const text = collapse(heading.text);
        if (name === 'h1') {
          title = text;
        } else {
          sections.push(current);
          current = { id: heading.id, heading: text, text: '' };
        }
        heading = null;
      } else if (BLOCK_ELEMENTS.has(name)) {
        appendText(' ');
      }
      continue;
    }

    if (VOID_ELEMENTS.has(name) || selfClosing) {
      if (skipStack.length === 0 && BLOCK_ELEMENTS.has(name)) appendText(' ');
      continue;
    }

    openTags.push(name);
    if (skipStack.length > 0) continue;
    if (SKIPPED_ELEMENTS.has(name) || /\bdata-pagefind-ignore\b/.test(attributes)) {
      skipStack.push(openTags.length - 1);
      continue;
    }
    if (name === 'h1' || SECTION_HEADINGS.has(name)) {
      const id = /\bid="([^"]*)"/.exec(attributes)?.[1];
      // A heading without an id can't be linked to: its text stays in the current section.
      if (name === 'h1' || id) {
        heading = { tag: name, id: decodeEntities(id ?? ''), text: '' };
        continue;
      }
    }
    if (BLOCK_ELEMENTS.has(name)) appendText(' ');
  }
  sections.push(current);

  return {
    title,
    sections: sections
      .map((section) => ({ ...section, text: collapse(section.text) }))
      .filter((section) => section.heading || section.text),
  };
}

const pages = [];
const files = readdirSync(OUT_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name === 'index.html')
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();

for (const file of files) {
  const url = pageUrl(file);
  if (EXCLUDED.some((pattern) => pattern.test(url.slice(1)))) continue;
  const html = readFileSync(file, 'utf8');
  const extracted = extractSections(html);
  if (!extracted) continue;
  const fallbackTitle = decodeEntities(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '').replace(/ – chart-gl$/, '');
  pages.push({ url, title: extracted.title || fallbackTitle || url, sections: extracted.sections });
}

if (pages.length === 0) {
  console.error('build-search-index: no pages found in out/');
  process.exit(1);
}

writeFileSync(INDEX_FILE, JSON.stringify({ version: 1, pages }));
const sectionCount = pages.reduce((total, page) => total + page.sections.length, 0);
const size = readFileSync(INDEX_FILE).length;
console.log(`build-search-index: ${pages.length} pages, ${sectionCount} sections, ${(size / 1024).toFixed(0)} KiB`);
