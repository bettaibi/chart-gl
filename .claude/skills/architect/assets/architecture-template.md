# Architecture — <Project name>

| | |
|---|---|
| **Status** | Draft / Approved / Superseded |
| **Last updated** | YYYY-MM-DD |
| **Applies to** | <repository or system this governs> |
| **Related** | <RES-NNN research documents, prior versions, external specs> |
| **Diagrams** | [diagrams.md](diagrams.md) — drawn from §5 and §8 of this document |

> Delete any section below that genuinely doesn't apply to this project.
> An empty heading is worse than an absent one — it trains readers to skim.

---

## 1. Overview

<What the system is, in a paragraph an engineer joining next month could read
and orient from. What it does, roughly how it's built, and what shape it is —
monolith, service pair, worker plus API, whatever it actually is.>

## 2. Product goals

<What the product is for, and who uses it. Core user journeys, in a list. Only
what was actually stated or established — do not invent requirements.>

## 3. Non-goals

<What this system deliberately does not do, and what it is not trying to be.
This section prevents more scope creep than any other.>

## 4. Requirements

**Functional** — <the capabilities the system must provide, at a level that
affects structure.>

**Non-functional** — <only those that are relevant and have a real target:
performance, reliability, availability, scalability, security, accessibility,
maintainability, cost, observability, compliance. A number or a condition, not
an adjective — "p95 under 300ms for the catalogue read path", not "fast".>

## 5. System architecture

<The major components and how they interact. Cover those that apply: frontend,
backend, APIs, database, auth, storage, background jobs, queues, caching,
external services, infrastructure, observability, environments.>

**Actors and external systems** — <everyone and everything outside the system
that it serves or depends on. The C4 context diagram is drawn from this
table.>

| Name | Kind | Interaction |
|---|---|---|
| Agency staff | User | Upload cuts and resolve comments, via the web app |
| Google Workspace | External system | Staff sign-in over OIDC |
| Postmark | External system | Transactional email, called by the API |

**Containers** — <every separately deployed or separately run part. The C4
container diagram is drawn from this table, so every arrow in it must appear
in "Calls / uses".>

| Container | Technology | Responsibility | Calls / uses |
|---|---|---|---|
| Web app | React, Vite | Review UI for staff and clients | API — HTTPS/JSON, sync |
| API | Hono on Workers | Business rules, authorization | Database — SQL; Transcode queue — async; Postmark — HTTPS, async |
| Transcode queue | Cloudflare Queues | Decouples uploads from transcoding | Transcoder — async delivery |
| Transcoder | Worker | Produces HLS renditions | Video store — S3 API |
| Database | Postgres | System of record | — |
| Video store | R2 | Originals and HLS renditions | — |

<Then explain what the tables can't: what's synchronous and what isn't, what
happens when a dependency is down, where the trust boundaries sit.>

## 6. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | | |
| Backend | | |
| Language(s) | | |
| Database | | |
| Data access | | |
| Auth | | |
| Storage | | |
| Infrastructure | | |
| Testing | | |
| Observability | | |
| Build / deploy | | |

<Pin versions where they matter. Where a choice isn't settled, say so here and
carry it into Open Questions rather than writing a decision that hasn't been
made.>

## 7. Repository structure

<Architectural boundaries and who owns what — not a full file tree.>

```
apps/web/          frontend — no direct database access
apps/api/          backend — owns all persistence
packages/shared/   types and contracts shared by both; no runtime deps
infra/             deployment definitions
docs/              architecture, research, specs
```

<State the import rules that hold this together, and where they're enforced —
lint rule, build config, review convention. A boundary nothing enforces is a
suggestion.>

## 8. Domain model

<Core entities, their relationships, and ownership boundaries. Enough for
coherent feature specs; not a full schema. The ERD is drawn from these two
tables.>

**Entities**

| Entity | Meaning | Key attributes |
|---|---|---|
| Organization | A customer account; the tenant boundary | id |
| User | A person who signs in; belongs to one organization | id, organization_id |
| Project | A body of work owned by an organization | id, organization_id |
| Membership | A user's access to a project | user_id + project_id, role (owner / editor / viewer) |

<"Key attributes" is identifiers plus any field an architectural rule hangs
on — a tenant id, a role, a status that drives a state machine. Not the
column list.>

**Relationships** — <cardinality as `1`, `0..1`, `0..N` or `1..N` on each
side, read left to right.>

| From | Cardinality | To | Verb | Owns lifecycle? |
|---|---|---|---|---|
| Organization | 1 — 0..N | User | employs | Yes — deleting the organization deletes its users |
| Organization | 1 — 0..N | Project | owns | Yes |
| Project | 1 — 0..N | Membership | grants | Yes |
| User | 1 — 0..N | Membership | holds | Yes |

<Then note what cascades, what is soft-deleted, and any concept whose meaning
isn't obvious from its name.>

## 9. API architecture

<Style (REST / GraphQL / RPC), resource boundaries, authentication
requirements, the authorization model, validation strategy, error format,
pagination and filtering conventions, versioning if needed.>

<Conventions every endpoint follows — not the endpoints themselves.>

## 10. Data architecture

<Primary store and what it's authoritative for. Data ownership across
components. Persistence boundaries. Caching — what, where, invalidated how.
File and blob storage. Data lifecycle: retention, archival, deletion. Migration
strategy and how migrations are applied.>

## 11. Authentication & authorization

**Authentication** — <mechanism, identity provider, session or token strategy,
lifetimes, refresh and revocation, MFA if relevant.>

**Authorization** — <the model: roles, permissions, resource ownership, tenant
boundaries. Where the decision is enforced — middleware, service layer, query
layer — and what the default is when a rule is missing (deny).>

<Keep these two distinct. Conflating them is the source of most real-world
access-control bugs.>

## 12. Security architecture

<Trust boundaries and what crosses them. Input validation strategy and where it
happens. Data protection at rest and in transit. Secrets management. Handling
of sensitive and personal data. API security — rate limiting, CORS, CSRF.
Tenant isolation, if multi-tenant. The threats this design specifically
addresses.>

<This is the intended model. Security Review audits the implementation later.>

## 13. Performance & scalability

<Only what the requirements justify.>

<Rendering strategy. Caching layers. Expected database access patterns and the
queries that will hurt. Background and asynchronous processing. CDN or edge.
Rate limiting. Where the system will hit a ceiling, and what changes at that
point — naming the next bottleneck is more valuable than pre-building for it.>

## 14. Testing strategy

<Shape of the pyramid and what each layer covers: unit, integration, API,
component, end-to-end, contract tests where boundaries need them. Who owns
which layer. What must be tested before merge. Tooling.>

<Strategy, not test cases. QA Review verifies behaviour and coverage later.>

## 15. Observability

<Proportional to the project. Logging — structure, levels, what is never
logged. Metrics that matter. Tracing, if distributed. Error monitoring. Health
checks and what they actually check.>

## 16. Deployment architecture

<Environments and how they differ. Build and deploy flow. Runtime platform.
Configuration and secrets per environment. Infrastructure boundaries. Rollback
story. Anything environment-specific that will surprise someone.>

## 17. Architectural decisions

<One entry per decision that was genuinely contested or has lasting
consequences. Skip the obvious ones.>

### AD-001 — <Decision in a sentence>

**Context** — <the situation and constraints that forced a choice.>

**Decision** — <what was decided, stated actively.>

**Alternatives considered** — <what else was on the table, and why it lost.>

**Reasoning** — <why this one, against the requirements and constraints.>

**Consequences** — <what this makes easy, what it makes hard, what it costs to
reverse, what now has to be true.>

<Cite any research: "per RES-003".>

### AD-002 — …

## 18. Constraints

<Fixed facts the architecture has to live with: budget, deadlines, team size
and expertise, existing systems, mandated platforms, regulatory requirements.
Distinguish hard constraints from strong preferences.>

## 19. Assumptions

<Everything decided without confirmation. Each one with what happens if it's
wrong — that's what makes the section actionable rather than decorative.>

| Assumption | Basis | If wrong |
|---|---|---|
| Under 5,000 active users in year one | Not specified; inferred from the pitch | Queue and read replicas move from "later" to "now" |

## 20. Open questions

<What's unresolved, who or what resolves it, and what it blocks. Flag anything
needing research so the user can decide whether to invoke the Researcher.>

| Question | Blocks | How to resolve |
|---|---|---|

## 21. Feature boundaries

<The architectural seams features must respect — the handoff to the Product
Planner.>

<Name the major functional areas and what belongs to each, the rules that cross
all of them (every endpoint authorizes; the frontend never queries the database
directly), and any sequencing the architecture forces — what has to exist
before something else can.>

<Boundaries and constraints only. Feature decomposition and specification
belong to the Product Planner.>
