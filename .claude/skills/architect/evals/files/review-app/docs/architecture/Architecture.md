# Architecture — Cutnote

| | |
|---|---|
| **Status** | Approved |
| **Last updated** | 2026-09-02 |
| **Applies to** | cutnote monorepo |
| **Related** | — |
| **Diagrams** | [diagrams.md](diagrams.md) — drawn from §5 and §8 of this document |

## 1. Overview

Cutnote lets video agencies collect timestamped feedback from clients on
draft cuts. A React single-page app talks to a Hono API on Cloudflare
Workers; Postgres is the system of record and R2 holds the video files.

## 2. Product goals

- Agency staff upload a cut and invite a client to review it.
- Clients leave comments pinned to a timestamp.
- Staff resolve comments; everyone sees each comment's status.

## 3. Non-goals

- Video editing or transcoding — agencies upload playable MP4s.
- Public sharing links without sign-in.

## 4. Requirements

**Functional** — upload, invite, timestamped comments, resolve workflow.

**Non-functional** — p95 under 300 ms for comment reads; under 500
organizations in year one.

## 5. System architecture

**Actors and external systems**

| Name | Kind | Interaction |
|---|---|---|
| Agency staff | User | Upload cuts, invite clients, resolve comments, via the web app |
| Client reviewer | User | Watch cuts and leave comments, via the web app |
| Google Workspace | External system | Staff sign-in over OIDC |

**Containers**

| Container | Technology | Responsibility | Calls / uses |
|---|---|---|---|
| Web app | React, Vite | Review UI for staff and clients | API — HTTPS/JSON, sync; Video store — HTTPS signed URLs, sync |
| API | Hono on Workers | Business rules, authorization, signed upload URLs | Database — SQL via Hyperdrive; Google Workspace — OIDC |
| Database | Postgres (Neon) | System of record | — |
| Video store | R2 | Uploaded cuts | — |

All calls are synchronous. The API is the only container that touches the
database. The web app reads and writes video directly to R2 through
short-lived signed URLs issued by the API, so video bytes never pass through
the Worker.

## 6. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 19, Vite | Team's existing stack |
| Backend | Hono on Cloudflare Workers | Team's existing stack; no servers to run |
| Database | Postgres on Neon, via Hyperdrive | Relational data, transactional resolve workflow |
| Storage | R2 | No egress fees for video playback |
| Auth | Better Auth; Google OIDC for staff, email magic link for clients | Staff already use Google Workspace |

## 8. Domain model

**Entities**

| Entity | Meaning | Key attributes |
|---|---|---|
| Organization | An agency; the tenant boundary | id |
| User | Anyone who signs in — staff or client | id |
| Membership | A user's role in an organization | user_id + organization_id, role (staff / client) |
| Cut | One uploaded video version | id, organization_id |
| Comment | Feedback pinned to a timestamp in a cut | id, cut_id, author_id, status (open / resolved) |

**Relationships**

| From | Cardinality | To | Verb | Owns lifecycle? |
|---|---|---|---|---|
| Organization | 1 — 0..N | Membership | grants | Yes |
| User | 1 — 0..N | Membership | holds | Yes |
| Organization | 1 — 0..N | Cut | owns | Yes |
| Cut | 1 — 0..N | Comment | collects | Yes — deleting a cut deletes its comments |
| User | 1 — 0..N | Comment | writes | No — comments survive account deletion, author shown as "Former member" |

## 11. Authentication & authorization

**Authentication** — Better Auth sessions in an HTTP-only cookie. Staff sign
in with Google; clients with an email magic link.

**Authorization** — every API route resolves the caller's Membership for the
organization that owns the requested resource; no membership means 404.
Only staff may resolve comments. Enforced in a Hono middleware plus a
service-layer check; default deny.

## 17. Architectural decisions

### AD-001 — Video bytes go directly between browser and R2

**Context** — Workers have request body limits and per-request CPU limits.

**Decision** — The API issues signed R2 URLs; the browser uploads and plays
directly.

**Alternatives considered** — Proxying through the Worker: hits body limits
on large cuts and pays for every byte twice.

**Reasoning** — Keeps the Worker small and fast.

**Consequences** — Upload completion must be confirmed back to the API,
which records the Cut only after R2 reports the object exists.

## 19. Assumptions

| Assumption | Basis | If wrong |
|---|---|---|
| Under 500 organizations in year one | Stated by the founder | Read replicas and comment caching move to "now" |
