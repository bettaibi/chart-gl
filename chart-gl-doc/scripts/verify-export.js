// Checks the static export and its Vercel headers against the docs hardening rules
// (FEAT-001 FR 11–13, Architecture §11).
// Runs after `next build`; exits non-zero on any violation.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SITE_ROOT = join(import.meta.dirname, '..');
const OUT_DIR = join(SITE_ROOT, 'out');
const SECTIONS = ['getting-started', 'concepts', 'charts', 'plugins', 'guides', 'api'];
const REQUIRED_CSP_SOURCES = ["script-src 'self'", "style-src 'self' 'unsafe-inline'", "worker-src 'self' blob:"];

const files = readdirSync(OUT_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));
const problems = [];

for (const file of files) {
  const path = relative(OUT_DIR, file);
  if (file.endsWith('.map')) problems.push(`source map in the export: ${path}`);
  if (/\.(js|css|html)$/.test(file) && readFileSync(file, 'utf8').includes('sourceMappingURL=')) {
    problems.push(`source map reference in ${path}`);
  }
}

// Vercel serves the export with the headers in vercel.json; the CSP must cover every path.
const vercelConfigPath = join(SITE_ROOT, 'vercel.json');
if (!existsSync(vercelConfigPath)) {
  problems.push('vercel.json is missing: Vercel would serve no CSP');
} else {
  const { headers: rules = [], git } = JSON.parse(readFileSync(vercelConfigPath, 'utf8'));
  // Production docs deploy only on release (FEAT-001 FR 29, FEAT-036), never on a push to main.
  if (git?.deploymentEnabled?.main !== false) problems.push('vercel.json must turn off Git deployments of main');
  const csp = rules
    .find((rule) => rule.source === '/(.*)')
    ?.headers?.find((header) => header.key === 'Content-Security-Policy')?.value;
  if (!csp) problems.push('vercel.json sets no Content-Security-Policy for every path ("source": "/(.*)")');
  for (const source of REQUIRED_CSP_SOURCES) {
    if (csp && !csp.includes(source)) problems.push(`the CSP is missing "${source}"`);
  }
}

for (const section of SECTIONS) {
  if (!existsSync(join(OUT_DIR, section, 'index.html'))) problems.push(`section page /${section}/ was not exported`);
}

// The site search reads out/search-index.json (scripts/build-search-index.js); it must cover
// every section (FEAT-015 FR 19).
const searchIndexPath = join(OUT_DIR, 'search-index.json');
if (!existsSync(searchIndexPath)) {
  problems.push('the search index out/search-index.json was not built');
} else {
  const indexedUrls = new Set(JSON.parse(readFileSync(searchIndexPath, 'utf8')).pages.map((page) => page.url));
  for (const section of SECTIONS) {
    if (!indexedUrls.has(`/${section}/`)) problems.push(`the search index has no entry for /${section}/`);
  }
}

// public/llms.txt is served at /llms.txt: the guide AI coding agents read to use chart-gl.
if (!existsSync(join(OUT_DIR, 'llms.txt'))) problems.push('/llms.txt was not exported (chart-gl-doc/public/llms.txt)');

// A server component renders ChartGL on content/checks/server-component.mdx: server rendering
// outputs the host element only, empty, with its accessible name (FEAT-009).
const serverComponentPage = join(OUT_DIR, 'checks', 'server-component', 'index.html');
if (!existsSync(serverComponentPage)) {
  problems.push('the server component check page /checks/server-component/ was not exported');
} else {
  const hosts = readFileSync(serverComponentPage, 'utf8').match(/<div[^>]*\brole="figure"[^>]*>[\s\S]*?<\/div>/g) ?? [];
  const expected = '<div style="width:100%;height:160px" role="figure" aria-label="Server-rendered chart"></div>';
  if (hosts.length !== 1 || hosts[0] !== expected) {
    problems.push(`/checks/server-component/ should hold exactly ${expected}, found: ${hosts.join(' ') || 'none'}`);
  }
}

// Every internal link resolves to an exported page, and a link to a heading to an id on that page
// (FEAT-015: guides and concepts link across sections and into the API reference).
const pageIds = new Map();
const idsOf = (page) => {
  if (!pageIds.has(page)) {
    const ids = [...readFileSync(page, 'utf8').matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
    pageIds.set(page, new Set(ids));
  }
  return pageIds.get(page);
};
const decodeEntities = (value) =>
  value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&#39;', "'");
const brokenLinks = new Set();
for (const file of files.filter((candidate) => candidate.endsWith('.html'))) {
  const from = `/${relative(OUT_DIR, file).replaceAll('\\', '/')}`;
  for (const [, href] of readFileSync(file, 'utf8').matchAll(/(?<![\w-])href="(\/(?!\/)[^"]*)"/g)) {
    const [pathAndQuery, rawHash] = decodeEntities(href).split('#');
    const path = decodeURIComponent(pathAndQuery.split('?')[0]);
    // A page is exported as <path>/index.html (trailingSlash); an asset as the file itself.
    const target = [join(OUT_DIR, path, 'index.html'), join(OUT_DIR, path)].find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    );
    if (target === undefined) {
      brokenLinks.add(`${from} links to ${href}, which was not exported`);
    } else if (rawHash && target.endsWith('.html') && !idsOf(target).has(decodeURIComponent(rawHash))) {
      brokenLinks.add(`${from} links to ${href}, but that page has no element with id "${rawHash}"`);
    }
  }
}
problems.push(...[...brokenLinks].map((link) => `broken link: ${link}`));

if (problems.length > 0) {
  console.error(`Docs export check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  process.exit(1);
}

// Inline scripts are blocked by `script-src 'self'` (no nonce or hash). Reported, not failed:
// whether the docs keep the unchanged team CSP is an open architecture question (FEAT-001 §20).
const pages = files.filter((file) => file.endsWith('.html'));
const inlineScripts = pages.reduce(
  (count, file) =>
    count +
    [...readFileSync(file, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(
      ([, attributes, body]) => !/\bsrc=/.test(attributes) && body.trim() !== '',
    ).length,
  0,
);
console.log(`Docs export check passed (${pages.length} pages).`);
if (inlineScripts > 0) {
  console.log(
    `Note: ${inlineScripts} inline <script> blocks across ${pages.length} pages; the team CSP (script-src 'self') blocks them.`,
  );
}
