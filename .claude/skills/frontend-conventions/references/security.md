# Frontend security baseline (React + Vite SPA on Cloudflare)

## Contents

- [Why these four](#why-these-four)
- [Content Security Policy](#content-security-policy)
- [No secrets in the browser](#no-secrets-in-the-browser)
- [XSS: let React do the escaping](#xss-let-react-do-the-escaping)
- [Production build cleanliness](#production-build-cleanliness)
- [Security review checklist](#security-review-checklist)

## Why these four

An SPA ships all of its code to every visitor, and everything that code can
read, an attacker's injected script can read too. So the frontend's job is
narrow: keep foreign script from running (CSP, no raw HTML), keep nothing
worth stealing within reach of script (no secrets in storage or the bundle),
and ship nothing that helps an attacker map the app (no source maps, logs or
debug hooks). Authorization is the backend's job; nothing here replaces it.

## Content Security Policy

CSP is the browser-side backstop: if an XSS bug or a compromised dependency
does inject a `<script>`, a strict `script-src` stops it from running or from
loading more code. Set it as an **HTTP response header from Cloudflare**, not a
`<meta>` tag — `frame-ancestors` and reporting don't work in `<meta>`, and the
header covers every response, not just `index.html`.

### Where the header lives

The policy is code: keep it in the repo, next to the app, so it's reviewed with
the change that needs a new origin.

- **Cloudflare Pages, or Workers static assets** → a `public/_headers` file.
  Vite copies `public/` to the root of `dist/`, where Cloudflare reads it.
- **A Worker that generates or rewrites the HTML** (`run_worker_first`, an
  edge-rendered shell, `HTMLRewriter`) → `_headers` doesn't apply to responses
  your Worker builds. Set the header in the Worker — Hono's `secureHeaders`
  middleware takes a `contentSecurityPolicy` option.
- Dashboard Transform Rules work too, but they live outside review; use them
  only if the team already manages headers there.

### The starting policy

```
# public/_headers
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
```

`_headers` takes one line per header — don't wrap the policy across lines.

What makes it strict, and what to leave alone:

- **`script-src 'self'`** with no `'unsafe-inline'`, no `'unsafe-eval'`, no
  `https:`, no `*`. This is the directive that actually stops XSS; every
  loosening of it is a decision for the user, not a fix for a console error.
- **`style-src 'unsafe-inline'`** is the accepted trade-off. React `style={}`
  props are applied through the CSSOM and aren't affected, but component
  libraries (dialogs, drawers, toasts) inject `<style>` elements at runtime.
  Injected CSS is far less dangerous than injected script.
- **`font-src 'self' data:`** because Vite inlines assets under 4 kB
  (`build.assetsInlineLimit`) as `data:` URLs — small font subsets from
  `@fontsource` packages included. Without `data:` the browser blocks them.
- **`object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`** close
  plugin, `<base>`-hijack and clickjacking holes for free.
- **Add third parties by exact origin**, in the directive that needs them, and
  nowhere else. The API on another origin goes in `connect-src`
  (`https://api.example.com`). Google Sign-In needs
  `https://accounts.google.com/gsi/client` in `script-src`,
  `https://accounts.google.com/gsi/` in `frame-src` and `connect-src`, and
  `https://accounts.google.com/gsi/style` in `style-src`. Google Fonts needs
  `https://fonts.googleapis.com` in `style-src` and `https://fonts.gstatic.com`
  in `font-src`. Video/image CDNs or R2 public buckets go in `media-src` /
  `img-src` / `connect-src` (HLS segments are fetched, so `connect-src`).

### Vite specifics

- **Vite's production `index.html` is already compatible**: the entry is an
  external `<script type="module" src="/assets/…">`. What breaks the policy is
  anything *you* put inline in `index.html` — a pre-paint theme script, an
  analytics snippet, an inline `onload=`.
- **Move inline scripts to a file in `public/`** and load it as a classic
  script so it still runs before first paint:

  ```html
  <!-- index.html -->
  <script src="/theme-init.js"></script>
  ```

  A `'sha256-…'` hash in `script-src` also works, but it has to match the exact
  bytes Vite emits and silently breaks the next time someone edits the script.
  The external file never drifts.
- **The dev server is not covered.** `vite dev` relies on inline scripts and
  HMR, and Vite doesn't serve `_headers` in `dev` or `preview`. Test the real
  policy against the build with `npx wrangler pages dev dist` (Pages) or
  `npx wrangler dev` (Workers assets), and watch the console for
  `Refused to …` violations.
- **Rolling out on a live app**: ship the same policy as
  `Content-Security-Policy-Report-Only` for one deploy, fix what it reports,
  then switch to the enforcing header. A new app enforces from day one.

## No secrets in the browser

Two facts drive every rule here. First, **everything in the bundle is public**:
`import.meta.env.VITE_*` values are pasted into the JavaScript at build time and
anyone can read them in DevTools. Second, **`localStorage`, `sessionStorage` and
IndexedDB are readable by any script on the origin** — one XSS bug or one
malicious npm package reads them synchronously and posts them elsewhere, and
`localStorage` keeps them long after the user leaves.

So:

- **No secret API keys in the frontend, ever.** Stripe secret keys, LLM keys,
  database credentials, signing secrets, service tokens: the frontend calls our
  backend, the backend holds the key and calls the third party. `VITE_*` is for
  public identifiers only — the API base URL, a public OAuth client id, a
  Turnstile site key, a monitoring DSN. Never widen Vite's `envPrefix`.
- **Sessions are `HttpOnly` cookies set by the backend.** JavaScript never sees
  the session, so XSS can't steal it. The API client sends it automatically on
  same-origin requests; for an API on another origin, add
  `credentials: 'include'` (and the backend allows credentialed CORS for that
  exact origin). See the API client in `data-layer.md`.
- **Never write a credential to browser storage.** Access tokens, refresh
  tokens, session ids, API keys, passwords, OTPs, seed phrases or private keys
  don't go in `localStorage`, `sessionStorage`, IndexedDB, Cache Storage, a
  cookie written from JS, the URL, or a Zustand `persist` store.
  `sessionStorage` is not a safer variant — it's the same exposure with a
  shorter life.
- **If the backend can only issue bearer tokens**, don't quietly reach for
  `localStorage`. The least-bad fallback is a short-lived access token held in a
  module-scope variable (lost on reload, refreshed through an `HttpOnly`
  refresh cookie). It's still readable by script while the page is open, so
  raise it with the user — the real fix is cookie sessions on the backend.
- **Browser storage is fine for non-sensitive preferences**: theme, language,
  a dismissed banner, a collapsed sidebar. A Zustand `persist` store names
  those fields explicitly with `partialize`, so a token added to the store
  later doesn't get persisted by accident.

## XSS: let React do the escaping

React escapes every value rendered through `{}` — a user's name containing
`<script>` renders as those characters, not as a tag. That is the protection,
and it only holds while every piece of dynamic content goes through it.

- **`dangerouslySetInnerHTML` is off-limits.** So are its back doors: assigning
  `ref.current.innerHTML` / `outerHTML`, `insertAdjacentHTML`,
  `document.write`, `iframe srcDoc` built from data, `eval`, `new Function`,
  and `setTimeout` with a string. If you need markup, build it with JSX.
- **Markdown renders through `react-markdown`**, which produces React elements.
  Don't add `rehype-raw` (it re-enables raw HTML inside the markdown).
- **When a task seems to need raw HTML** — CMS content, an email preview, a
  third-party widget — stop and raise it with the user instead of writing it.
  Usually the content can be stored as markdown or structured data instead. If
  they accept an exception, it lives in one shared component that runs the
  HTML through DOMPurify right before rendering, never inline in a feature.
- **Don't write your own HTML sanitizer either** — not a regex, and not a
  `DOMParser` walk that rebuilds "allowed" tags as React elements. It avoids
  `dangerouslySetInnerHTML` on paper, but URL schemes, encoding tricks and
  parser quirks are exactly where hand-rolled allow-lists leak, and nobody
  maintains it afterwards. Rich text comes through `react-markdown`, or through
  DOMPurify once the user has approved raw HTML.
- **URLs from data are a second sink.** `href={user.website}` with
  `javascript:alert(1)` is script execution. Validate user-supplied URLs where
  they enter, with the protocol pinned: `z.url({ protocol: /^https?$/ })`
  rejects `javascript:` and `data:` (Zod 4). Links to user-supplied URLs get
  `target="_blank" rel="noopener noreferrer"`.
- **Validate input; don't pre-escape it.** Every form already runs a Zod schema
  (`forms.md`): give free-text fields a type, a `.trim()`, a `.max()` length,
  and a format where one exists. Don't HTML-escape text before sending it to
  the server — escaping belongs to the renderer, and doing it early stores
  `&amp;amp;`-style double-encoded text. Client validation is for the user's
  benefit; the backend validates again because anyone can skip the UI.
- **`postMessage` listeners check `event.origin`** against an exact allowlist
  before reading `event.data`.

## Production build cleanliness

A production bundle should contain the app and nothing that explains it.
Source maps hand out the original source, comments and file layout; `console`
output leaks data shapes, ids and sometimes tokens to anyone with DevTools
open; debug routes and hooks are an API nobody secured.

### Vite config

```ts
// vite.config.ts  (Vite 8 — Rolldown + Oxc)
export default defineConfig({
  plugins: [react()],
  build: {
    // Vite's default, written down so nobody flips it to true or 'inline'.
    sourcemap: false,
    rolldownOptions: {
      output: {
        // Replaces Vite's default `minify: true`, so mangling is restated.
        minify: { compress: { dropConsole: true, dropDebugger: true }, mangle: true },
      },
    },
  },
});
```

`build.*` options only affect `vite build`, so local `console.log` debugging
still works in `vite dev`. On Vite 7 and older (esbuild), the equivalent is
`defineConfig(({ command }) => ({ esbuild: command === 'build' ? { drop: ['console', 'debugger'] } : undefined }))`
— the `command` check matters there because `esbuild` options also apply in
dev. Check `package.json` for the Vite major before copying either one.

`dropConsole` removes `console.error` too. That's intended: production errors
go to the monitoring client (`logError` in `quality.md`), which isn't a
`console` call and survives the build.

If the team wants readable stack traces in a monitoring tool, the exception is
`sourcemap: 'hidden'` plus a build step that uploads the maps and deletes them
from `dist/` before deploy. That's the user's call — don't set it up unasked.

### Dev-only code

- **Gate it behind `import.meta.env.DEV`.** Vite replaces it with a literal at
  build time and the minifier deletes the dead branch, so the code — and any
  string in it — never reaches the bundle. Custom `VITE_DEBUG`-style flags
  don't give that guarantee: one wrong value in CI and the debug code ships.
- **Load dev tooling inside the gate**, so even the import disappears:

  ```ts
  if (import.meta.env.DEV) {
    const { worker } = await import('./mocks/browser');
    await worker.start();
  }
  ```

- **No debug routes, mock-data switches, "login as" shortcuts, hard-coded
  localhost or staging URLs, or `window.__something` hooks** outside a `DEV`
  gate.
- Zustand's `devtools` middleware takes `enabled: import.meta.env.DEV`. TanStack
  Query Devtools already render nothing in production builds.

### Verify the build

Config can be overridden by a plugin or a later edit, so check the output, not
the config:

```bash
npm run build
find dist -name '*.map'                            # expect no output
grep -rl 'sourceMappingURL' dist                   # expect no output
grep -rlE 'console\.(log|info|debug|warn|error)\(|debugger' dist/assets   # investigate any hit
```

A hit in the last grep can be third-party code that references `console`
indirectly; a hit in our own code means the drop didn't apply.

## Security review checklist

When reviewing frontend code, these are **Blocking** findings:

- [ ] `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML`/`insertAdjacentHTML`,
      `document.write`, `eval`, `new Function`, or string `setTimeout`
- [ ] `rehype-raw` (or any raw-HTML option) on the markdown renderer
- [ ] A hand-written HTML sanitizer or HTML-to-React converter instead of
      `react-markdown` / DOMPurify
- [ ] A token, session id, key or other credential written to
      `localStorage` / `sessionStorage` / IndexedDB / a JS cookie / the URL, or
      persisted by Zustand
- [ ] A secret in a `VITE_*` variable, in `.env` committed to the repo, or
      hard-coded in source
- [ ] A user-supplied URL rendered in `href`/`src` without protocol validation
- [ ] `sourcemap: true` or `'inline'` in the production build, or no
      console/debugger drop configured
- [ ] Debug routes, mocks or dev tooling not gated by `import.meta.env.DEV`
- [ ] CSP loosened: `'unsafe-inline'` or `'unsafe-eval'` in `script-src`, a
      wildcard or bare `https:` source, or a third-party origin with no
      feature that needs it
- [ ] A new inline `<script>` in `index.html`, or a new third-party origin the
      code uses that `_headers` doesn't allow (it'll be blocked in production)
