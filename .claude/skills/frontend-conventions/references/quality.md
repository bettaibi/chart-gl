# Error handling, testing, and the review checklist

## Contents

- [Error handling](#error-handling)
- [Error boundaries](#error-boundaries)
- [Query and mutation errors in the UI](#query-and-mutation-errors-in-the-ui)
- [Testing](#testing)
- [What to test](#what-to-test)
- [Test setup](#test-setup)
- [Mocking the API](#mocking-the-api)
- [Review checklist](#review-checklist)

## Error handling

Errors arrive in three shapes and each has its own home:

| Shape | Handled by |
|---|---|
| A request failed | `ApiError` from the API client → surfaced through Query's `error` state |
| A component threw while rendering | Error boundary |
| The user typed something invalid | Zod, through React Hook Form |

Classify by HTTP status once, in one place, rather than re-deriving "is this a
permissions problem?" at every call site:

```ts
// src/shared/utils/error-messages.ts
import { ApiError } from '@/lib/api-client';

export function getUserFacingMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'Something went wrong. Please try again.';
  }

  switch (error.status) {
    case 401:
      return 'Please sign in to continue.';
    case 403:
      return 'You do not have permission to do that.';
    case 404:
      return 'We could not find what you were looking for.';
    case 422:
      return 'Please check the highlighted fields and try again.';
    case 500:
    case 502:
    case 503:
      return 'The server is having trouble. Please try again shortly.';
    default:
      return error.message || 'Something went wrong. Please try again.';
  }
}
```

Two rules that matter more than the exact copy:

- **Never show a raw error to a user.** Stack traces and `Network request
  failed` are for the console and the monitoring service.
- **Never swallow one.** An empty `catch {}` turns a bug into a mystery. Log it,
  show something, or rethrow.

## Error boundaries

Class components are otherwise banned here — error boundaries are the single
exception, because React has no hook equivalent. Prefer the
`react-error-boundary` package if it's available; it's the same thing with a
better API and a reset story.

Place boundaries where a failure should be contained: around each route, and
around any self-contained widget whose failure shouldn't take the page with it
(a chart, an embedded third-party panel). One boundary at the app root only
gets you a full-page error for every bug.

```tsx
<ErrorBoundary
  fallback={<WidgetError onRetry={refetch} />}
  onError={(error) => logError(error)}
>
  <RevenueChart />
</ErrorBoundary>
```

Boundaries catch render-phase errors only. They will not catch errors in event
handlers, in `setTimeout`, or in async code — those you handle where they
happen.

## Query and mutation errors in the UI

Every component that reads a query handles all three states before rendering
data. Early returns keep it flat:

```tsx
export function UserList({ filters }: UserListProps) {
  const { data, isLoading, error, refetch } = useUsers(filters);

  if (isLoading) return <UserListSkeleton />;
  if (error) return <ErrorState message={getUserFacingMessage(error)} onRetry={refetch} />;
  if (!data || data.users.length === 0) return <EmptyState />;

  return (
    <div className="grid gap-4">
      {data.users.map((user) => (
        <UserCard key={user.id} user={user} />
      ))}
    </div>
  );
}
```

The empty case is part of the contract. A list that renders nothing at all when
there's no data reads as a broken page.

For mutations, show the error next to the action that caused it — inline in the
form or dialog, or a `Snackbar` for a fire-and-forget action. Don't route a
failed save to a global banner the user has to go looking for.

## Testing

**Everything below applies only once the user has asked for tests.** Rule 9 in
SKILL.md is the gate: no unit test, integration test, or Playwright/Cypress e2e
spec gets written on your own initiative, however tempting, and nothing in this
section is an invitation to start. Read on when the user has asked — "add tests
for this", "the suite is red", "cover the checkout flow" — and not before.

Test behaviour the user can observe, not implementation. A test that asserts on
internal state or a specific class name breaks every refactor and catches
nothing; a test that clicks a button and checks what appears survives the
refactor and catches real regressions.

Match the repo's runner — Vitest in Vite projects, Jest in most Next.js ones.
The examples below are identical either way apart from the import of
`vi`/`jest`.

Colocate tests: `user-card.tsx` and `user-card.test.tsx` in the same folder.

## What to test

Once tests have been asked for, spend the effort where it pays. Worth writing:

- Shared components in `shared/components/` — they have many callers.
- Custom hooks with real logic (`renderHook` + `act`).
- A feature's main user flow, at integration level, with the API mocked.
- Bug fixes — a test that fails before the fix is the only proof it's fixed.

Usually not worth it:

- Pure presentational components that just spread props onto elements.
- dandy-ui's own behaviour; that's the library's job.
- Snapshot tests of large trees. They get regenerated without being read.

Query by what the user perceives: `getByRole`, `getByLabelText`, `getByText`.
Fall back to `getByTestId` only when nothing else identifies the element.

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserCard } from './user-card';

describe('UserCard', () => {
  const user = { id: '1', name: 'Jane Doe', email: 'jane@example.com', role: 'user' as const };

  it('shows the user name and email', () => {
    render(<UserCard user={user} />);

    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('jane@example.com')).toBeInTheDocument();
  });

  it('calls onEdit with the user id when Edit is clicked', async () => {
    const handleEdit = vi.fn();
    render(<UserCard user={user} onEdit={handleEdit} />);

    await userEvent.click(screen.getByRole('button', { name: /edit/i }));

    expect(handleEdit).toHaveBeenCalledWith('1');
  });

  it('hides the edit action when no handler is given', () => {
    render(<UserCard user={user} />);

    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
  });
});
```

## Test setup

Anything using queries needs a `QueryClientProvider`, so wrap once and reuse.
Retries off, or a failing-path test waits for three backoffs before asserting:

```tsx
// src/test-utils/render-with-providers.tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderOptions } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';

interface ProviderOptions extends Omit<RenderOptions, 'wrapper'> {
  queryClient?: QueryClient;
}

export function renderWithProviders(ui: React.ReactElement, options: ProviderOptions = {}) {
  const {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    }),
    ...renderOptions
  } = options;

  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <BrowserRouter>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </BrowserRouter>
    );
  }

  return render(ui, { wrapper: Wrapper, ...renderOptions });
}

export * from '@testing-library/react';
```

Create a fresh `QueryClient` per test. A shared one leaks cache between tests
and produces failures that depend on execution order.

## Mocking the API

Mock at the network boundary with MSW, not by stubbing the hook. That way the
API client, the query hook, and the component are all exercised — which is
where the bugs actually are.

```ts
// src/test-utils/mocks/handlers.ts  (MSW v2)
import { http, HttpResponse } from 'msw';

export const handlers = [
  http.get('*/users', () =>
    HttpResponse.json({
      users: [{ id: '1', name: 'Jane Doe', email: 'jane@example.com', role: 'user' }],
      total: 1,
      page: 1,
      limit: 10,
    }),
  ),

  http.post('*/users', async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({ id: '2', ...(body as object) }, { status: 201 });
  }),
];
```

```ts
// src/test-setup.ts
import '@testing-library/jest-dom';
import { setupServer } from 'msw/node';
import { handlers } from './test-utils/mocks/handlers';

export const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

MSW v1 used `rest.get(path, (req, res, ctx) => res(ctx.json(…)))`. If the repo
is on v1, follow the repo — but new setups should be on v2.

Override per test for the error path:

```ts
server.use(http.get('*/users', () => new HttpResponse(null, { status: 500 })));
```

## Review checklist

Run through this when reviewing a diff. Report only what's actually wrong, with
`file:line` and a concrete fix.

**Naming and files**
- [ ] Every file and folder kebab-case
- [ ] Components PascalCase inside the file; named export, no default (except Next.js route files)
- [ ] Booleans read as `is`/`has`/`can`/`should`; handlers `handleX`; props `onX`
- [ ] No `index.ts` inside a component folder; no `services/` folder

**Components**
- [ ] `export function Name()`, not `const Name = () =>`
- [ ] Props declared as an `interface` named `<Name>Props`
- [ ] Handlers inside the component are arrow functions
- [ ] No `React.FC`, no class components (error boundaries excepted)
- [ ] No component defined inside another component's body
- [ ] No `renderX()` helpers returning JSX — those are components
- [ ] No nested ternaries in JSX
- [ ] Loading, error, and empty states all handled

**Data and state**
- [ ] No axios, no raw `fetch` outside the API client
- [ ] Server data in TanStack Query — not `useState`, not Zustand
- [ ] Query keys come from a key factory
- [ ] Mutations invalidate or update the right keys
- [ ] Zustand subscriptions use selectors, not whole-store destructuring
- [ ] No Redux, no Context used as a general-purpose store

**Forms**
- [ ] React Hook Form + Zod, with `zodResolver`
- [ ] Type comes from `z.infer`, not a hand-written duplicate
- [ ] `defaultValues` provided
- [ ] `Controller` for `Select` and other controlled widgets
- [ ] Labels associated with inputs

**Structure and styling**
- [ ] Code sits in the right feature; cross-feature imports go through `index.ts`
- [ ] Nothing promoted to `shared/` on a single consumer
- [ ] Tailwind utilities, no styled-components or CSS-in-JS
- [ ] dandy-ui used where it has a component; props match its real API
- [ ] No `tw-` prefix unless the Tailwind config sets one

**TypeScript**
- [ ] No `any` where a real type is knowable; `unknown` + narrowing at boundaries
- [ ] `import type` for type-only imports
- [ ] API responses typed at the client call, not cast at the component

**Security** (every miss is Blocking — full list in `security.md`)
- [ ] No `dangerouslySetInnerHTML` or other raw-HTML sink; user URLs protocol-checked
- [ ] No credential in browser storage, the URL, a persisted store, or a `VITE_*` variable
- [ ] No inline `<script>` in `index.html`; new third-party origins added to `_headers`
- [ ] Production build: no source maps, `console`/`debugger` dropped, dev code behind `import.meta.env.DEV`

**Scope**
- [ ] No test files, Playwright specs, or test tooling the task didn't ask for
- [ ] No dependency added that the change doesn't need
