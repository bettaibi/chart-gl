# Data layer: fetch, TanStack Query, and Zustand

## Contents

- [Why fetch and not axios](#why-fetch-and-not-axios)
- [The API client](#the-api-client)
- [Typed domain API modules](#typed-domain-api-modules)
- [Query keys](#query-keys)
- [Query hooks](#query-hooks)
- [Mutations](#mutations)
- [Optimistic updates](#optimistic-updates)
- [QueryClient configuration](#queryclient-configuration)
- [Next.js: RSC, Server Actions, and where Query still fits](#nextjs-rsc-server-actions-and-where-query-still-fits)
- [Zustand stores](#zustand-stores)
- [The line between Query and Zustand](#the-line-between-query-and-zustand)

## Why fetch and not axios

`fetch` is in every runtime the app targets — browser, Node, edge, React Server
Components — so the same client code works everywhere and nothing ships to the
bundle. Axios's conveniences (interceptors, automatic JSON, throwing on 4xx) are
maybe forty lines to reproduce, and writing them ourselves means one obvious
place to change auth or error mapping.

So: one wrapper module, and every call goes through it. Raw `fetch()` scattered
through components is as wrong as axios.

## The API client

```ts
// src/lib/api-client.ts
const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

type QueryParams = Record<string, string | number | boolean | undefined | null>;

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  params?: QueryParams;
}

const buildUrl = (path: string, params?: QueryParams): string => {
  if (!params) return `${BASE_URL}${path}`;

  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, String(value));
    }
  });

  const queryString = search.toString();
  return queryString ? `${BASE_URL}${path}?${queryString}` : `${BASE_URL}${path}`;
};

export async function apiRequest<TResponse>(
  path: string,
  options: RequestOptions = {},
): Promise<TResponse> {
  const { body, params, headers, ...init } = options;

  const response = await fetch(buildUrl(path, params), {
    // The session is an HttpOnly cookie the backend sets; the browser attaches
    // it, and no token ever passes through JavaScript.
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (!response.ok) {
    // Error bodies aren't guaranteed to be JSON — don't let parsing throw
    // over the real failure.
    const data = await response.json().catch(() => undefined);
    throw new ApiError(
      (data as { message?: string })?.message ?? `Request failed: ${response.status}`,
      response.status,
      data,
    );
  }

  if (response.status === 204) return undefined as TResponse;

  return (await response.json()) as TResponse;
}

export const apiClient = {
  get: <T>(path: string, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  delete: <T = void>(path: string, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
```

Three details worth keeping when you adapt this:

- **Auth rides on the cookie, not a header.** There's no
  `localStorage.getItem('authToken')` and no `Authorization` header built in
  the browser — a token in storage is readable by any injected script (see
  `security.md`). `credentials: 'include'` is what sends the cookie when the
  API is on another origin; same-origin requests send it anyway.
- **`fetch` only rejects on network failure.** A 500 is a resolved promise. The
  `response.ok` check is what turns HTTP errors into thrown `ApiError`s so
  TanStack Query's `error` state and retry logic work at all. Drop it and every
  failed request looks like a success with garbage data.
- **Read the env var the framework's way** — `import.meta.env.VITE_*` under
  Vite, `process.env.NEXT_PUBLIC_*` under Next.js.

Handle 401 redirects in the client too if the app needs it, but keep it to one
place rather than sprinkling status checks through hooks.

## Typed domain API modules

Each feature's `api/<domain>-api.ts` maps endpoints to typed functions. No
React, no hooks — just requests. That keeps it trivially testable and reusable
from a Server Action or a script.

```ts
// src/features/user-management/api/user-api.ts
import { apiClient } from '@/lib/api-client';
import type {
  CreateUserRequest,
  UpdateUserRequest,
  User,
  UserFilters,
  UsersListResponse,
} from '../types/user-types';

export const userApi = {
  getUsers: (filters: UserFilters = {}) =>
    apiClient.get<UsersListResponse>('/users', { params: filters }),

  getUser: (id: string) => apiClient.get<User>(`/users/${id}`),

  createUser: (payload: CreateUserRequest) => apiClient.post<User>('/users', payload),

  updateUser: (id: string, payload: UpdateUserRequest) =>
    apiClient.patch<User>(`/users/${id}`, payload),

  deleteUser: (id: string) => apiClient.delete(`/users/${id}`),
};
```

## Query keys

Every domain gets a key factory. Hand-written arrays drift — one file says
`['users', id]` and another says `['user', id]`, and invalidation quietly stops
working. The factory makes the hierarchy explicit, so invalidating
`userKeys.lists()` reaches every list variant regardless of filters.

```ts
export const userKeys = {
  all: ['users'] as const,
  lists: () => [...userKeys.all, 'list'] as const,
  list: (filters: UserFilters) => [...userKeys.lists(), filters] as const,
  details: () => [...userKeys.all, 'detail'] as const,
  detail: (id: string) => [...userKeys.details(), id] as const,
};
```

## Query hooks

Components never call `useQuery` directly against an API function — they call a
named hook. That gives one place to set `staleTime`, `select`, or `enabled`, and
one thing to mock in tests.

```ts
// src/features/user-management/api/use-users.ts
import { useQuery } from '@tanstack/react-query';
import { userApi } from './user-api';
import type { UserFilters } from '../types/user-types';

export function useUsers(filters: UserFilters = {}) {
  return useQuery({
    queryKey: userKeys.list(filters),
    queryFn: () => userApi.getUsers(filters),
    staleTime: 5 * 60 * 1000,
  });
}

export function useUser(id: string) {
  return useQuery({
    queryKey: userKeys.detail(id),
    queryFn: () => userApi.getUser(id),
    enabled: Boolean(id),
  });
}
```

`enabled` is how you express a dependency without a waterfall of effects. If a
query needs an id that isn't there yet, gate it — don't fetch and discard.

Fetch in the component that renders the data. Two sibling components each
calling `useUsers()` with the same key share one request; that's the point of
the cache, and it beats lifting the fetch to a parent and drilling props.

## Mutations

```ts
import { useMutation, useQueryClient } from '@tanstack/react-query';

export function useCreateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateUserRequest) => userApi.createUser(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userKeys.lists() });
    },
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateUserRequest }) =>
      userApi.updateUser(id, payload),
    onSuccess: (updated, { id }) => {
      queryClient.setQueryData(userKeys.detail(id), updated);
      queryClient.invalidateQueries({ queryKey: userKeys.lists() });
    },
  });
}
```

In components: `mutate` when you don't need to await, `mutateAsync` inside a
`try`/`catch` or after which you need to run something (close a dialog, route
away). Use `isPending` for button state rather than a separate `useState`.

## Optimistic updates

Worth it for fast, high-frequency interactions (toggles, reordering, likes).
Overkill for a form submit that already shows a spinner. When you do it, always
implement the rollback:

```ts
export function useToggleFavorite() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, isFavorite }: { id: string; isFavorite: boolean }) =>
      userApi.updateUser(id, { isFavorite }),

    onMutate: async ({ id, isFavorite }) => {
      await queryClient.cancelQueries({ queryKey: userKeys.detail(id) });
      const previousUser = queryClient.getQueryData<User>(userKeys.detail(id));

      queryClient.setQueryData<User>(userKeys.detail(id), (current) =>
        current ? { ...current, isFavorite } : current,
      );

      return { previousUser };
    },

    onError: (_error, { id }, context) => {
      if (context?.previousUser) {
        queryClient.setQueryData(userKeys.detail(id), context.previousUser);
      }
    },

    onSettled: (_data, _error, { id }) => {
      queryClient.invalidateQueries({ queryKey: userKeys.detail(id) });
    },
  });
}
```

`cancelQueries` first, or an in-flight refetch can land after your optimistic
write and undo it.

## QueryClient configuration

```ts
// src/lib/query-client.ts
import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api-client';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: (failureCount, error) => {
        // Retrying a 404 or a 403 just delays the error the user needs to see.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 3;
      },
      refetchOnWindowFocus: false,
    },
    mutations: { retry: 0 },
  },
});
```

## Next.js: RSC, Server Actions, and where Query still fits

Under the App Router, reach for the server first:

- **Reading data for initial render** → `fetch` in a Server Component, with
  `next: { revalidate, tags }` for caching. No client JS, no loading spinner.
- **Mutations from forms** → Server Actions, then `revalidateTag` /
  `revalidatePath`.
- **Client-side interactive data** — infinite scroll, polling, optimistic UI,
  anything behind user interaction in a `'use client'` component → TanStack
  Query, exactly as above.

```ts
// src/lib/fetch-api.ts
interface FetchApiOptions extends RequestInit {
  revalidate?: number;
  tags?: string[];
}

export async function fetchApi<TResponse>(
  endpoint: string,
  options: FetchApiOptions = {},
): Promise<TResponse> {
  const { revalidate, tags, headers, ...init } = options;

  const response = await fetch(`${process.env.API_BASE_URL}${endpoint}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...headers },
    next: { revalidate, tags },
  });

  if (!response.ok) {
    throw new Error(`API error ${response.status} on ${endpoint}`);
  }

  return response.json() as Promise<TResponse>;
}
```

Independent requests in one Server Component go in `Promise.all` — sequential
awaits are a waterfall the user pays for in TTFB.

## Zustand stores

One store per concern, typed with an `interface`, state and actions declared
together:

```ts
// src/shared/stores/ui-preferences-store.ts
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

type SidebarMode = 'expanded' | 'collapsed';

interface UiPreferencesState {
  sidebarMode: SidebarMode;
  hasDismissedWelcome: boolean;
  setSidebarMode: (mode: SidebarMode) => void;
  dismissWelcome: () => void;
}

export const useUiPreferencesStore = create<UiPreferencesState>()(
  devtools(
    persist(
      (set) => ({
        sidebarMode: 'expanded',
        hasDismissedWelcome: false,

        setSidebarMode: (sidebarMode) => set({ sidebarMode }, false, 'setSidebarMode'),

        dismissWelcome: () => set({ hasDismissedWelcome: true }, false, 'dismissWelcome'),
      }),
      {
        name: 'ui-preferences',
        // Name what's persisted, so a field added later doesn't land in localStorage by accident.
        partialize: (state) => ({
          sidebarMode: state.sidebarMode,
          hasDismissedWelcome: state.hasDismissedWelcome,
        }),
      },
    ),
    { name: 'ui-preferences-store', enabled: import.meta.env.DEV },
  ),
);
```

`persist` writes to `localStorage`, so it's for preferences only — never a
token, session id, or anything else from `security.md`'s list. The signed-in
user isn't a Zustand concern at all: the session is an `HttpOnly` cookie, and
"who am I" is server state, so it's a query (`useCurrentUser()` against
`/me`) whose 401 means signed out. `devtools` is gated to dev so production
doesn't expose store state to a browser extension.

**Subscribe with selectors.** `const { sidebarMode } = useUiPreferencesStore()` re-renders the
component on every change to any field in the store. Select the slice you use:

```ts
const sidebarMode = useUiPreferencesStore((state) => state.sidebarMode);
const setSidebarMode = useUiPreferencesStore((state) => state.setSidebarMode);
```

Actions are stable references, so selecting them individually is free. If you
need several fields at once, either take several selectors or use
`useShallow` from `zustand/react/shallow` — an inline object selector without it
returns a new object every render and defeats the comparison.

## The line between Query and Zustand

Server data belongs to TanStack Query — it already handles caching,
deduplication, staleness, background refetch, and retries. Copying it into
Zustand means reimplementing all of that badly, and you get two sources of truth
that disagree the moment one refetches.

Zustand is for state the client owns: theme and other preferences,
a multi-step wizard's progress, a set of selected row ids, whether a global
drawer is open. If the server is the authority, it isn't a Zustand concern.

And before adding to a global store at all, walk the ladder in SKILL.md — most
"global" state is really component state, URL state, or server state that hasn't
been recognised as such yet.
