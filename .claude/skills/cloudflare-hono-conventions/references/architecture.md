# Architecture, Hono and HTTP API conventions

How to structure a Hono-on-Workers backend and its HTTP boundary. Everything
here is a default: in an existing repository, follow its established
structure when it is sound, and change it only for a concrete reason.

## Contents

1. Project structure
2. Modules and their contracts
3. Services, repositories and adapters — when to use each
4. Typing the Hono app, bindings and context
5. Environment and binding validation
6. Thin handlers and validation
7. Errors
8. REST conventions
9. Pagination
10. Versioning, OpenAPI, CORS

---

## 1. Project structure

Illustrative greenfield baseline:

```text
backend/
├── src/
│   ├── index.ts              # Worker entry: fetch (+ queue, scheduled) handlers
│   ├── app.ts                # Hono instance, global middleware, onError, notFound
│   ├── routes.ts             # mounts module routers: app.route('/courses', ...)
│   ├── env.ts                # AppEnv type, config parsing
│   ├── middleware/           # request-id, db context, session, rate limiting
│   ├── modules/
│   │   ├── users/
│   │   ├── catalog/
│   │   └── subscriptions/
│   ├── infrastructure/
│   │   ├── db/               # runtime clients: postgres.ts, catalog-db.ts
│   │   ├── auth/             # Better Auth instance factory
│   │   ├── storage/          # R2 helpers
│   │   └── queue/            # producers / message schemas
│   └── shared/               # errors, pagination, ids — only once 2+ modules need it
├── db/
│   ├── schema/               # Drizzle schema files (one place, not duplicated)
│   └── migrations/
├── tests/
├── wrangler.jsonc
├── drizzle.config.ts
├── package.json
└── tsconfig.json
```

Notes:

- **Runtime clients** live in `infrastructure/db/`. **Schema and migrations**
  live in one coherent place per database — pick a convention and don't split
  the same schema across two folders.
- With **two databases**, give each its own client, schema folder, migrations
  folder and Drizzle config (`drizzle.postgres.config.ts`,
  `drizzle.catalog.config.ts`). Don't force them through one migration
  workflow or connection lifecycle — D1 migrations, for example, are usually
  applied with `wrangler d1 migrations apply`, Postgres ones with Drizzle Kit or
  the team's tool.
- Create only the folders the project needs. An empty `queue/` is noise.

## 2. Modules and their contracts

A module is a business capability (`catalog`, `subscriptions`, `billing`),
not a technical layer. A typical module, using only the files it needs:

```text
modules/subscriptions/
├── routes.ts        # Hono router: HTTP concerns only
├── schemas.ts       # Zod request/response schemas, inferred types
├── service.ts       # business rules and orchestration
├── repository.ts    # optional: non-trivial or reused queries
└── index.ts         # public surface for other modules
```

Other modules import from `modules/subscriptions` (its `index.ts`), never from
`modules/subscriptions/repository.ts`. Keep the public surface small — export
the operations others need (`getActiveSubscription`, `assertCanAccessCourse`),
not the tables or internals.

When module A needs module B's data, call B's exported operation rather than
querying B's tables directly. This keeps ownership clear — and it matters most
when B's data lives in a different database.

## 3. Services, repositories and adapters

There is no mandatory file set. Choose per feature:

| Building block | Add it when | Skip it when |
|---|---|---|
| **Service** (`service.ts`) | Business rules, multi-step orchestration, transactions, logic reused by routes + queue consumer + cron | The handler only validates and runs one obvious query |
| **Repository** | Queries are complex, reused, or you want to test business logic without the DB | One or two simple Drizzle calls — put them in the service |
| **Integration adapter** | An external API whose auth, retries, timeouts and response validation shouldn't leak into business rules | A single trivial `fetch` with no failure handling worth isolating |

Services are **plain functions** taking what they need:

```ts
// modules/subscriptions/service.ts
export async function cancelSubscription(db: Db, userId: string, subscriptionId: string) {
  const [row] = await db
    .update(subscriptions)
    .set({ status: 'cancelled', cancelledAt: new Date() })
    .where(and(
      eq(subscriptions.id, subscriptionId),
      eq(subscriptions.userId, userId),          // ownership enforced in the query
      eq(subscriptions.status, 'active'),
    ))
    .returning({ id: subscriptions.id });
  if (!row) throw new NotFoundError('subscription');
  return row;
}
```

Avoid: interfaces with one implementation, classes holding a single function,
factories for objects created once, DI containers, generic `BaseRepository<T>`.
They add indirection without adding a capability on Workers.

## 4. Typing the Hono app, bindings and context

One app-wide environment type, used by every router:

```ts
// src/env.ts
import type { Db } from './infrastructure/db/postgres';
import type { Session } from './infrastructure/auth';

export type AppEnv = {
  Bindings: Env;                  // generated by `wrangler types` when the repo uses it
  Variables: {
    requestId: string;
    db: Db;
    session: Session | null;
  };
};
```

```ts
// src/modules/subscriptions/routes.ts
import { Hono } from 'hono';
import type { AppEnv } from '../../env';

export const subscriptionRoutes = new Hono<AppEnv>();
```

- Prefer `wrangler types` to generate `Env` from `wrangler.jsonc`; regenerate
  after changing bindings. If the repo hand-writes the bindings type, keep it
  in sync instead.
- `c.env` for bindings, `c.var` / `c.get()` for per-request values set by
  middleware, `c.executionCtx` for `waitUntil`.
- Don't stash per-request values (the user, a client bound to this request's
  I/O) in module-level `let` variables. Workers reuse isolates across requests;
  that leaks data between users and can trigger "cannot perform I/O on behalf
  of a different request" errors.

## 5. Environment and binding validation

Workers receive `env` per invocation, so there is no "startup" in the Node
sense. Validate required configuration early, cheaply, and once per `env`
object:

```ts
// src/env.ts
const configSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url(),
  APP_ORIGIN: z.string().url(),
});
export type Config = z.infer<typeof configSchema>;

const cache = new WeakMap<object, Config>();
export function getConfig(env: Env): Config {
  let config = cache.get(env);
  if (!config) {
    config = configSchema.parse(env);   // throws -> 500 with a logged, non-leaking error
    cache.set(env, config);
  }
  return config;
}
```

- **Required** config: validate in a global middleware or the first place it's
  used on every path.
- **Optional** bindings (an R2 bucket only one feature uses): check where the
  feature needs them and fail that feature with a clear error — don't fail
  unrelated requests because an unused binding is absent.
- Never echo config values into errors or logs.

## 6. Thin handlers and validation

Handlers: validate → call the operation → map the result. Use
`@hono/zod-validator` (check it supports the installed Zod major version):

```ts
// modules/subscriptions/schemas.ts
export const createSubscriptionBody = z.object({
  courseId: z.string().min(1).max(64),
});
export type CreateSubscriptionBody = z.infer<typeof createSubscriptionBody>;

// modules/subscriptions/routes.ts
subscriptionRoutes.post(
  '/',
  requireSession,
  zValidator('json', createSubscriptionBody, validationHook),
  async (c) => {
    const { courseId } = c.req.valid('json');
    const result = await createSubscription(c.var, c.var.session.user.id, courseId);
    return c.json(result, 201);
  },
);
```

- Infer types from Zod (`z.infer`) instead of writing parallel interfaces.
- Validate `param`, `query`, `json`, `header` targets as relevant. Use
  `z.coerce` for numeric query params and bound them.
- Use a shared `validationHook` so validation failures produce the same error
  shape everywhere (see §7).
- Validate **responses** selectively: external APIs and security-sensitive
  outputs yes; ordinary internal responses can rely on types and tests.
- Avoid `any`. When a library forces a loose type, narrow it immediately at
  the boundary with a schema or a type guard, and leave a one-line comment.

## 7. Errors

Use a small set of application errors and map them in **one** place:

```ts
// shared/errors.ts
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: ContentfulStatusCode,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export class NotFoundError extends AppError {
  constructor(resource: string) { super('not_found', `${resource} not found`, 404); }
}
export class ForbiddenError extends AppError {
  constructor() { super('forbidden', 'You do not have access to this resource', 403); }
}
export class ConflictError extends AppError {
  constructor(code: string, message: string) { super(code, message, 409); }
}
```

```ts
// app.ts
app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  if (err instanceof HTTPException) return err.getResponse();
  console.error(JSON.stringify({ level: 'error', requestId: c.var.requestId, name: err.name, message: err.message }));
  return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500);
});
```

- Public responses never contain stack traces, SQL, driver messages,
  credentials or internal identifiers that aren't already the caller's.
- Log the detail server-side with the request ID; return the request ID to the
  client if the team uses it for support.
- Map well-known database errors (unique violation → 409) deliberately, in the
  service, when the business meaning is known. Don't string-match driver
  messages in the global handler.
- For "exists but not yours", prefer **404** over 403 when revealing existence
  would leak information.
- If the repo already has an error shape, keep it.

## 8. REST conventions

- Resource-oriented paths, plural nouns: `GET /courses`, `GET /courses/:id`,
  `POST /subscriptions`, `DELETE /subscriptions/:id`.
- Status codes: `200` read/update, `201` create (with the resource), `204`
  delete or no body, `400` malformed, `401` unauthenticated, `403` forbidden,
  `404` not found, `409` conflict/state violation, `422` only if the repo
  already distinguishes it, `429` rate-limited.
- **No universal success envelope.** Return the resource or a list shape like
  `{ items, nextCursor }`. Errors have one consistent shape.
- Actions that don't map to CRUD can be sub-resources
  (`POST /vouchers/:code/redemptions`) or explicit verbs
  (`POST /subscriptions/:id/cancel`) — follow the repo.

## 9. Pagination

Default to **cursor (keyset) pagination** for lists that can grow:

```ts
export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});

const cursorSchema = z.object({ createdAt: z.coerce.date(), id: z.string() });
export const encodeCursor = (v: z.input<typeof cursorSchema>) => btoa(JSON.stringify(v));
export function decodeCursor(raw: string) {
  try { return cursorSchema.parse(JSON.parse(atob(raw))); }
  catch { throw new AppError('invalid_cursor', 'Invalid cursor', 400); }
}
```

```ts
const rows = await db
  .select({ id: courses.id, title: courses.title, createdAt: courses.createdAt })
  .from(courses)
  .where(cursor
    ? or(lt(courses.createdAt, cursor.createdAt),
         and(eq(courses.createdAt, cursor.createdAt), lt(courses.id, cursor.id)))
    : undefined)
  .orderBy(desc(courses.createdAt), desc(courses.id))
  .limit(limit + 1);                          // fetch one extra to know if there's more

const items = rows.slice(0, limit);
const nextCursor = rows.length > limit ? encodeCursor(items[items.length - 1]) : null;
```

- The sort key must be unique (add the id as a tie-breaker) and backed by a
  matching index.
- Always cap `limit`. Treat the cursor as untrusted input.
- **Offset pagination** is fine for small, bounded collections or UIs that
  genuinely need page numbers (admin tables). A short bounded list can be
  returned whole.

## 10. Versioning, OpenAPI, CORS

- **Versioning**: add `/v1` (or a header scheme) when there are external
  consumers, compatibility guarantees, or a breaking change to ship alongside
  the old contract. A first-party SPA talking to its own backend usually
  doesn't need it.
- **OpenAPI**: worth it for public APIs, partner integrations, shared contracts
  or complex endpoints. If adopted, generate it from the Zod schemas
  (`@hono/zod-openapi`) rather than maintaining a hand-written spec that drifts.
- **CORS**: configure `hono/cors` with an explicit origin allowlist for the
  actual frontend origins, and `credentials: true` only when cookies cross
  origins. Never reflect arbitrary origins with credentials. CORS controls
  which browsers may *read* responses; it is not authorization and not CSRF
  protection — see `security.md`.
- **Security headers**: `hono/secure-headers` is a reasonable default for
  browser-facing responses; tune it for the deployment (an API-only Worker
  needs fewer headers than one serving HTML).
