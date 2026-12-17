# Decomposition: slicing, sizing, scope flags, dependencies

## Contents

- [Start from behaviour, not layers](#start-from-behaviour-not-layers)
- [A working procedure](#a-working-procedure)
- [Sizing](#sizing)
- [Splits that are legitimate](#splits-that-are-legitimate)
- [Scope flags: the decision](#scope-flags-the-decision)
- [Scope flag worked examples](#scope-flag-worked-examples)
- [Dependencies](#dependencies)
- [Ordering](#ordering)
- [Coverage check](#coverage-check)
- [Anti-patterns](#anti-patterns)

## Start from behaviour, not layers

The instinct to split by layer — frontend feature, backend feature — feels
tidy and produces a bad backlog. Neither half can be demonstrated, neither
can be verified on its own, and you've manufactured a dependency that exists
only because of where you drew the line. Worse, the frontend half usually
gets built against an imagined API and reworked when the real one lands.

Slice by what the product can newly do. "Project dashboard" is a feature that
happens to need both layers; say so with the scope flags rather than by
splitting the file in two.

The same logic rules out slicing by technical artefact — "add the projects
table", "build the projects API client". Those are steps inside a feature.

## A working procedure

1. **List the capabilities** the product needs, in the user's language,
   working from requirements and `Architecture.md` §21 if it exists.
2. **Group them into things a user would name.** "Sign up", "invite a
   teammate", "export a report" — not "user module".
3. **Check each against the sizing tests** below; split what's too big, merge
   what's too small.
4. **Set the scope flags** for each, independently.
5. **Map dependencies** and state the reason for each one.
6. **Run the coverage check** across the whole set.

Do all of this before writing any spec files. Writing five specs and then
discovering the boundaries were wrong wastes more time than the planning did.

## Sizing

Three tests, all of which should pass:

**Value.** Could someone demo it and have a user recognise it as something
the product now does? "Users can reset a forgotten password" passes. "The
password reset token table exists" doesn't.

**Effort.** Could one engineer reasonably finish it in a few days? Much
longer and it's two features; much shorter and it's probably part of one.

**Self-containment.** Can you write acceptance criteria that never reference
"the other half of this"? If the criteria keep pointing at something not in
this spec, the boundary is in the wrong place.

**Too big** announces itself when the acceptance criteria fall into clean
groups that don't interact — "creating" criteria and "sharing" criteria with
nothing in common. Split along that seam.

**Too small** announces itself when the criteria are structural rather than
behavioural — "the component renders", "the column exists". Those are steps.
Fold them into the feature whose behaviour they serve.

A rough sanity check on the whole set: if a medium-sized product produces
three features, they're too coarse to hand to anyone. If it produces sixty,
most are tasks.

## Splits that are legitimate

Preferring vertical slices isn't absolute. Split when:

- **A backend capability serves several future features.** An import pipeline
  three features will consume is a genuine deliverable with its own
  acceptance criteria, not an implementation detail of whichever feature
  happens to be specified first.
- **The halves ship on different timelines.** An API a third party integrates
  with before your own UI exists is really two deliverables.
- **The feature is large enough that a partial version is independently
  valuable.** "Read-only dashboard" then "dashboard filters and export" beats
  one two-week feature — but note that both are still vertical slices.
- **One half is genuinely optional.** Then it's one feature with an `optional`
  flag, not two features.

The common thread: split when each part stands on its own, not to match the
team's org chart.

## Scope flags: the decision

Ask two independent questions.

**Does a user see or interact with something new or changed in the client?**
Yes → `frontend: required`.

**Must the server do, store, or expose something new?** Yes →
`backend: required`.

Four combinations, all legitimate:

| frontend | backend | Typical feature |
|---|---|---|
| required | required | Most user-facing features — the default case |
| required | not-required | New UI over an existing unchanged API |
| not-required | required | Internal API, background job, migration, integration |
| required | optional | UI complete on its own; a server-side enhancement is a real either/or |

Two traps account for nearly every mistake:

**Treating `frontend: required` as "static UI".** The frontend job is the
whole client side: data fetching, state, API integration, validation,
loading, error and empty states, accessibility. A spec that describes only
the markup gets a page that looks finished and does nothing.

**Forcing `backend: required` because data is involved.** Displaying data
from an endpoint that already exists and doesn't change is frontend-only.
Name the endpoints in §9 and say plainly that no backend work is needed —
otherwise a backend implementer will go looking for something to build.

`optional` means the feature is genuinely complete without that half. If
you're using it because you haven't decided, that's an Open Question. An
undecided flag either sends nobody or sends everybody.

## Scope flag worked examples

**Export project as CSV.** The server must generate the file; the UI needs a
button, a progress state, and download handling. → `frontend: required`,
`backend: required`.

**Dark mode toggle.** Preference stored in local storage, no server
involvement. → `frontend: required`, `backend: not-required`. If the
preference must sync across devices, the backend becomes required — which is
exactly the kind of thing to confirm rather than assume.

**Nightly stale-invite cleanup.** No user-facing surface. →
`frontend: not-required`, `backend: required`. Skip the user story; it would
be fiction.

**Show last-login time on the profile page.** If the API already returns it:
frontend only. If it doesn't: backend required too. Check the repository —
this is precisely the question a five-minute look answers and a guess gets
wrong.

**Stripe webhook handling.** Headless. → `frontend: not-required`,
`backend: required`. Any resulting UI ("your payment failed") is a separate
feature with its own slice.

**Bulk-delete with undo.** UI needs selection, confirmation, and an undo
window; the server needs a soft-delete and a restore path. Both required —
and the undo window duration is an open question unless someone specified it.

## Dependencies

State the dependency and the reason. The reason is what lets a reader judge
whether it's real:

> **FEAT-003** — required. This feature acts on the signed-in user, so
> authentication (FEAT-001) must exist first.

Weak version: "Depends on FEAT-001." Nobody can tell whether that's a hard
prerequisite or a preference.

Distinguish:

- **Hard** — cannot be implemented or verified without it.
- **Soft** — easier afterwards, but workable with a stub or fixture. Say so;
  it gives the user scheduling freedom.
- **Not a dependency** — two features that touch the same file. That's a merge
  conflict risk, not a sequencing constraint. Note it if it's likely to bite,
  but don't turn it into an ordering rule.

Also record non-feature dependencies: existing components and endpoints being
reused, external services, required configuration or credentials, seed data.

Watch for cycles. If FEAT-A needs FEAT-B and FEAT-B needs FEAT-A, the
boundary between them is wrong — usually there's a third thing both depend
on, or they're one feature.

## Ordering

Suggest an order where dependencies imply one, and say plainly that it's a
suggestion. The user chooses what gets built next.

Useful ordering signals beyond hard dependencies:

- Features that unblock the most others
- Features that prove a risky architectural assumption early
- Features that make the product demonstrable soonest

Don't imply a mandatory sequence where none exists — a backlog that looks
like a waterfall plan gets ignored or resented.

## Coverage check

Run this across the set, not just per file. Individual specs can each be fine
while the collection has holes.

**Gaps** — take each requirement from the brief and `Architecture.md` and
point at the feature that delivers it. Anything with no feature is either
missed or deliberately out of scope, and "deliberately" needs to be written
down somewhere.

**Overlap** — compare features pairwise. Two specs describing the same
behaviour means two implementers building it, and the second one discovering
it exists. Where they legitimately touch, make one the owner and have the
other reference it.

**Seams** — where two features meet, check that one of them owns the
interface. An API contract in neither spec gets invented twice.

A short index table (`docs/features/README.md`) with ID, title, scope flags
and dependencies makes both checks easy, and stays useful afterwards. Offer
it rather than assuming it's wanted.

## Anti-patterns

- **Layer splitting** — "X frontend" / "X backend" as separate features
- **Task features** — "create the Button component", "add the users table"
- **Epic features** — "build the admin area"
- **Overlapping features** that each specify the same behaviour
- **Hidden dependencies** buried in prose instead of §16
- **`optional` as indecision** rather than a genuine either/or
- **Specifying what exists** because the repository wasn't checked
- **Inventing a user story** for a migration or a cron job
- **A mandatory-looking order** where the dependencies don't require one
- **Planning around the org chart** instead of around behaviour
