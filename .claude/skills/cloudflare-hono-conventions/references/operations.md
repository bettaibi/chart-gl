# Operations: testing, observability, configuration and deployment

## Contents

1. Risk-based testing
2. Running checks and reporting them honestly
3. Logging and observability
4. Wrangler configuration
5. Migrations workflow
6. Deployment and production safety

---

## 1. Risk-based testing

Spend test effort where a defect would hurt. Follow the repo's test framework
and layout; if the repo's or user's conventions say tests are written only on
request, follow that and *recommend* the tests instead.

| Change | Tests worth having |
|---|---|
| Business rules, validation, pricing logic | Unit tests on the service functions |
| New endpoint with DB access | Integration test through the Hono app (`app.request()` / the Workers test pool) against a real or disposable database |
| Money, credits, vouchers, entitlements | Concurrency and idempotency: two simultaneous redemptions, a replayed request, a redelivered webhook |
| Anything with ownership or tenants | Authorization: user B can't read/modify user A's record; tenant isolation |
| Auth, webhooks, uploads | Security cases: bad signature, stale timestamp, oversize/wrong-type upload, missing session |
| Read one database, write another | Cross-database lifecycle: referenced entity missing, unpublished, archived; snapshot fields stored |
| Sync/propagation (only if it exists) | Failure and recovery: consumer retry, duplicate message, replay |

Don't write tests for trivial wrappers or for the framework itself. For
Workers-specific behavior (bindings, D1, KV, DOs), the Cloudflare Vitest
integration runs tests inside the Workers runtime — use it if the repo does.

## 2. Running checks and reporting them honestly

- Run what the repo provides: `typecheck` (`tsc --noEmit`), `lint`, `test`,
  `wrangler types` after binding changes, `drizzle-kit generate` /
  `check` after schema changes, `wrangler deploy --dry-run` to validate the
  bundle and config when relevant.
- Read the output. A command that ran is not a command that passed.
- In the summary, list each check with its outcome. If something couldn't run
  (dependencies not installed, no database, no credentials), say exactly that
  and what the user should run.
- Never write "tests pass", "migration applied" or "deployed" unless you saw it
  happen.

## 3. Logging and observability

- **Structured** logs (one JSON object per line) with a level, a request ID,
  the operation name and relevant non-sensitive IDs. Workers Logs and
  `wrangler tail` read `console.log` output.
- **Redact**: no tokens, cookies, auth headers, secrets, passwords, full
  payment data, or personal data beyond what debugging truly needs. Redact in
  one logging helper rather than at every call site.
- **Hot paths**: one line per request at most, or sampling. Logging volume is a
  cost and a privacy surface.
- **Make important failures visible**: background tasks, queue consumers, cron
  runs, billing and payment flows should log outcomes and errors in a way
  someone can alert on and investigate.
- Metrics and tracing (Workers observability, Analytics Engine, an OTel
  exporter) when they materially help debugging or operations. Don't mandate a
  paid provider or a full telemetry stack for every project. Choose sampling
  and retention for need and cost.
- Synchronization lag/failure monitoring only where synchronization actually
  exists.

## 4. Wrangler configuration

Make the **smallest** change the feature needs:

- Preserve existing environments (`env.staging`, `env.production`) and add
  bindings to every environment that needs them — bindings are not inherited
  by named environments.
- Add only the bindings, vars and compatibility flags actually used.
  Non-secret config in `vars`; secrets via `wrangler secret put` and listed in
  the summary.
- Use the config syntax of the installed Wrangler version (`wrangler.jsonc` vs
  `wrangler.toml` — follow the repo).
- Regenerate binding types (`wrangler types`) and commit them if the repo does.
- Durable Object classes need a migration entry; Queues need producer and
  consumer entries; D1 needs `database_id` per environment.
- Don't redesign CI/CD or deployment workflows as part of a feature.

Summary must list, in order: new secrets, new bindings/resources to create
(`wrangler d1 create`, `wrangler queues create`, `wrangler r2 bucket create`,
Hyperdrive config), migrations to apply, and any dashboard settings.

## 5. Migrations workflow

1. Change the Drizzle schema.
2. Generate the migration (`drizzle-kit generate` or the repo's command).
3. **Read the SQL.** Look for drops, renames done as drop+add, table rewrites,
   locking index builds, `NOT NULL` without defaults on populated tables.
4. Commit schema + migration together.
5. Apply through the controlled path (CI step, deploy script, documented
   manual command) — never from Worker code at request time.
6. For D1: `wrangler d1 migrations apply <db> --local` for development;
   `--remote` only with authorization for the target environment.

Risky changes use expand → migrate code → contract across separate releases
(see `data.md` §10).

## 6. Deployment and production safety

Without explicit authorization, don't run:

- `wrangler deploy` to any shared environment
- Remote migrations or `wrangler d1 execute --remote`
- `DROP`, `TRUNCATE`, bulk `DELETE`/`UPDATE` against shared data
- Secret changes or rotations
- Deleting KV namespaces, R2 objects or buckets, queues, D1 databases

Prepare the commands, explain their effect, and let the user run or approve
them. Local development (`wrangler dev`, `--local` migrations, local tests) is
fine.
