---
name: frontend-conventions
description: >-
  The team's React + TypeScript conventions: components as regular function
  declarations with `interface` props, arrow-function handlers, feature-based
  self-contained modules, TanStack Query over `fetch` (never axios), Zustand for
  client state, React Hook Form + Zod for forms, Tailwind with the dandy-ui
  component library, a strict rule that no unit, integration, or Playwright
  e2e tests are written unless the user explicitly asks, and a frontend security
  baseline: a strict Content Security Policy set via Cloudflare, no tokens or
  secrets in localStorage / sessionStorage or the bundle, no
  dangerouslySetInnerHTML, and production builds without source maps, console
  output, or debug code. Use this skill whenever writing, scaffolding,
  reviewing, or refactoring any React / Next.js / Vite code — a component, page,
  hook, form, store, data-fetching layer, auth or session handling, feature
  folder, UI styling, `vite.config.ts`, `index.html`, or Cloudflare `_headers` —
  even when the user never says "conventions", "guidelines", "style guide", or
  "security". Also use it when deciding where a file belongs, what to name it,
  which library to reach for, how to render user content or store a token, or
  when reviewing a diff or PR for consistency or frontend security.
---

# Frontend Conventions

These are the conventions this team writes React in. They exist so any developer
can open any feature and find the same shapes in the same places. When you write
code here, match them — and when you review code, hold it to them.

Two things make this skill worth consulting rather than guessing: several rules
here deliberately override common React idioms (function declarations instead of
`const` arrows, `fetch` instead of axios), and the default UI library is
**dandy-ui**, whose API you cannot infer from memory.

## Before you write anything

Spend thirty seconds orienting — conventions describe the destination, the repo
tells you where you're starting from:

1. **Read `package.json`.** It tells you the framework (`vite` → `src/pages/`,
   `next` → `app/`), and which of these libraries are already installed. Never
   add a dependency the task doesn't need.
2. **Look at one existing feature folder.** If the repo has already settled a
   detail this skill doesn't cover, follow the repo.
3. **When the repo contradicts this skill,** follow this skill for new code, and
   mention the inconsistency rather than silently rewriting unrelated files.

If dandy-ui is in `package.json` (or the user asks for UI), read
`references/dandy-ui.md` before writing JSX — guessing at its props is the
single most likely way to produce broken code.

## The ten rules that override everything else

| # | Rule | Why it's called out |
|---|------|--------------------|
| 1 | Components are **regular function declarations** | `export function UserCard(...)` — hoisted, cleaner stack traces, and it's what the rest of the codebase looks like |
| 2 | Props are **`interface`**, never `type` | Declaration merging and better editor output; name it `<ComponentName>Props` |
| 3 | Handlers inside components are **arrow functions** | `const handleSubmit = () => {}` — lexical `this`, visually distinct from the component itself |
| 4 | Server state is **TanStack Query + `fetch`** | No axios anywhere. `fetch` is native, smaller, and works unchanged in RSC |
| 5 | Client state is **Zustand** | No Redux, no sprawling Context |
| 6 | Forms are **React Hook Form + Zod** | One schema drives both validation and the TS type |
| 7 | Features are **self-contained modules** | Everything a feature owns lives in its folder; other code touches it only through `index.ts` |
| 8 | Styling is **Tailwind**, UI is **dandy-ui** by default | Unless the user names a different library |
| 9 | Tests are written **only when the user asks** | No unit, integration, or Playwright/e2e tests on your own initiative — see [Tests are opt-in](#tests-are-opt-in) |
| 10 | The **security baseline** is not optional | Strict CSP, no secrets in browser storage, no raw HTML, clean production builds — see [Security baseline](#security-baseline) |

Rules 1–3 together look like this:

```tsx
// src/features/user-management/components/user-card/user-card.tsx
import { Button, Paper } from 'dandy-ui';
import type { User } from '../../types/user-types';

interface UserCardProps {
  user: User;
  isSelected?: boolean;
  onEdit?: (userId: string) => void;
}

export function UserCard({ user, isSelected = false, onEdit }: UserCardProps) {
  const handleEditClick = () => {
    onEdit?.(user.id);
  };

  return (
    <Paper className={`flex items-center gap-4 p-4 ${isSelected ? 'ring-2 ring-blue-500' : ''}`}>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{user.name}</h3>
        <p className="truncate text-sm text-gray-500">{user.email}</p>
      </div>
      {onEdit ? (
        <Button size="sm" appearance="outlined" onClick={handleEditClick}>
          Edit
        </Button>
      ) : null}
    </Paper>
  );
}
```

Note what else that example is doing: **named export, no default export** (the
exception is Next.js `page.tsx` / `layout.tsx` / `error.tsx`, where the framework
demands a default). Props destructured in the signature with defaults inline.
Ternary-with-`null` rather than `&&`, so a falsy `0` can never leak into the DOM.

## Naming

Every file and every folder is **kebab-case**, with no exceptions — including
component files. The PascalCase lives *inside* the file.

```
user-profile.tsx          → export function UserProfile()
use-users.ts              → export function useUsers()
user-api.ts               → export const userApi
user-types.ts             → export interface User
ui-preferences-store.ts   → export const useUiPreferencesStore
```

- Variables and functions: `camelCase`
- Components and interfaces/types: `PascalCase`
- Module-level constants: `SCREAMING_SNAKE_CASE`
- Booleans read as assertions: `isLoading`, `hasPermission`, `canEdit`, `shouldRetry`
- Handlers: `handleClick`, `handleSubmit`; the props that receive them: `onClick`, `onSubmit`
- Hooks: `useSomething`
- The folder is named `api/`, never `services/`, and there is no `*-service.ts`

## Where code goes

Most code belongs to a feature. A feature is a module with a public API:

```
src/features/user-management/
├── api/          # fetch + React Query hooks for this domain
├── components/   # components only this feature uses
├── hooks/        # hooks only this feature uses
├── stores/       # Zustand stores scoped to this feature
├── types/        # this feature's TypeScript types
├── utils/        # this feature's helpers
└── index.ts      # the ONLY thing other features may import from
```

Barrel files are right at the feature boundary and wrong everywhere else. Import
`{ UserList } from '@/features/user-management'` across features; import
`{ Button } from '@/shared/components/button/button'` — the file itself, not an
`index.ts` — within one.

Something is only `shared/` once a second feature genuinely needs it. Don't
pre-promote.

For the full layout (Vite vs Next.js, `pages/` vs `app/`, `shared/`, `lib/`,
import ordering, path aliases) read **`references/feature-structure.md`**.

## Data, state, and forms

Pick the container by asking one question — *where does this state actually live?*

1. Comes from the server → **TanStack Query**. Never mirror it into Zustand or `useState`.
2. Belongs in the URL (filters, pagination, active tab) → **search params**.
3. Used by one component → **`useState`** / **`useReducer`**.
4. Shared by a few nearby components → **lift it**, or pass props two or three levels.
5. Genuinely global across routes (theme, UI preferences) → **Zustand**. The
   signed-in user is server state (a `/me` query), not a store.

Data fetching is `fetch` behind a thin typed client, wrapped in query hooks with
a query-key factory per domain. Mutations invalidate; they don't hand-patch the
cache unless you're doing a deliberate optimistic update.

Forms are one Zod schema → `z.infer` for the type → `useForm` with
`zodResolver`. Native inputs use `register`; dandy-ui's `Select` and other
controlled widgets use `Controller`.

Read **`references/data-layer.md`** before writing an API client, query hook,
mutation, or store. Read **`references/forms.md`** before writing a form.

## Styling

Tailwind utilities on the element. No styled-components, no CSS-in-JS, no
`.module.css` unless the repo already uses one.

Write plain Tailwind class names — `flex items-center p-4`. Older docs in this
repo show a `tw-` prefix; that's legacy and does not apply to new code unless
`package.json`'s Tailwind config actually sets a prefix.

Reach for dandy-ui first (`Button`, `Input`, `Select`, `Dialog`, `Alert`,
`Table`, …) rather than hand-rolling a component that already exists there.
Compose it with `className` when you need to adjust spacing or width. Only drop
to raw elements when dandy-ui has nothing that fits, or the user asked for
something else.

**`references/dandy-ui.md`** has installation, theming, the verified prop tables
for the components you'll reach for most, and the docs URL for every component.
If you need a prop that isn't in that file, fetch the component's docs page —
inventing a prop produces code that silently does nothing.

## Security baseline

An SPA ships all its code to every visitor, and anything that code can read, an
injected script can read too. Four rules keep that from mattering; they apply
to every change, not just ones labelled "security":

1. **Strict Content Security Policy, set by Cloudflare.** The policy is a
   response header in `public/_headers` (or the Worker, if it serves the HTML),
   with `script-src 'self'` — no `'unsafe-inline'`, no `'unsafe-eval'`, no
   wildcards. It's what stops an injected `<script>` from running. Practical
   consequences: no inline `<script>` in `index.html` (move it to a file in
   `public/`), and a feature that adds a third-party origin adds that exact
   origin to the right directive in the same change.
2. **No secrets in the browser.** `VITE_*` values are baked into the public
   bundle, so they hold public identifiers only — secret API keys stay on the
   backend. Sessions are `HttpOnly` cookies the backend sets and JavaScript
   never touches; no token, session id, key, password or seed phrase goes in
   `localStorage`, `sessionStorage`, IndexedDB, the URL, or a persisted Zustand
   store. Any XSS bug or rogue dependency can read all of those.
3. **Let React escape; never render raw HTML.** Dynamic content goes through
   `{}` bindings, which React escapes. `dangerouslySetInnerHTML` and its back
   doors (`innerHTML` via a ref, `eval`, …) are off-limits; markdown goes
   through `react-markdown` without `rehype-raw`, and you don't hand-roll an HTML
   sanitizer to get around the rule. Validate input with the form's
   Zod schema — including pinning user-supplied URLs to `http(s)` — rather than
   hand-escaping strings. If a task truly seems to need raw HTML, ask first.
4. **Clean production builds.** `build.sourcemap: false`, `console.*` and
   `debugger` dropped by the minifier, and every debug route, mock or devtool
   behind `import.meta.env.DEV` so it's deleted from the bundle.

When scaffolding a Vite app, these are part of the scaffold: `public/_headers`
with the policy and the `vite.config.ts` build settings, both from
**`references/security.md`**. Read it before touching auth or session
handling, `vite.config.ts`, `index.html`, `_headers`, anything that renders
user-supplied content or URLs, or a third-party script — it has the exact
policy, the Vite 8 config (verified), third-party origins, and how to test the
headers locally.

## Tests are opt-in

Do not write unit tests, integration tests, or Playwright / Cypress end-to-end
tests unless the user asked for them. This holds even when the repo already has
a test suite, even when the file you just created sits next to a `*.test.tsx`,
and even when you're confident a test would make the change safer.

The reason is scope, not a dislike of testing. This team decides what gets
covered and at what level. A test file you added on your own doubles the size of
the diff, encodes an expectation nobody agreed to, and leaves behind something a
person now has to maintain — and when it's an e2e spec, something that will page
someone at 2am if it turns flaky. A change that touches only what was asked for
is far easier to review and to trust.

In practice:

- Asked to build a component, hook, form, store, page, or whole feature → ship
  the implementation. No test files.
- Fixing a bug → fix the bug. Don't add the regression test unless asked.
- Scaffolding a project → don't install Vitest, Jest, Testing Library,
  Playwright, or MSW, don't add a `test` script, don't create `e2e/`.
- The task *is* about tests — "the suite is red", "update this spec", "add
  coverage for the checkout flow" → that's the ask. Do it properly, using
  `references/quality.md`.

Running the tests that already exist is a different thing and is always fine —
it's how you verify your change didn't break anything. The rule is about
authoring new ones.

If you think a change is genuinely risky untested, say so in one line when you
hand the work back — "this reworks the token refresh path; worth a test if you
want one" — and let the user decide. Offering is useful. Writing it uninvited is
what this rule exists to stop.

## Anti-patterns

These show up constantly and are all wrong here:

- `const Component = () => {}` for a component — rule 1
- `type Props = {}` — rule 2
- `React.FC<Props>` — dead pattern, kills `children` inference and defaults
- Class components
- axios, Redux, styled-components
- `index.ts` inside a component folder
- A `services/` folder or `*-service.ts` file
- Server data copied into `useState` or a Zustand store
- Manual form state with `useState` + hand-written validation when RHF + Zod is available
- Prop drilling past ~3 levels when the leaf could fetch its own data
- Nested ternaries in JSX — extract a helper function or use early returns
- `renderX()` helper functions inside a component — those are components; extract them
- Container/presentational splitting for its own sake — think "stateful vs stateless" instead
- Defining a component inside another component's body
- Adding a `*.test.tsx`, a Playwright spec, or a test runner nobody asked for — rule 9
- `localStorage.setItem('token', …)`, or any credential in browser storage or a persisted store — rule 10
- A secret key in a `VITE_*` variable — it ships in the bundle
- `dangerouslySetInnerHTML`, `ref.current.innerHTML = …`, or `rehype-raw` — rule 10
- An inline `<script>` in `index.html`, or `'unsafe-inline'` / `'unsafe-eval'` in `script-src`
- `console.log` left for production to "handle", `sourcemap: true`, or a debug route outside `import.meta.env.DEV`

## Reviewing code

When asked to review a diff, PR, or file, check it against these conventions and
report findings grouped by severity:

```
## Blocking
- `src/features/billing/components/InvoiceRow.tsx:1` — PascalCase filename; rename to `invoice-row.tsx`.

## Should fix
- `src/features/billing/api/invoice-api.ts:12` — uses axios; port to the `fetch` client (references/data-layer.md).

## Nits
- `use-invoices.ts:8` — query key is a raw array; move it into an `invoiceKeys` factory.
```

Cite `file:line`, say what's wrong, and say what to do instead. Don't pad the
list — a review of six real problems beats one of thirty stylistic opinions.
"No tests" is not a finding: reviewing is not permission to write them either,
so if coverage looks thin, mention it once as a note and leave it there.
A breach of the security baseline is always **Blocking** — the checklist at the
end of **`references/security.md`** lists what counts.
Error handling and testing conventions live in **`references/quality.md`**.

## References

Load these as the task requires; you don't need them all.

| File | Read it when |
|------|-------------|
| `references/feature-structure.md` | Creating a feature/file, deciding placement, imports, aliases |
| `references/data-layer.md` | API client, React Query hooks, mutations, Zustand stores, Next.js fetching |
| `references/forms.md` | Any form, validation, or Zod schema |
| `references/dandy-ui.md` | Any UI work — setup, theming, component APIs |
| `references/quality.md` | Error handling, error boundaries, review checklist — and how to write tests *once the user has asked for them* |
| `references/security.md` | CSP and `_headers`, auth/session and token storage, rendering user content or URLs, `vite.config.ts` build settings, dev-only code, security review |
