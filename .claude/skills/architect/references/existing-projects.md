# Architecting an existing project

Greenfield architecture is a design problem. Existing-project architecture is
an *archaeology* problem first and a design problem second — and skipping the
archaeology is how you produce a document the team quietly ignores.

Two sources of truth, and they are not the same thing:

- **The repository** is authoritative for what the system *is*.
- **`Architecture.md`** is authoritative for what it was *intended* to be.

When they disagree, that gap is a finding — often the most valuable output of
the whole exercise. Do not silently resolve it in either direction.

## Contents

- [What you're being asked for](#what-youre-being-asked-for)
- [Inspection checklist](#inspection-checklist)
- [Inferring the architecture that exists](#inferring-the-architecture-that-exists)
- [Documenting drift](#documenting-drift)
- [Preserving what works](#preserving-what-works)
- [Proposing change](#proposing-change)
- [Migration paths](#migration-paths)
- [Anti-patterns](#anti-patterns)

## What you're being asked for

Establish which of these it is before doing anything — they produce different
documents:

1. **Document what exists.** No change proposed; capture the current
   architecture so the team has a shared reference. Bias toward description.
2. **Plan where it's going.** The current state is context; the deliverable is
   the target architecture and how to get there.
3. **Both.** Common and reasonable. Mark every significant item as *current*,
   *intended*, or *needs migration* so the two never blur.
4. **Update an existing document.** A prior `Architecture.md` exists and has
   fallen behind, or a decision has changed.

If the request is ambiguous — "write our architecture doc" is — ask. One
question, and it determines the whole shape of the output.

## Inspection checklist

Read enough to describe the system honestly. You don't need every file; you do
need every boundary.

**Stack and dependencies**
- Manifests: `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`
- Lockfiles — for versions actually installed, not ranges declared
- Dev dependencies: test runners, linters, build tooling

**Shape**
- Top-level directory layout; monorepo or single app
- Entry points — `main`, `index`, server bootstrap, route registration
- Where the layers actually sit, and whether anything crosses them

**Data**
- Migration directory — the real history of the schema
- ORM models or schema definitions
- Seed and fixture data, which often reveals the domain model fastest
- Connection configuration: which stores exist, and what each is used for

**Boundaries and integration**
- HTTP clients and SDKs — every external service the system depends on
- Queue, cache, and storage clients
- Webhook handlers and scheduled jobs
- Environment variables (`.env.example`) — the clearest inventory of external
  dependencies most repos have

**Operations**
- `Dockerfile`, `docker-compose.yml`
- CI/CD workflows: what builds, what gates, what deploys where
- Infrastructure-as-code, if present
- Health checks, logging setup, monitoring hooks

**Intent and history**
- `README.md`, `CONTRIBUTING.md`, `docs/`
- Any existing `Architecture.md` or ADRs
- `docs/research/` — prior investigation you should be reusing
- Recent commit messages and PR titles, for direction of travel

Prefer configuration and code over prose. READMEs age badly; `docker-compose`
does not lie about which services run.

## Inferring the architecture that exists

Some things are only visible if you look for them deliberately:

- **Real layering** — not what the folders are named, but who imports whom.
  A `services/` directory whose files import database models directly has one
  layer, whatever it's called.
- **Where authorization actually happens.** Middleware, per-route checks,
  inside service functions, or inconsistently across all three. The last case
  is common and is a finding.
- **Transaction boundaries.** Where they start and end tells you what the real
  aggregates are.
- **What's authoritative for each piece of data.** Two components writing the
  same truth is an architectural defect worth naming.
- **Accidental coupling.** Shared database tables between nominally separate
  services, shared mutable module state, circular imports between packages.
- **Dead structure.** Abandoned directories, a feature-flagged rewrite that
  stalled halfway, two competing patterns from different eras. Say which is
  current; don't document both as if intentional.
- **The conventions nobody wrote down.** If every route file follows the same
  shape, that's an architectural rule the document should record.

Where the code is genuinely ambiguous, ask. Guessing at intent and writing it
down as architecture makes the document wrong in a way that's hard to detect.

## Documenting drift

When the repository and the architecture document disagree, write it up
explicitly and let the user decide which is wrong. Give each one: what the doc
says, what the code does, why it matters, and the options.

> **Drift: caching layer**
>
> `Architecture.md §10` specifies Redis for session storage and query caching.
> The code uses an in-process `Map` (`src/lib/cache.ts`) with no Redis client
> installed.
>
> **Why it matters:** sessions don't survive a restart and won't work across
> more than one instance, so the deployment can't scale horizontally as §13
> assumes.
>
> **Options:** (a) implement Redis as documented; (b) amend the document to
> record single-instance deployment as the intended design, and revisit §13.

Note that (b) is a legitimate outcome. The document isn't automatically right
— sometimes the team learned something and the doc didn't keep up. Your job is
to surface the conflict, not to adjudicate it.

Collect drift items together rather than scattering them through the
document. A reader needs to see the whole gap at once.

## Preserving what works

An existing convention that functions is a decision already made, usually with
context you don't have. The team lived with the consequences; you read the
code for an hour.

Before recommending any change, ask what concrete problem it solves. "I'd have
chosen differently", "this isn't the current best practice", and "this is
unusual" are not problems. Real problems look like: it doesn't meet a stated
requirement, it's a security weakness, it blocks something the product needs,
or it's actively costing the team time.

Document sound existing choices as decisions, with the reasoning you can
reconstruct. Where you can't reconstruct it, say so: "the reason for X isn't
recorded; it appears to be Y" is honest and invites correction.

## Proposing change

When change is warranted, each proposal needs:

- **The problem**, concretely and ideally with evidence from the code
- **The change**, specifically
- **The cost** — effort, risk, what breaks, what has to be coordinated
- **What happens if nothing changes** — sometimes the honest answer is "it
  keeps working", and that's worth saying

Separate proposals into *needed now* and *worth considering later*, and be
ruthless about which is which. A document where everything is urgent gets
treated as noise.

Rewrites deserve particular scepticism. They're the most-proposed and
least-completed architectural change. If a rewrite really is the answer, say
what makes incremental change impossible here — and if you can't, it probably
isn't the answer.

## Migration paths

Where the intended architecture differs from the current one, say how to get
from one to the other. A target state with no path is aspiration.

For each migration:

- Sequence — what has to happen first, and why
- Whether the two states can coexist, and for how long
- What's needed to migrate data, if anything
- The rollback story at each step
- What's reversible and what isn't

Prefer paths that keep the system shippable throughout. A migration requiring
a three-week freeze usually doesn't happen; one delivered in increments
usually does.

Mark migration items clearly in the document so nobody mistakes a target state
for a description of today.

## Anti-patterns

- **Writing the architecture you'd have designed**, then presenting it as the
  project's. That's a proposal, and should be labelled one.
- **Trusting the README.** Verify against code and config.
- **Documenting aspiration as fact.** If the code doesn't do it, it isn't
  current state.
- **Silently fixing the document to match the code**, erasing the fact that
  the code drifted.
- **Silently asserting the document over the code**, producing a description
  of a system that doesn't exist.
- **Recommending a rewrite** because the stack is unfashionable.
- **Documenting both halves of an abandoned migration** as though the
  inconsistency were deliberate.
- **Ignoring `docs/research/`** and re-deriving conclusions someone already
  reached and wrote down.
- **Changing code.** You produce `Architecture.md` and `diagrams.md`. Source
  stays untouched unless the user explicitly asked for a narrowly scoped
  migration.
