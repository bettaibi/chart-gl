# Feature structure, file placement, and imports

## Contents

- [The mental model](#the-mental-model)
- [Anatomy of a feature](#anatomy-of-a-feature)
- [Vite project layout](#vite-project-layout)
- [Next.js project layout](#nextjs-project-layout)
- [Where does this file go?](#where-does-this-file-go)
- [Barrel files: the one place they belong](#barrel-files-the-one-place-they-belong)
- [Import ordering and path aliases](#import-ordering-and-path-aliases)
- [Scaffolding a new feature](#scaffolding-a-new-feature)

## The mental model

Treat a feature as a small library that happens to live in your repo. It owns
its components, hooks, API calls, types, and state. It exposes a deliberate
public surface through `index.ts`, and everything else is private to it.

This is what keeps the app scalable: adding feature #12 doesn't require
understanding features #1–11, and deleting a feature means deleting one folder.

The practical test: **if you move a feature folder to another repo, what breaks?**
Only its imports from `shared/` and `lib/` should. If it reaches into
`features/other-thing/components/…`, the boundary has leaked.

## Anatomy of a feature

```
src/features/user-management/
├── api/
│   ├── user-api.ts              # fetch calls, typed
│   └── use-users.ts             # React Query hooks + query key factory
├── assets/                      # images/icons only this feature uses
├── components/
│   ├── user-list/
│   │   └── user-list.tsx
│   └── user-card/
│       ├── user-card.tsx
│       └── user-card.test.tsx   # IF asked for: tests sit next to what they test
├── hooks/
│   └── use-user-filters.ts
├── stores/
│   └── user-selection-store.ts
├── types/
│   └── user-types.ts
├── utils/
│   └── format-user-role.ts
└── index.ts                     # public API
```

Not every feature needs every folder. Create a folder when you have something to
put in it — an empty `utils/` is noise.

```ts
// src/features/user-management/index.ts
export { UserList } from './components/user-list/user-list';
export { UserCard } from './components/user-card/user-card';
export { useUsers, useUser, userKeys } from './api/use-users';
export type { User, UserFilters } from './types/user-types';
```

Export what other features legitimately need, and nothing more. An `index.ts`
that re-exports every internal file is not a public API.

## Vite project layout

```
src/
├── features/            # most code lives here
├── shared/
│   ├── components/      # reusable UI: shared/components/button/button.tsx
│   ├── hooks/           # use-debounce.ts, use-local-storage.ts
│   ├── utils/           # pure helpers
│   ├── types/           # cross-cutting types
│   ├── constants/       # routes.ts, api-endpoints.ts
│   └── stores/          # truly global Zustand stores (keep this small)
├── pages/               # route-level components
│   └── user-dashboard/
│       └── user-dashboard.tsx
├── lib/                 # third-party wiring
│   ├── api-client.ts    # the fetch wrapper
│   └── query-client.ts  # QueryClient config
├── assets/
└── styles/
```

Pages stay thin. A page composes features and handles routing concerns; the work
happens inside the feature.

## Next.js project layout

```
app/                     # App Router — routing only
├── (auth)/
│   └── login/
│       └── page.tsx     # default export required by the framework
├── dashboard/
│   ├── page.tsx
│   ├── loading.tsx
│   ├── error.tsx
│   └── layout.tsx
├── api/
│   └── users/
│       └── route.ts
├── layout.tsx
└── globals.css

src/
├── features/            # same feature structure as Vite
├── shared/
└── lib/
    ├── fetch-api.ts     # server-side fetch wrapper with revalidate/tags
    └── actions/         # Server Actions
```

Route files under `app/` are entry points, not homes for logic. `page.tsx`
should read like a table of contents: fetch (or delegate), then render feature
components.

Server Components are the default. Add `'use client'` only where you actually
need state, effects, or event handlers — and push it as far down the tree as
possible so the interactive leaf is a client component, not the whole page.

## Where does this file go?

| What you're writing | Where it goes |
|---|---|
| Component one feature uses | `features/<feature>/components/<name>/<name>.tsx` |
| Component two+ features use | `shared/components/<name>/<name>.tsx` |
| Hook wrapping a query for one domain | `features/<feature>/api/use-<domain>.ts` |
| Generic hook (`use-debounce`) | `shared/hooks/use-debounce.ts` |
| Types for a feature's domain | `features/<feature>/types/<domain>-types.ts` |
| The HTTP client | `lib/api-client.ts` (Vite) / `lib/fetch-api.ts` (Next) |
| QueryClient configuration | `lib/query-client.ts` |
| Global store (auth, theme) | `shared/stores/<name>-store.ts` |
| Store used by one feature | `features/<feature>/stores/<name>-store.ts` |
| Route constants, endpoints | `shared/constants/` |

Default to putting it in the feature. Promote to `shared/` on the second real
consumer, not on the first suspicion that there might be one.

## Barrel files: the one place they belong

**Yes** — one `index.ts` per feature, as its public API. Grouped exports for
`shared/constants` or a family of utilities are fine too.

**No** — anywhere else. Specifically:

```ts
// ❌ shared/components/button/index.ts
// ❌ shared/components/index.ts  (re-exporting every component)
// ❌ features/user-management/components/index.ts
```

Component-level barrels add a hop for no benefit, and a top-level
`components/index.ts` defeats tree-shaking in most bundler setups: importing one
button pulls the whole module graph into the chunk.

```ts
// ✅ across features
import { UserList } from '@/features/user-management';

// ✅ within a feature or from shared — import the file
import { Button } from '@/shared/components/button/button';
import { UserCard } from '../user-card/user-card';
```

## Import ordering and path aliases

Group imports, blank line between groups:

```ts
// 1. React
import { useState, useMemo } from 'react';

// 2. Third-party
import { useQuery } from '@tanstack/react-query';
import { Button, Paper } from 'dandy-ui';

// 3. Internal absolute (@/)
import { apiClient } from '@/lib/api-client';
import { Spinner } from '@/shared/components/spinner/spinner';

// 4. Relative
import { useUserFilters } from '../hooks/use-user-filters';
import { UserCard } from './user-card/user-card';

// 5. Types, last, with `import type`
import type { User } from '../types/user-types';
```

Use `import type` for type-only imports — it makes the erasure explicit and
avoids accidental runtime imports.

Configure `@/` → `src/` once and use it for anything more than two levels up.
Within a feature, relative imports are clearer about the boundary you're staying
inside.

```jsonc
// tsconfig.json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] }
  }
}
```

Vite needs the matching `resolve.alias` in `vite.config.ts`; Next.js reads
`tsconfig.json` directly.

## Scaffolding a new feature

When asked to build a feature, work outside-in and create only what the feature
actually needs:

1. `types/<domain>-types.ts` — the domain shapes first; everything else refers to them.
2. `api/<domain>-api.ts` — typed `fetch` calls (see `data-layer.md`).
3. `api/use-<domain>.ts` — query-key factory plus the query/mutation hooks.
4. `components/` — a stateful component that calls the hooks, and stateless
   children that take props. Colocate data with the component that displays it
   rather than threading it down from the page.
5. `index.ts` — export only the surface other code needs.
6. Wire it into a route (`pages/…` or `app/…`), keeping that file thin.

Then say which files you created and why, so the placement decisions are
reviewable.
