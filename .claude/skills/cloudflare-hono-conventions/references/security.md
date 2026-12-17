# Security: authentication, authorization and the request boundary

Depth scales with risk. A public, read-only catalog endpoint needs input
bounds and safe caching. Anything touching authentication, authorization,
money, personal data, uploads or webhooks gets the full review below.

If a requested approach would introduce a **critical** vulnerability in the
code you're changing (cross-tenant access, auth bypass, trusting client
prices, unauthenticated webhooks that grant value), don't implement it as
asked — explain the issue and implement or propose the safe alternative.
Existing vulnerabilities outside the change: report them separately, don't
remediate them silently.

## Contents

1. Authentication with Better Auth
2. Sessions and cookies
3. The frontend-facing boundary: origins, CORS, CSRF, redirects
4. Authorization
5. Secrets and sensitive data
6. Webhooks
7. Uploads and object storage
8. Outbound requests
9. Abuse controls and higher-assurance measures

---

## 1. Authentication with Better Auth

Better Auth is the default for new projects. If the repo already has a sound
provider (Clerk, Auth.js, Lucia-style custom sessions, an IdP), keep it unless
replacing it is the task.

- Use Better Auth's own session handling, Drizzle adapter and Hono
  integration. Don't build a parallel JWT/refresh-token scheme beside it.
- On Workers, the instance usually needs `env` and the request's db client, so
  it's created per request (or derived from `env` via a factory). Follow the
  current Better Auth docs for Cloudflare Workers and the installed version.

```ts
// infrastructure/auth/index.ts — shape only; check options against the installed version
export function createAuth(env: Env, db: Db) {
  const config = getConfig(env);
  return betterAuth({
    database: drizzleAdapter(db, { provider: 'pg' }),
    secret: config.BETTER_AUTH_SECRET,
    baseURL: config.BETTER_AUTH_URL,
    trustedOrigins: [config.APP_ORIGIN],
    emailAndPassword: { enabled: true },
  });
}

// app.ts
app.on(['GET', 'POST'], '/api/auth/*', (c) => createAuth(c.env, c.var.db).handler(c.req.raw));

// middleware/session.ts
export const sessionContext = createMiddleware<AppEnv>(async (c, next) => {
  const result = await createAuth(c.env, c.var.db).api.getSession({ headers: c.req.raw.headers });
  c.set('session', result);
  await next();
});
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.session) throw new AppError('unauthenticated', 'Authentication required', 401);
  await next();
});
```

- Generate Better Auth's tables into the same Drizzle schema/migration flow as
  the rest of PostgreSQL, and review those migrations like any other.

## 2. Sessions and cookies

- Sessions are authoritative in the **database** by default. Don't make KV the
  authoritative session store — it's eventually consistent, so revocation and
  logout can lag across locations.
- Any **session caching** (Better Auth's cookie cache, a KV secondary storage,
  an in-memory memo) trades revocation latency for fewer lookups. Choose it
  deliberately, keep its TTL short, and bypass it for sensitive actions.
- Cookies: `HttpOnly`, `Secure`, a `__Secure-` / `__Host-` prefix where the
  setup allows it, and `SameSite` chosen for the real topology:
  - `Lax` is the usual default: same-site app and API, top-level OAuth redirects work.
  - `Strict` can break OAuth return flows and links from email; use it only
    when you've checked those flows.
  - `None` (+ `Secure`) only when the frontend is on a genuinely different
    site and must send cookies cross-site — and then CSRF protection is mandatory.
- Know the revocation story: logout invalidates server-side; password change
  and account compromise revoke other sessions; sensitive actions (changing
  email, payout details, deleting an account) require a fresh session or
  re-authentication.
- Don't cache authorization decisions (roles, membership) beyond the request
  unless you've evaluated how stale they can get and what a stale "yes" costs.

## 3. The frontend-facing boundary

This skill covers the backend, but auth only works if the backend contract
fits the browser. Document, don't implement, the client side.

- **Trusted origins**: list the real frontend origins (per environment) in
  Better Auth `trustedOrigins` and the CORS allowlist. No wildcards with
  credentials.
- **CORS**: decides which origins' JavaScript may *read* responses. It does
  not stop a request from being sent, so it is neither authorization nor CSRF
  protection.
- **CSRF**: for cookie-authenticated, state-changing endpoints, verify the
  request's origin. Better Auth protects its own endpoints via trusted origins;
  protect the rest of the API with `hono/csrf` (Origin / Fetch-Metadata check)
  or an equivalent, plus `SameSite`. Bearer-token-only APIs aren't exposed to
  CSRF the same way.
- **Redirects and OAuth callbacks**: only redirect to allowlisted origins or
  relative paths. Never redirect to a raw `?redirect=` value.
- **Credentials across origins**: if the SPA is on another origin, the client
  must send `credentials: 'include'` and the server must answer with the exact
  origin and `Access-Control-Allow-Credentials: true`. Note it in the summary
  so the frontend developer knows.
- **Logout**: server-side session invalidation plus cookie clearing; the
  client can't be trusted to "forget" a token.

## 4. Authorization

Authentication middleware establishes *who*. It never establishes *may this
caller act on this record*.

- **Scope queries by the caller** instead of fetching then checking where
  possible — `WHERE id = $id AND user_id = $sessionUserId` — so a missing
  check can't leak data.
- **Tenant isolation**: derive the tenant from the session or a membership
  lookup, never from the body, path or a header the client controls. If the
  path names a tenant (`/orgs/:orgId/...`), verify membership for that org
  before anything else.
- **Roles and permissions** come from server-side data. A request body
  containing `role`, `isAdmin`, `ownerId`, `price` or `discount` is a red flag
  — ignore or reject those fields; use `.strict()` Zod objects on sensitive
  inputs so unexpected keys fail loudly.
- **Admin endpoints** get an explicit role check, ideally a dedicated router
  with the check as middleware so a new route can't forget it.
- **Cross-database authorization**: when the decision depends on data owned by
  another database (is the course published? is this user the course's
  instructor?), check it against that **authoritative** database, not against
  a client-supplied representation or a stale copy.
- Return **404** for "exists but not yours" when revealing existence leaks
  information; 403 when the caller already knows the resource exists.

## 5. Secrets and sensitive data

- Secrets via `wrangler secret put` (or the team's secret manager). Local
  values in `.dev.vars`, which must be git-ignored. Never in `wrangler.jsonc`
  `vars`, code, tests, or anything bundled for a client.
- Never log credentials, tokens, session cookies, authorization headers,
  full card or bank data, or unnecessary personal data. Redact at the logger
  rather than trusting every call site.
- Errors returned to clients are safe and generic for unexpected failures (see
  `architecture.md` §7).
- Collect and keep only what the feature needs. Fewer fields stored means
  fewer to protect, export and delete.

## 6. Webhooks

Order matters — authenticity before parsing:

1. Read the **raw body** (`await c.req.text()` or `arrayBuffer()`); signature
   schemes sign exact bytes.
2. **Verify the signature** with the provider's supported method. Prefer the
   provider SDK when it supports Workers' Web Crypto (e.g. async verification
   with a SubtleCrypto provider). Hand-rolled HMAC must use a constant-time
   comparison (`crypto.subtle.verify`, or `crypto.subtle.timingSafeEqual`
   where available).
3. **Reject stale timestamps** using the provider's tolerance window.
4. **Then** parse and validate the payload with Zod.
5. **Deduplicate** by provider event ID with a unique constraint — providers
   redeliver. Process idempotently.
6. Respond quickly. If processing is slow or must survive failures, store the
   event and process it from a Queue; otherwise do it inline.

Never let an unverified webhook grant credits, activate subscriptions, or
change state.

## 7. Uploads and object storage

- **Authorize** both upload and download for the specific object.
- **Bound size** (`hono/body-limit` for bodies through the Worker; size
  conditions on presigned uploads) and **restrict type** by allowlist. Don't
  trust the client's `Content-Type` or filename for anything security-relevant;
  sniff magic bytes where type matters.
- **Generate object keys server-side** (`users/{userId}/{uuid}`); never use a
  user-supplied path.
- **Keep private objects private**: no public bucket or public custom domain
  for private data. Serve via short-lived signed URLs or a Worker that checks
  authorization and streams the object.
- **Large objects** shouldn't be buffered through the Worker. Use presigned
  direct-to-R2 uploads (S3-compatible API) and signed downloads; record the
  object in the database only after confirming it exists and matches the
  expected size/type.
- Validate any object metadata (from the client or R2) with Zod before
  trusting it.
- Untrusted files served back to browsers: `Content-Disposition: attachment`
  and `X-Content-Type-Options: nosniff` unless inline display is intended and
  safe.

## 8. Outbound requests

- Every outbound `fetch` gets a timeout: `signal: AbortSignal.timeout(ms)`.
- Retry only idempotent operations, with a bounded count and backoff.
- Never fetch a user-supplied URL without an allowlist (SSRF).
- Validate external responses with Zod before use; cap response size if the
  provider could return large bodies.

## 9. Abuse controls and higher-assurance measures

- **Rate limiting** on authentication, password reset, voucher/code
  redemption, expensive endpoints and anything enumerable. Options on
  Cloudflare include the Workers rate-limiting binding, WAF rate-limiting
  rules, or a Durable Object for exact per-key counting — verify current
  capabilities and pick by precision needed and cost.
- **Enumeration**: identical responses and timing for "unknown" vs
  "exists but invalid" on login, reset and code-redemption flows.
- **MFA / step-up authentication, audit logs, fraud checks and anomaly
  alerts**: add them where consequences justify it — payouts, admin actions,
  high-value redemptions, account recovery.
- **Device fingerprinting and geo/VPN restrictions**: only with a concrete
  justification. IP geolocation and VPN detection are noisy signals, not proof
  of identity or wrongdoing; treat them as risk inputs, not verdicts.
