# Planning against an existing codebase

Planning for a greenfield project is a decomposition problem. Planning
against existing code is an inventory problem first — and skipping the
inventory produces specs for work that already exists, scope flags that are
simply wrong, and an implementer who discovers halfway through that the
endpoint was already there.

Two sources of truth, as everywhere in this workflow:

- **The repository** is authoritative for what the system *is*.
- **`docs/architecture/Architecture.md`** is authoritative for what it was
  *intended* to be.

When they disagree, report it. Don't pick one and plan on top of it.

## Contents

- [Inventory before planning](#inventory-before-planning)
- [What the inventory changes](#what-the-inventory-changes)
- [Extending rather than duplicating](#extending-rather-than-duplicating)
- [Updating an existing spec](#updating-an-existing-spec)
- [Specs that drifted from the code](#specs-that-drifted-from-the-code)
- [Reporting conflicts](#reporting-conflicts)
- [Anti-patterns](#anti-patterns)

## Inventory before planning

You don't need to read everything. You need to know what exists in the area
you're about to specify.

**What's already built**
- Routes and pages — what the product currently does from the user's side
- API endpoints, with their methods and shapes
- Shared components worth reusing rather than rebuilding
- Background jobs and scheduled work

**What the data looks like**
- Migrations and schema — the real domain model
- Which entities and fields already exist; a feature "needing a new field"
  often doesn't

**What's already solved**
- Authentication and session handling
- The authorization mechanism, and where checks happen
- Validation patterns, error response format, pagination convention
- File upload, email, payment, or other infrastructure already wired up

**What conventions hold**
- How a route, a handler, or a component is typically structured — so scope
  sections can point at real patterns instead of inventing them
- Testing setup and what's expected of new code

**What's already planned**
- `docs/features/` — existing specs, their IDs, and their status
- `docs/research/` — findings that bear on the plan

## What the inventory changes

Concretely, four things:

**Whether a feature exists at all.** If the capability is already built, the
work is an extension, a modification, or nothing. Say which.

**The scope flags.** This is the single biggest reason to look. "Show the
user's last login on their profile" is frontend-only if the API already
returns that field, and needs backend work if it doesn't. You cannot know
from the requirement; you can know in two minutes from the code.

**The scope sections.** "Create a form component with validation" is a
different job when there's an established form pattern and a validation
convention to follow. Reference them by path — that's the difference between
a spec an implementer can start from and one they have to reverse-engineer
first.

**The dependency list.** Infrastructure that already exists is a dependency
to reference, not a feature to plan.

## Extending rather than duplicating

When a requirement touches something already built, decide which of these it
is and say so explicitly in §3 Context:

- **Already satisfied** — no feature needed. Say so and stop; don't write a
  spec for work nobody should do.
- **Extension** — existing behaviour plus something new. Spec only the delta,
  and state clearly what already works so the implementer doesn't rebuild it.
- **Modification** — existing behaviour changes. State the current behaviour,
  the new behaviour, and what happens to existing data or users.
- **Replacement** — the old thing goes away. Say what's removed, whether
  there's a migration, and whether anything else depends on it.

Each of these reads differently to an implementer, and "new feature" is the
wrong framing for all four.

## Updating an existing spec

When a feature already has a file:

1. **Read it first**, and read the implementation if any exists — the spec
   may already be behind the code.
2. **Update in place. Keep the ID.** IDs get referenced in commits, branches,
   tickets and other specs; changing one breaks all of those links for no
   gain.
3. **Change what changed.** Rewriting sections that were already correct
   makes the diff unreviewable and hides the actual update.
4. **Note what changed and why** near the top if the change is significant,
   so someone who read the old version knows to re-read.
5. **Re-check the scope flags.** They're the thing most likely to have gone
   stale, especially if part of the feature shipped.
6. **Update `status`** — back to `draft` if a new open question blocks
   implementation.

Create a new feature instead when the requirement is genuinely a separate
capability rather than a change to this one. The test: would you want them
implemented, verified, and shipped independently? Then they're two features.

## Specs that drifted from the code

Common once a project has been running: the spec says one thing, the
implementation does another.

Don't quietly rewrite the spec to describe the code — that erases the fact
that the implementation diverged, which may have been a mistake nobody
noticed. Don't assume the spec is right either; the team may have learned
something in the building.

Record it, and let the user decide:

> **FEAT-004 has drifted.** The spec requires invitations to expire after
> 7 days (§5.3). `src/services/invite.ts:42` sets 30 days, added in a commit
> with no related spec change.
>
> Either the spec should be updated to 30 days, or this is a bug for the
> implementers. It affects the acceptance criteria and the test scenarios
> either way.

## Reporting conflicts

Three kinds, all handled the same way — surface them, don't resolve them:

**Requirement vs architecture.** The request can't reasonably be built inside
the documented architecture. Name the requirement, the architectural
constraint it hits, and what would have to change. The user decides whether
the Architect revisits `Architecture.md`. Don't quietly plan around the
architecture; two architectures is worse than one inconvenient one.

**Architecture vs repository.** The document says one thing, the code does
another. Report both, say which your specs assume, and why.

**Requirement vs existing behaviour.** The new requirement contradicts
something already shipped. Say what currently happens, what's being asked
for, and what it means for existing data and users — that last part is
usually the expensive bit and usually unmentioned in the original request.

Collect these together in your summary rather than scattering them through
individual specs, so the user sees the whole picture at once.

## Anti-patterns

- **Planning without looking**, then specifying work that exists
- **Wrong scope flags** because the API wasn't checked
- **Duplicating a spec** instead of updating it
- **Changing a feature ID** on update
- **Rebuilding shared infrastructure** the codebase already has
- **Silently rewriting a spec** to match code that drifted from it
- **Planning around the architecture** instead of reporting the conflict
- **Treating a modification as a new feature**, so nobody plans the migration
- **Ignoring `docs/research/`** and re-deriving what someone already
  established
- **Touching source code.** You produce specs. Implementation is downstream.
