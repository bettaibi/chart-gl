# Cloudflare services, external providers and cost

Every service below solves a particular problem. Introduce one when you can
name that problem in the current feature, and say in one sentence why the
simpler option wasn't enough. Platform limits and prices change — check the
current Cloudflare docs when a decision depends on them instead of relying on
remembered numbers.

## Contents

1. Workers and static assets
2. Caching
3. KV
4. R2
5. Queues and `waitUntil()`
6. Durable Objects
7. Cron Triggers
8. Other platform features and bundle hygiene
9. External services and AI providers
10. Performance and total operating cost

---

## 1. Workers and static assets

- Workers run request handling and application logic.
- Static content that needs no logic (SPA bundle, images, public docs) belongs
  in Workers Static Assets or another static host, so it's served without
  executing your code. Check the assets configuration (e.g. which paths run the
  Worker first) so API routes and assets don't shadow each other.
- Never put private content in public static assets — they're served to anyone
  with the URL.

## 2. Caching

Caching is a correctness decision first and a performance decision second.
Before adding any, write down:

| Question | Why it matters |
|---|---|
| Is the response identical for every caller who can get it? | If not, it can't go in a shared cache |
| What's in the cache key? | Missing a dimension (locale, query param, tenant) serves the wrong data |
| How fresh must it be; what's the TTL? | Drives `max-age` / `s-maxage` |
| How is it invalidated or updated? | TTL-only, purge on admin write, versioned keys |
| What does a stale hit cost? | Stale price or entitlement = correctness/security bug |
| What does a hit actually save? | Worker CPU? A DB query? Only browser round trips? |

**Know which layer you're using:**

- **HTTP `Cache-Control` on responses** — instructs browsers and shared caches.
  `public, max-age=60, s-maxage=300, stale-while-revalidate=60` for genuinely
  public data; `private, no-store` for anything personalized. `s-maxage`
  applies only to shared caches.
- **Cache Rules / CDN cache** — apply to content fetched through Cloudflare's
  cache (origins, assets, subrequests). For a Worker-generated response, don't
  assume the CDN sits in front of your Worker and serves hits without invoking
  it — verify the behavior for your routing setup in current docs.
- **Cache API (`caches.default`)** — programmatic, per-data-center cache inside
  the Worker. A hit still runs the Worker but skips downstream work (the DB
  query). Has its own constraints (e.g. domain requirements) — check docs.
- **Hono `cache` middleware** — a convenience over the Cache API. Same
  property: the Worker still executes.

Rules:

- **Never** let personalized, authenticated, tenant-specific or financial
  responses into a shared cache. Set `Cache-Control: private, no-store`
  explicitly on authenticated routes so an upstream rule can't accidentally
  cache them.
- Start **without** application caching when the benefit is unclear; measure
  first. A good index often beats a cache.
- Don't add Redis or another external cache before workload evidence demands it.
- A second database is not a cache strategy (see `data.md` §3).

## 3. KV

Fits: read-heavy, eventually consistent, non-authoritative data — feature
flags, configuration, allowlists, rendered fragments, lookup tables that
tolerate propagation delay.

Doesn't fit:

- Balances, credits, inventory, financial state, anything needing
  read-after-write consistency or atomic updates.
- The authoritative session store (see `security.md` §2).
- Independently owned feature data that needs querying, filtering or
  relational structure — that's a database (Postgres, or D1/Turso if the
  ownership argument holds), not a key-value store.

Writes propagate globally with delay; design for a reader seeing the old value
for a while.

## 4. R2

Fits: media, user uploads, exports, backups, large generated artifacts.

- Keep buckets private by default; design access explicitly (Worker-checked
  downloads or short-lived signed URLs).
- Use direct presigned uploads/downloads for large objects rather than
  buffering them through the Worker.
- Store the object key and metadata in the database that owns the feature; the
  database row, not the bucket listing, is the source of truth for "which
  files does this user have".
- Upload rules live in `security.md` §7.

## 5. Queues and `waitUntil()`

Choose by delivery guarantee:

| Need | Use |
|---|---|
| Fast, reliable, small operation | Do it inline, synchronously |
| Best-effort follow-up that may be lost without harm (analytics ping, cache warm, non-critical log flush) | `c.executionCtx.waitUntil(promise)` |
| Work that must happen eventually, survive failures, retry, or be buffered/smoothed | Cloudflare Queues |

`waitUntil()`:

- Runs after the response is sent but within the same invocation's limits; if
  it fails or the runtime cuts it off, it's gone. Bound it (timeouts, small
  work) and catch its errors so they're logged.
- Not for sending the receipt email, granting credits, or anything a user or
  auditor would notice missing.

Queues:

- Delivery is at-least-once: **consumers must be idempotent** (unique
  constraint on a message/business key, conditional updates).
- Validate message bodies with Zod in the consumer — producers change.
- Configure bounded retries and a dead-letter queue; make failures visible.
- Use explicit per-message `ack()` / `retry()` in batch consumers so one bad
  message doesn't replay the whole batch's side effects.
- For "write to the DB and enqueue" where losing the message is unacceptable,
  enqueuing after commit can lose it on crash; a transactional outbox is the
  robust pattern — only when the requirement justifies it.
- **Two databases don't need a queue between them** when they own different
  data. A queue exists to deliver work, not to compensate for an architecture
  diagram having two cylinders.

## 6. Durable Objects

Fits: per-entity serialization (one room, one document, one counter that must
be exact), strongly consistent small state colocated with logic, WebSocket
coordination, exact rate limiting per key.

- Use the WebSocket Hibernation API for long-lived connections when the
  design allows; it avoids paying for idle duration.
- Prefer the SQLite storage backend for new classes where available; declare
  DO migrations in `wrangler.jsonc`.
- A DO is a single-threaded bottleneck by design — shard by entity, never one
  global DO for everything.
- Don't introduce DOs because coordination is theoretically possible. If a
  Postgres conditional update or unique constraint already enforces the
  invariant, that's simpler and cheaper.

## 7. Cron Triggers

Fits: genuine periodic work — expiring stale `pending` records, scheduled
publication, cleanup, reconciliation with an **external provider**, digest
emails.

- Bounded per run (process N rows, continue next run), observable (log a
  summary: processed / failed), idempotent and safe to overlap or re-run.
- Not for "keeping Postgres and D1 in sync" when they own different data —
  there's nothing to reconcile.

## 8. Other platform features and bundle hygiene

- **Smart Placement**: consider it when a Worker makes several sequential
  round trips to a centralized backend (e.g. Postgres in one region) — running
  near the database can beat running near the user. Measure.
- **Tiered Cache**: for cache-heavy origins with global traffic.
- **Compression**: don't add `hono/compress` by default; Cloudflare's edge
  typically compresses responses. Verify for your setup before adding work.
- **Bundle size**: every dependency costs startup time and size limits. Prefer
  Web-standard APIs (`fetch`, `crypto.subtle`, `URL`, `Response`) over Node
  polyfills; check `nodejs_compat` needs before pulling in Node-only packages.
- **Router**: Hono's default router is right for nearly every app;
  `hono/tiny` only when bundle size is a measured constraint.

## 9. External services and AI providers

Give each integration a clear boundary (an adapter module) that owns:

- Credentials from secrets, never from code or `vars`.
- Timeouts on every call; bounded retries only for idempotent operations, with
  backoff; provider idempotency keys where supported.
- Zod validation of responses and size limits on what you accept.
- Mapping provider errors and outages to your own error types, with a defined
  degraded behavior.
- Usage and cost limits; what happens when you hit them.
- Webhook verification and replay protection (see `security.md` §6).
- Duplicate side-effect protection (charged twice, emailed twice).

**AI-specific** concerns — token limits, per-user usage accounting, inference
billing, model selection, prompt/response logging policy, provider cost caps —
apply **only when an AI provider is in scope**. Usage accounting that affects
billing follows the ledger and idempotency rules in `data.md` §8. Don't impose
an AI architecture on unrelated features.

## 10. Performance and total operating cost

Optimize the **total** cost of delivering the requirement, not one line item.
The bill includes:

- Worker requests and CPU time
- Database compute, storage and query load; Hyperdrive usage
- A second database's own costs **plus** its operational overhead
- KV / Cache operations and storage
- Queue operations, including retries
- R2 storage, operations and egress patterns
- Logging, tracing and monitoring volume
- Engineering time to operate and maintain all of the above

Cheap wins, no review needed: select fewer columns, cap pages, avoid N+1,
avoid parsing huge JSON, avoid repeated crypto work per request, avoid
sequential awaits that could run in parallel (`Promise.all`) when they're
independent.

**Do an explicit cost review** when adding substantial infrastructure (a new
database, queue, DO class, external provider) or changing a resource-heavy
workflow. A few lines suffice: what it adds, what it removes, expected volume,
and the rough direction of total cost. For a second database specifically,
compare the primary-database load and cost it removes against its own cost
and the operational burden it adds — it does not automatically save money.

Never trade away required correctness, security or reliability to cut cost.
