# Data: ownership, correctness, transactions and migrations

Database design is where the expensive mistakes happen — the ones that
corrupt balances, double-grant entitlements, or quietly build a sync pipeline
nobody needed. Read this before designing schema, migrations, transactions, a
second database, or any money / credit / entitlement workflow.

## Contents

1. Deciding where data lives
2. PostgreSQL through Hyperdrive and Drizzle
3. D1 or Turso as a feature-owned database
4. Four concepts that must not be conflated
5. Logical references across databases
6. Features that touch both databases
7. Correctness in the transactional database
8. Sensitive workflows: money, credits, entitlements, vouchers
9. Query performance
10. Schema and migration management
11. When propagation between databases really is required

---

## 1. Deciding where data lives

For each dataset the feature touches, answer:

- **Who writes it?** Users concurrently, admins occasionally, a system job?
- **What must hold true?** Uniqueness, balances that never go negative,
  one-per-user rules, referential integrity?
- **How fresh must reads be?** Read-after-write, seconds, minutes?
- **How is it queried?** Joins, filters, full-text, key lookups only?
- **Who is the authority?** Exactly one store owns each logical piece of data.

Default answer: **PostgreSQL**. It handles relational integrity, concurrency
and transactions, and with Hyperdrive, indexes and sensible HTTP caching it
serves read-heavy traffic well.

The exception is a dataset with the **feature-owned profile**: written by a
few admins, read heavily, with a lifecycle independent of the transactional
data. For that shape there are two legitimate designs, and the choice belongs
to the developer — lay out both (§3) instead of choosing silently.

## 2. PostgreSQL through Hyperdrive and Drizzle

Use PostgreSQL for users, tenants, memberships, subscriptions, entitlements,
billing, credits, orders, voucher redemption, audit records — anything whose
correctness depends on constraints or atomic operations.

**Connection lifecycle.** Hyperdrive keeps a warm connection pool to the
origin database; the Worker connects to Hyperdrive. On Workers, I/O objects
(sockets, clients) belong to the request that created them, so the usual
pattern is a **driver client created per request** against
`env.HYPERDRIVE.connectionString` — cheap, because the expensive origin
connection is pooled by Hyperdrive. Follow the exact pattern in the current
Cloudflare Hyperdrive docs for the installed driver (`postgres`, `pg`); options
such as pool size and type fetching are driver- and version-specific.

```ts
// infrastructure/db/postgres.ts — shape only; confirm options against current docs
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../db/schema/postgres';

export function createDb(hyperdrive: Hyperdrive) {
  const client = postgres(hyperdrive.connectionString, { max: 5, fetch_types: false });
  return drizzle(client, { schema });
}
export type Db = ReturnType<typeof createDb>;

// middleware/db.ts
export const dbContext = createMiddleware<AppEnv>(async (c, next) => {
  c.set('db', createDb(c.env.HYPERDRIVE));
  await next();
});
```

Don't put the client in a module-level `let` "to reuse it" — that's the
request-scoped-global anti-pattern. Don't create clients in routes that never
touch the database either; the middleware can be mounted only on routers that
need it, or the client created lazily.

**Hyperdrive caching** may cache eligible read queries depending on
configuration. Know whether it is on for this binding. Reads that must observe
a just-committed write (balances, entitlements right after purchase) should
not depend on a cached result — use a non-caching configuration or binding for
those paths if needed. Hyperdrive is not a substitute for indexes, query design
or transactions.

## 3. D1 or Turso as a feature-owned database

D1 or Turso can be the **authoritative** database for a separate, bounded
dataset — most often one with heavy reads and controlled, mostly admin-only
writes. Example:

| Data | Owner | Why |
|---|---|---|
| Users, sessions, subscriptions, billing, credits | PostgreSQL | concurrent writes, invariants, transactions |
| Course catalog (titles, outlines, publication status) | D1 or Turso | admin-written, browsed heavily, independent lifecycle |

In this design:

- Admins create and edit courses **in the catalog database only**.
- Catalog browsing is served from the catalog database.
- PostgreSQL stores subscriptions with a `course_id` **logical reference** and
  the subscription's own facts — not a copy of the course.
- The course catalog is **not** duplicated into PostgreSQL, and nothing
  synchronizes the two. They own different data.

**Present both options with equal weight.** When a dataset fits this profile
and the repo hasn't already decided, write up both designs and let the
developer choose — neither is the default, and neither is a fallback:

| | A. PostgreSQL + HTTP caching | B. D1 / Turso owns the dataset |
|---|---|---|
| References from transactional data | Real foreign keys | Logical references, validated in application code (§5) |
| Subscribe/purchase flow | One database; can be one transaction | Read B, write A — not atomic, window must be reasoned about (§6) |
| Read path | Shared HTTP cache in front; DB hit only on miss | Reads served by B, optionally cached as well |
| Admin writes | Same schema, migrations and tooling as everything else | Separate schema, dialect, migrations, backups and monitoring |
| Isolation | Catalog load shares the primary's capacity | Catalog load and incidents isolated from transactional DB |
| Cost | No new service; cache operations | B's own bill + operational time, against the primary load it removes |
| Fits best when | Team is small, one schema is simpler to own, caching covers the reads | Catalog has a separate owner/lifecycle, reader proximity or isolation matters, or the primary DB should be shielded |

Fill the table with this project's facts (volumes, freshness needs, team,
existing infrastructure, expected cost), state what each option would
require, and ask which one they want if the answer changes the design you're
about to write. If you must proceed before they answer, say which option you
built and why, in one line. What is **not** an option: a second database used
as a general caching strategy, or B plus a sync pipeline into A (§4).

**Choosing D1 vs Turso** — decide on the actual requirements and verify
current capabilities in official docs; don't assume they behave the same:

- Deployment topology and where readers are; read replication model
- Consistency and freshness guarantees for reads after admin writes
- Write volume and admin workflow (batch imports? drafts?)
- Query capabilities, size limits, and SQLite-dialect constraints
- Tooling: D1 is a native Workers binding with `wrangler d1` migrations; Turso
  is reached over the network with `@libsql/client` (web client on Workers) and
  an auth token secret
- Pricing at expected volume; operational ownership

**Transactions differ.** D1 does not offer interactive multi-statement
transactions the way PostgreSQL does; Drizzle's D1 driver exposes `db.batch()`
for statements that must apply together. Don't port Postgres transaction code
to D1 unchanged. Check what the installed driver supports.

## 4. Four concepts that must not be conflated

| Concept | What it means | Needs sync? |
|---|---|---|
| **Independent ownership** | Each database owns different data | No |
| **Logical reference** | DB A stores an ID of an entity owned by DB B | No |
| **Cross-database read** | One request consults both databases | No |
| **Replication / synchronization** | Data is copied between databases to keep a second copy or projection | Yes — and only with a concrete requirement |

The first three are normal. The fourth is a significant design commitment.
Two databases existing is never by itself a reason for an outbox, queue,
cron reconciliation job, CDC stream or replication.

And the inverse rule: **one logical dataset has one writable authority.** If
you find the same data being written in both stores, stop and design the
consistency model explicitly — or, better, remove the duplicate authority.

## 5. Logical references across databases

A foreign key can't span PostgreSQL and D1/Turso. A cross-database ID is a
**logical reference**: meaningful, but not enforced by either database.

```ts
// db/schema/postgres/subscriptions.ts
export const subscriptions = pgTable('subscriptions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),   // same DB: real FK
  courseId: text('course_id').notNull(),                           // catalog DB: logical reference, no FK
  status: text('status', { enum: ['pending', 'active', 'cancelled', 'expired'] }).notNull(),
  // Snapshot of what the user agreed to, so the record stays meaningful
  // even if the course is later edited or archived:
  priceCents: integer('price_cents').notNull(),
  currency: text('currency').notNull(),
  courseTitleAtPurchase: text('course_title_at_purchase').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('subscriptions_user_course_active')
    .on(t.userId, t.courseId)
    .where(sql`${t.status} in ('pending', 'active')`),   // DB-enforced: one live sub per course
]);
```

Rules for logical references:

- **Validate against the authority** when the operation depends on it: the
  course exists, is published, is subscribable. Never treat a client-supplied
  ID as proof of existence or eligibility.
- **Stable, unambiguous IDs** — opaque strings (UUID/ULID/CUID) that will never
  be reused. Never reuse an ID after deletion.
- **Lifecycle over deletion.** Referenced entities move through states
  (`draft → published → archived`) instead of being hard-deleted. Unpublishing
  stops new subscriptions; existing subscriptions keep their meaning.
- **Define the dangling case.** What does the API return for a subscription
  whose course has been archived? Decide and document it — usually "still
  listed, shown from the snapshot, marked unavailable for new purchases".
- **Snapshot what a record needs to stay interpretable**: price, currency,
  title or version at the time of the transaction. Snapshots are part of the
  record's own facts, not a sync of the catalog.
- **Name the column honestly** and comment it as a logical reference so the
  next developer doesn't add a broken FK or assume integrity.

## 6. Features that touch both databases

Example — a user subscribes to a course:

1. Authenticate the user (session from PostgreSQL / Better Auth).
2. Read the course from the catalog database (D1/Turso).
3. Check it is published and subscribable; take the **price from the
   catalog, never from the request**.
4. Insert the subscription in PostgreSQL with the snapshot fields.
5. Return the result.

```ts
export async function createSubscription(deps: { db: Db; catalog: CatalogDb }, userId: string, courseId: string) {
  const course = await getPublishedCourse(deps.catalog, courseId);      // catalog module's public API
  if (!course) throw new NotFoundError('course');                        // missing or unpublished

  try {
    const [sub] = await deps.db.insert(subscriptions).values({
      id: newId('sub'),
      userId,
      courseId: course.id,
      status: course.priceCents === 0 ? 'active' : 'pending',
      priceCents: course.priceCents,
      currency: course.currency,
      courseTitleAtPurchase: course.title,
    }).returning();
    return sub;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError('already_subscribed', 'Already subscribed to this course');
    throw err;
  }
}
```

This is **cross-database application logic, not synchronization**, and it is
**not atomic**: the catalog read and the Postgres write are separate. Reason
about the window explicitly:

- *Course unpublished between check and insert.* For most catalogs, a
  sub-second race is acceptable — state that in your summary. If the business
  needs a hard guarantee, options include storing and re-checking a course
  `version`, a publication cut-off timestamp, or a reservation step.
- *Price changed between check and insert.* The snapshot records what was
  actually offered; payment must be confirmed for that snapshot.
- *Postgres insert fails after the catalog read.* Nothing to undo — the read
  had no side effect. This is why "read authority A, then write authority B" is
  the easy direction.
- *Write to both databases in one operation.* Rarely needed; if it is, it's
  not atomic. Order the writes so a partial failure is detectable and
  repairable, make each write idempotent, and define reconciliation.

For **paid** subscriptions, also cover: an idempotency key for the create
call, `pending` until the payment provider's **verified webhook** confirms
payment, the provider's payment/charge ID stored with a unique constraint,
handling of timeouts (a timeout is not a failure — the charge may have
succeeded), and reconciliation against the provider for stuck `pending` rows.
That reconciliation is with the *payment provider*, not between your two
databases.

## 7. Correctness in the transactional database

Prefer **database-enforced** correctness over application checks:

- Primary keys, foreign keys (within one database), `NOT NULL`, `CHECK`
  constraints (`balance >= 0`, `quantity > 0`), unique and partial unique
  indexes.
- **Conditional, atomic updates** instead of read-then-write:
  `UPDATE … SET stock = stock - 1 WHERE id = $1 AND stock > 0 RETURNING …`.
  Zero rows returned means the condition failed — no race.
- **Transactions** for steps that must succeed or fail together. Keep them
  short; never `await fetch()` to an external service inside one.
- **Locks** only when the concurrency model needs them. Choose per workload:
  a conditional update or unique constraint often removes the need;
  `SELECT … FOR UPDATE` when you must read, decide in code, then write the
  same row; `SERIALIZABLE` with retry for complex multi-row invariants.
  There's no single correct pattern.
- **Idempotency** for operations that clients or providers may retry: a client
  `Idempotency-Key` stored with a unique constraint, or a natural unique key
  (`provider_event_id`, `(voucher_id, user_id)`). On conflict, return the
  original result rather than redoing the work.

Unique-violation handling: the Postgres code is `23505`. Depending on the
Drizzle and driver versions, the driver error may be wrapped (check
`err.cause`). Write one small `isUniqueViolation(err)` helper and reuse it.

**A timeout is not a rollback.** If a request times out after sending a
`COMMIT`, the write may have succeeded. Idempotency keys make the retry safe.

## 8. Sensitive workflows: money, credits, entitlements, vouchers

For billing, credits, AI usage accounting, orders and voucher redemption,
check explicitly:

- **Atomicity** — what must change together, and is it in one transaction?
- **Duplicate execution** — double-click, client retry, webhook redelivery,
  queue redelivery. Which unique constraint stops the second one?
- **Auditability** — prefer an append-only ledger (`credit_ledger` rows with
  amount, reason, reference ID) over a mutable balance alone. If a cached
  balance column exists, update it in the same transaction as the ledger
  insert, with a `CHECK (balance >= 0)`.
- **Authority of amounts** — prices, credit amounts and discounts come from
  server-side data, never the request.
- **Reconciliation** — where an external provider is involved, how do you
  detect and repair divergence?

Voucher redemption sketch (Postgres):

```ts
await db.transaction(async (tx) => {
  // 1. Claim a use atomically; fails cleanly when exhausted, expired or inactive.
  const [voucher] = await tx.update(vouchers)
    .set({ redeemedCount: sql`${vouchers.redeemedCount} + 1` })
    .where(and(
      eq(vouchers.code, code),
      eq(vouchers.active, true),
      lt(vouchers.redeemedCount, vouchers.maxRedemptions),
      or(isNull(vouchers.expiresAt), gt(vouchers.expiresAt, sql`now()`)),
    ))
    .returning({ id: vouchers.id, credits: vouchers.credits });
  if (!voucher) throw new ConflictError('voucher_unavailable', 'Voucher is invalid or no longer available');

  // 2. One redemption per user per voucher — unique (voucher_id, user_id).
  //    A duplicate throws 23505 and the whole transaction, including step 1, rolls back.
  const [redemption] = await tx.insert(voucherRedemptions)
    .values({ voucherId: voucher.id, userId })
    .returning({ id: voucherRedemptions.id });

  // 3. Grant credits through the ledger, referencing the redemption.
  await tx.insert(creditLedger).values({
    userId, amount: voucher.credits, reason: 'voucher_redemption', referenceId: redemption.id,
  });
});
```

Map the unique violation from step 2 to a `409 already_redeemed` outside the
transaction. Return the same "invalid or unavailable" error for unknown,
expired and exhausted codes if code enumeration is a concern, and rate-limit
the endpoint.

## 9. Query performance

- Select only needed columns; avoid `select *` on wide tables in hot paths.
- No unbounded queries — every list has a limit; every fan-out has a cap.
- Kill N+1: one query with `inArray()` or a join instead of a query per row;
  for cross-database lists, batch the IDs into one lookup on the other side.
- Index for real query patterns: filters, sort keys, foreign keys you join on,
  uniqueness rules. Check plans with `EXPLAIN` for anything hot or large.
- Drizzle parameterizes values; when you drop to `sql\`\``, interpolate values
  as parameters — never concatenate user input into SQL text, and never pass
  user input to `sql.raw()`.
- Batch writes when it's safe; avoid sequential round trips that could be one.
- Keep transactions short and free of external calls.

## 10. Schema and migration management

- Schema and migrations are **version-controlled**. Generate with Drizzle Kit
  (or the repo's tool) and **read the generated SQL** before committing —
  generators produce destructive statements (drop + recreate on rename,
  type changes that rewrite tables) without warning.
- **Never run migrations at request time** or from Worker startup. Apply them
  through a controlled step (CI job, deploy script, a person running a
  command) against a named environment.
- Prefer **backward-compatible** changes: add nullable columns, add tables,
  add indexes (`CONCURRENTLY` on large Postgres tables — this requires running
  outside a transaction, so check how your migration tool handles it).
- For risky changes use **expand and contract**: add the new shape, deploy code
  that writes both / reads new, backfill, then remove the old shape in a later
  release. During a rolling deploy, old and new Worker versions run against
  the same schema.
- **Destructive operations** (drop column/table, irreversible data rewrites,
  production backfills) require explicit authorization. Flag them; don't run
  them.
- **Multiple databases → separate migration streams.** Postgres and D1/Turso
  have different dialects, tooling and transaction semantics. Separate
  configs, folders and apply commands; no shared assumption that one tool or
  one `BEGIN` covers both.

## 11. When propagation between databases really is required

Only with a concrete requirement — e.g. "the analytics store must contain
every order", or "search must index course text from the catalog". Then:

1. State *why* the data must exist in both places and which side is the
   authority.
2. Define the freshness target and what a stale read costs.
3. Pick the mechanism to match: a synchronous dual-read may beat a copy; a
   transactional outbox + Queue consumer for reliable propagation; a periodic
   job for loose freshness.
4. Make consumers idempotent; plan backfill, replay and monitoring for lag and
   failure.

If you can't name the requirement, you don't need the pipeline.
