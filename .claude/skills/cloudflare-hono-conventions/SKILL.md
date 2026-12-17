---
name: cloudflare-hono-conventions
description: >-
  Engineering conventions and decision guide for backends built with Hono and
  TypeScript on Cloudflare Workers: feature-oriented modules, thin Hono
  handlers, Zod at trust boundaries, PostgreSQL through Hyperdrive and Drizzle
  as the transactional store, D1 or Turso as an independently owned feature
  database (never an automatic replica), Better Auth, object-level
  authorization, and conditional — not mechanical — use of KV, R2, Queues,
  Durable Objects, Cron Triggers and caching. Use it whenever designing, implementing, reviewing or refactoring Workers or Hono backend
  code — an endpoint, middleware, Drizzle schema or migration, auth or
  permission check, wrangler.jsonc binding, cache, queue consumer, webhook,
  upload flow, or a choice between Cloudflare storage services — even when the
  user never says "conventions". Also use it when deciding whether to add a
  second database, cache or queue, when two databases reference each other, or
  when reviewing a Workers backend for security, correctness or cost.
---

# Cloudflare + Hono Backend Conventions

This skill helps you make sound backend decisions on Cloudflare Workers with
Hono and TypeScript. It is a **decision guide, not a template**: the goal is
the simplest design that meets the real requirements, with the trade-offs
stated, inside the repository that actually exists.

Two failure modes motivate almost everything here. The first is
*under-engineering the parts that must be right* — trusting a client-supplied
tenant ID, using KV for a balance, assuming two databases share a transaction.
The second is *over-engineering the parts that don't need it* — a repository
interface for a two-line query, a queue because Queues exist, a sync pipeline
because two databases exist. Hold the first line hard and resist the second.

## Priority order

When concerns pull against each other, resolve them in this order:

1. **Security and data correctness**
2. **Required functionality and reliability**
3. **Maintainability and architectural simplicity**
4. **Performance and total operating cost**

Never buy a lower priority with a higher one: no cost optimization that weakens
an invariant, no "simplification" that drops an authorization check.

## Workflow

Follow this loop for any implementation or review. Scale each step to the risk
of the change — a new read-only field needs a glance, a payment flow needs the
full treatment.

### 1. Inspect before you design

A new feature does not mean a new codebase. Before proposing anything, read
what is there, as relevant:

- `package.json` (installed versions of `hono`, `drizzle-orm`, `zod`,
  `better-auth`, `wrangler`, the Postgres driver) and `tsconfig.json`
- `wrangler.jsonc` / `wrangler.toml`: bindings, environments, compatibility
  date and flags
- The Hono app setup, middleware chain, error handler and how routes are mounted
- One or two existing feature modules — the closest thing to what you're adding
- Database schema, migrations folder, how the db client is created, where
  transactions are used
- The auth setup and how the current user reaches handlers
- Existing tests and the scripts that run them (`typecheck`, `lint`, `test`)

Then decide: greenfield, or an extension of an existing application?

### 2. Analyze the feature

Name, at least in your head: the HTTP boundary and its inputs; the business
invariants; **which database owns each piece of data and which is
authoritative for each decision**; who may do this to which record; the
transaction boundary; what happens on retry or duplicate submission; the
external calls and how they fail; the cost and performance shape.

### 3. Choose the smallest suitable design

Reuse what the repo already has when it is sound. Add a service, repository,
cache, queue, second database or Durable Object only when you can name the
concrete requirement it satisfies.

Resolve routine details yourself from the repo and requirements. **Ask** only
when a missing business rule, consistency guarantee or destructive action would
materially change the design — e.g. "can a user redeem the same voucher twice?"
or "may this migration drop the column in production?".

### 4. Implement within scope

Follow existing conventions. Touch only what the feature needs. If you notice
unrelated problems — including vulnerabilities — **report them separately**;
don't fix them silently and don't use the feature as licence for a rewrite.

### 5. Verify proportionately

Run the checks the repo already has (typecheck, lint, tests, `wrangler types`,
migration generation) and observe the results. Never state that a test, build,
migration or deploy passed unless you ran it and saw it pass. If a check can't
run (no dependencies installed, no database), say so plainly.

### 6. Summarize

End with a concise summary:

- **What changed** — files, endpoints, schema
- **Decisions that matter** — architecture, data ownership, security,
  consistency, cost; one or two sentences each, with the rejected alternative
  when it was a real contender
- **Checks run** — exact commands and outcomes; checks not run and why
- **Required setup** — secrets, bindings, env vars, migrations to apply, in order
- **Open risks and follow-ups** — including unrelated issues found

Keep routine details brief. Explanation length should track decision weight.

## Non-negotiables

These apply to every change, regardless of project size or existing
conventions. If a requested approach would violate one in a way that creates a
critical vulnerability or corrupts data, **don't implement it** — explain the
problem and offer the safe alternative.

1. **Authorize at the resource.** Authentication says who; it doesn't say they
   may touch *this* record. Check ownership, tenant membership or role against
   server-side data for every object-level operation.
2. **Never trust client-supplied authority**: roles, permissions, prices,
   tenant IDs, owner IDs, entitlement flags, or "this ID exists". Derive them
   server-side.
3. **Validate untrusted input at the boundary** with Zod — params, query,
   body, relevant headers, webhook payloads (after signature verification),
   external API responses, upload metadata. Validation proves shape, never
   identity or authenticity.
4. **Enforce invariants in the database** where it can: constraints, unique
   indexes, conditional updates, transactions. Application checks alone race.
5. **Never assume atomicity across databases** or across a database and an
   external service. Design the failure path explicitly.
6. **Never publicly cache** personalized, authenticated, tenant-specific or
   financial responses.
7. **Never use KV as the authority** for balances, financial state, or anything
   that needs read-after-write consistency.
8. **No secrets in code, logs or responses.** Use Wrangler secrets; redact
   tokens, cookies and personal data from logs; map errors to safe messages
   with no stack traces, SQL or internal details.
9. **Bound everything**: page sizes, query result sets, request bodies, upload
   sizes, outbound timeouts, retries.
10. **No request-scoped state in module globals.** Bindings, db clients bound
    to a request's I/O, and the current user live in Hono context, not in
    mutable top-level variables.
11. **No destructive or production-impacting action without explicit
    authorization**: dropping data, irreversible migrations, deployments,
    remote D1 executions, secret rotation.
12. **Report checks honestly.** Unrun means unrun.

Everything else in this skill is a **default you adapt** to the repo and the
requirement.

## Baseline stack (defaults, not mandates)

| Concern | Default for new projects | Adopt when |
|---|---|---|
| Runtime | Cloudflare Workers | always (this skill's scope) |
| HTTP | Hono | always |
| Language | TypeScript, `strict: true` | always |
| Transactional DB | PostgreSQL via **Hyperdrive** | the app has users, money, or relational invariants |
| ORM / migrations | Drizzle ORM + Drizzle Kit | with PostgreSQL / D1 / Turso |
| Validation | Zod (+ `@hono/zod-validator`) | always at trust boundaries |
| Auth | Better Auth | new projects; keep a sound existing provider |
| Feature-owned DB | D1 or Turso | a bounded dataset with its own owner and workload — see below |
| Objects | R2 | files, media, exports |
| Read-mostly config | KV | eventually consistent lookups, flags |
| Background work | Queues | durable delivery or retries are required |
| Coordination | Durable Objects | per-entity serialization, strongly consistent state, WebSockets |

In an existing repo, its choices win unless there is a concrete technical,
security, correctness or cost reason to change — and then propose the smallest
change, don't migrate wholesale. Use APIs that match the **installed** versions;
consult current official docs when a decision depends on version-specific
behaviour, platform limits or pricing. Don't hardcode limits or prices from
memory.

## Architecture in brief

Organize by **business capability**, not by technical layer:

```text
src/
├── index.ts            # Worker entry: export default app (+ queue/scheduled handlers)
├── app.ts              # Hono instance, global middleware, onError, route mounting
├── env.ts              # Bindings + Variables types, env validation
├── middleware/         # cross-cutting: request id, auth session, db context
├── modules/
│   ├── subscriptions/  # routes.ts, schemas.ts, service.ts, repository.ts ... as needed
│   └── catalog/
├── infrastructure/     # db clients, auth instance, storage/queue adapters
└── shared/             # errors, pagination, small utilities used by 2+ modules
```

- Hono handlers stay **thin**: validate, call the operation, map the result to
  HTTP. Business rules live in plain functions or services.
- Services, repositories and adapters are **optional building blocks**. A
  simple feature with a direct Drizzle query in a service is fine. Add a
  repository when query complexity, reuse or test isolation pays for it.
- A module exposes what others need through a small public surface; other
  modules don't reach into its internals.
- Avoid interfaces with one implementation, factories, DI containers and
  generic base classes unless a real second case exists.

For module layout, Hono typing, error mapping, REST/pagination conventions and
env validation, read **`references/architecture.md`**.

## Data ownership — the part most often gotten wrong

PostgreSQL is the default **authoritative** store for transactional data:
users, tenants, subscriptions, entitlements, billing, credits, anything
protected by constraints or atomic updates.

D1 or Turso may be the **authoritative store for a different, independently
owned dataset** — classically an admin-managed, read-heavy catalog that users
browse. In that design:

- Each database **owns different data**. Neither is a replica, cache or
  projection of the other.
- PostgreSQL holds **logical references** (`course_id`) to catalog entities,
  not copies of them.
- There is **no synchronization pipeline** — no outbox, queue, cron
  reconciliation or replication — because there is nothing to synchronize.
- A feature may **read one and write the other** (check the course is published
  in D1, then insert the subscription in Postgres). That is cross-database
  application logic, not sync, and it is not atomic.

Keep four concepts distinct: *independent ownership*, *logical references*,
*cross-database reads*, and *replication/synchronization*. Only the last one
moves data between databases, and it needs a concrete business requirement
before you design it.

Don't add a second database by reflex. For most data, PostgreSQL with proper
indexes, lean queries and well-scoped HTTP caching is the answer. The
exception is a dataset that fits the **feature-owned profile** — written by a
few admins, read heavily, with its own lifecycle (a course catalog is the
classic case). For that shape, **present both options side by side** —
PostgreSQL plus caching, or D1/Turso owning the dataset — with their concrete
trade-offs for this project, and let the developer choose. Don't silently pick
one, and don't relegate either to a footnote. If the repository or
architecture document has already made the call, follow it.

Read **`references/data.md`** before designing schema, migrations,
transactions, a second database, cross-database references, or any money-,
credit- or entitlement-related workflow.

## Security in brief

Proportional to risk, with mandatory depth for auth, authorization, billing,
personal data, uploads and webhooks. Better Auth is the default for new
projects; keep a sound existing provider. Cookies `HttpOnly` + `Secure` with a
`SameSite` chosen for the real deployment (not blanket `Strict`). CORS is not
authorization and not CSRF protection. Webhooks: verify signature and replay
window *before* parsing. Uploads: authorize, bound size and type, keep private
objects private, prefer direct-to-R2 for large payloads.

Read **`references/security.md`** whenever the change touches authentication,
sessions, authorization, CORS/CSRF, webhooks, uploads, secrets or abuse
controls.

## Cloudflare services: adopt on evidence

Every service solves a specific problem; introduce it when you can name that
problem in this feature. Quick guide:

| Want | Reach for | Not for |
|---|---|---|
| Shared response caching | HTTP cache headers / Cache Rules / Cache API | private or per-user responses |
| Eventually consistent config/flags | KV | balances, sessions as authority, catalog data that needs queries |
| Files, media, exports | R2 (presigned / direct flows for large objects) | small structured records |
| Durable async work with retries | Queues (idempotent consumers) | syncing two databases that own different data |
| Fire-and-forget after response | `ctx.waitUntil()` | anything that must not be lost |
| Per-entity serialization, live state, WebSockets | Durable Objects | general CRUD |
| Periodic work | Cron Triggers (bounded, retry-safe) | reconciling databases that don't share data |

Start without application caching when its benefit is unclear. Know that Hono
cache middleware and the Cache API still invoke the Worker; CDN caching via
Cache Rules can avoid invocation.

Read **`references/cloudflare-services.md`** before adding caching, KV, R2,
Queues, `waitUntil`, Durable Objects, Cron, an external/AI provider, or when a
change has a meaningful cost profile.

## Operations in brief

Structured, redacted logs with a request ID; no logging on hot paths beyond
what you'd read. Risk-based tests: invariants, authorization, idempotency,
cross-database lifecycle — not every wrapper. Minimal `wrangler.jsonc` changes:
add only the bindings the feature needs, preserve environments, regenerate
types. Migrations are generated, **reviewed**, version-controlled and applied
deliberately — never at request time.

Read **`references/operations.md`** for testing, observability, Wrangler
configuration, migrations workflow and deployment safety.

## Anti-patterns to catch

In your own code and in reviews:

- Trusting client roles, prices, ownership, tenant IDs; auth middleware treated
  as object-level authorization
- Public caching of private responses; KV as transactional authority
- D1/Turso treated as a replica or cache of Postgres; sync or replication added
  between independently owned datasets; two writable authorities for the same
  logical data without a consistency design
- Assuming a transaction spans two databases; treating a logical reference as a
  foreign key; ignoring what happens when the referenced entity is unpublished
  or deleted
- Unbounded queries, pages, retries, bodies
- `any` without a narrow, documented reason
- Request bindings or clients captured in mutable module globals
- Repositories, interfaces, services, queues or caches with no named benefit
- `waitUntil()` or a queue used where its delivery guarantee doesn't fit
- Secrets or personal data in logs
- Blind or destructive migrations; migrations run at request time
- Unrelated rewrites; unrequested dependency or provider swaps
- Claiming checks passed that weren't run
- Cost savings that cost correctness

## Reviewing code

When reviewing, report findings grouped by severity with `file:line`, what is
wrong, the concrete failure scenario, and the fix:

```
## Critical — must fix before merge
- `src/modules/billing/routes.ts:41` — `tenantId` read from the request body and
  used in the query; any user can read another tenant's invoices. Use
  `c.var.session.tenantId` and scope the query by it.

## Should fix
- `src/modules/catalog/service.ts:18` — list query has no limit; add cursor
  pagination capped at 100.

## Consider
- `src/app.ts:12` — `hono/compress` duplicates Cloudflare's edge compression.
```

Separate confirmed issues from things that need verification. Don't pad the
list with style preferences; don't report a missing cache or queue as a defect
unless a requirement makes it one.

## References

| File | Read it when |
|---|---|
| `references/architecture.md` | Structuring modules, Hono typing, handlers, errors, REST, pagination, env/bindings validation |
| `references/data.md` | Schema, migrations, transactions, Hyperdrive, D1/Turso, cross-database references, money/credit flows |
| `references/security.md` | Better Auth, sessions, authorization, CORS/CSRF, webhooks, uploads, secrets, abuse controls |
| `references/cloudflare-services.md` | Caching, KV, R2, Queues, `waitUntil`, Durable Objects, Cron, external and AI providers, cost |
| `references/operations.md` | Tests, logging/observability, `wrangler.jsonc`, migration and deployment safety |
