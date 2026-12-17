# Writing a feature specification

Section-by-section guidance, and what a weak version of each looks like. The
fillable file is `assets/feature-template.md`.

## Contents

- [Who reads this](#who-reads-this)
- [Section by section](#section-by-section)
- [Acceptance criteria craft](#acceptance-criteria-craft)
- [Acceptance criteria vs definition of done](#acceptance-criteria-vs-definition-of-done)
- [When to write an API contract](#when-to-write-an-api-contract)
- [How much detail](#how-much-detail)
- [Smells](#smells)

## Who reads this

- **The implementer**, who builds from it without asking you anything. Needs
  the scope flags, functional requirements, and their layer's scope section.
- **QA Review**, deciding whether it works. Needs acceptance criteria, error
  scenarios, edge cases, and test scenarios.
- **Security Review**, checking the intended rules were honoured. Needs §12.
- **The user**, deciding what to build next. Needs the summary, scope flags,
  and dependencies.

Write for someone who wasn't in the conversation that produced this. Every
"as discussed" is a dead end.

## Section by section

### Frontmatter

The machine-readable part, and the bit downstream tooling and implementers
key off. Get `id`, `title`, and both scope flags right. `status` tracks the
spec's own readiness — `draft` while open questions block it, `ready` when an
implementer could pick it up now.

### 1. Summary

Two or three sentences: what it does, why it exists, what problem it solves.
Someone scanning `docs/features/` should be able to tell from this alone
whether it's the feature they're looking for.

Weak version: restating the title in a longer sentence.

### 2. User story

The standard form, using the project's own role names — if the domain says
"Editor", don't write "user". Omit it entirely for migrations, jobs, and
internal APIs; a forced "as a system, I want a cron job" is noise that
teaches readers the document has filler in it.

### 3. Context

Where this sits, what it builds on, which architecture section governs it.
Cite real paths, endpoints and component names — that's what turns a spec
from an essay into something an implementer can start from. Reference
`RES-NNN` where research informed it.

### 4. Business requirements

Rules that come from the business rather than the technology: limits,
eligibility, pricing, policy, compliance. Omit when there are none — don't
restate functional requirements under a different heading.

### 5. Functional requirements

Observable behaviour, numbered so that acceptance criteria and review
comments can point at them. Implementation-neutral: say what must be true,
not how to make it true.

Weak: "The system should handle users properly."
Better: "An authenticated user can change their display name. The server
validates it against the defined constraints and returns a validation error
identifying the offending field when it fails."

The difference is that the second one can be wrong, and therefore tested.

### 6. Acceptance criteria

See below — this is the section that most determines whether the spec works.

### 7. User experience

Only where there's frontend work. Behaviour from the user's side: screens,
routes, states, interactions, navigation, what loading looks like, what
errors say, what an empty state offers, what success feels like.

Include accessibility expectations concretely — keyboard reachability, focus
handling after an action, what a screen reader should announce. "Must be
accessible" is not a requirement anyone can build or verify.

Don't specify colours, spacing, or component internals unless a requirement
genuinely depends on them.

### 8–9. Frontend and backend scope

The handoff to each specialist, and the section most often written too
thinly.

For frontend, list the real work: components and routes, client state, data
fetching and API integration, form behaviour, client-side validation,
loading, error and empty states, accessibility, tests. Describing only the
UI produces a page that renders and does nothing.

For backend: endpoints, business logic, schema changes, validation,
authorization, integrations, storage, background work, error handling, tests.

When a layer is `not-required`, say so in a sentence rather than deleting the
section — an absent heading reads like an oversight, while "No backend
implementation is required; this feature consumes the existing
`GET /api/projects` endpoint unchanged" is unambiguous.

Name likely areas of the codebase to orient someone. Stop short of dictating
internal structure.

### 10. API contract

Optional — see below.

### 11. Data requirements

Entities, fields, relationships, what gets created, updated or deleted,
whether a migration is needed.

Follow the data architecture; don't redesign it. Column types and indexes
belong to the backend implementer unless a requirement depends on one — a
uniqueness rule, for instance, is a requirement and belongs here.

### 12. Security requirements

Feature-specific and concrete: who must be authenticated, what authorization
rule applies, who owns the resource, whether tenant isolation matters, what
input needs validating, what data is sensitive, whether rate limiting
applies, what file types and sizes are allowed.

"Follow security best practices" is not a requirement. "Only the project
owner or an admin may delete a project; members receive 403" is.

This is the intended behaviour. Security Review audits the implementation
separately, and it audits it against what you wrote here.

### 13. Performance requirements

Only where something is genuinely at stake: real data volumes, pagination,
file size limits, work that belongs in the background.

Never invent a number. An unsourced "must respond within 200ms" becomes a
constraint nobody can justify and everybody has to design around. If a real
target exists, cite where it came from; if not, describe the condition
instead — "the list must remain usable with 10,000 rows, so it paginates".

### 14. Error scenarios

A table of what can go wrong and what should happen. Keep the rows that
apply to this feature.

The valuable column is the behaviour: not "returns an error" but "returns
409 with the conflicting field named; the UI keeps the user's input and
highlights that field".

### 15. Edge cases

The ones that genuinely apply: empty data, duplicates, concurrent edits,
expired sessions, oversized input, resources deleted mid-flow, permissions
changing mid-session.

A padded list is worse than a short one — readers learn to skip the section,
including the case that mattered.

### 16. Dependencies

Each with its reason. See `decomposition.md`.

### 17. Out of scope

Where scope could drift, name the adjacent thing and, if it exists, the
feature that owns it. This section prevents more rework than any other and
takes two minutes to write.

### 18. Test scenarios

Scenarios QA can verify against — functional, validation, authorization,
error, edge case, API. Written as scenarios, not test code.

Overlap with acceptance criteria is fine and expected; acceptance criteria
define done, test scenarios enumerate what to exercise.

### 19. Definition of done

See below.

### 20. Open questions

What's unresolved, whether it blocks implementation, and who or what resolves
it. Never invent an answer to make the spec look complete — a spec with three
honest open questions is more useful than one with three fabricated
requirements, because the fabrications get built.

If something here blocks implementation, set `status: draft`.

## Acceptance criteria craft

These decide whether the feature is done, so they carry more weight than
anything else in the file.

**Given/When/Then**, one behaviour per criterion:

> **Given** a signed-in user with no projects
> **When** they open the dashboard
> **Then** the empty state appears with a "Create project" action

**Cover more than the happy path.** A spec whose criteria are all happy-path
gets an implementation that only works when nothing goes wrong. Group them:
happy path, validation, authorization, empty and loading states, errors.

**Make them verifiable from outside.** If checking a criterion requires
reading the source, it's a design constraint, not an acceptance criterion.

**Don't restate requirements.** "The user can update their name" as both a
functional requirement and an acceptance criterion adds nothing. The
criterion version should add the observable specifics: the given state, the
action, the visible outcome.

**Be specific about outcomes.** "Then an error is shown" is weak. "Then the
field is marked invalid and the message 'Name must be 2–50 characters'
appears below it" can actually be checked.

## Acceptance criteria vs definition of done

People conflate these; keeping them distinct is what stops features shipping
half-built.

**Acceptance criteria** describe the feature's observable behaviour — what it
does, feature-specific, written before implementation and verified against
the running system.

**Definition of done** is the completion bar around it: tests written, error
states handled, accessibility met, security requirements addressed,
documentation updated. Largely the same shape across features, tailored where
this one needs something extra.

A feature can satisfy every acceptance criterion and still not be done — no
tests, no keyboard support, error paths unhandled. That's what the definition
of done catches.

## When to write an API contract

**Write one** when the feature introduces or changes an API, or when frontend
and backend need an explicit agreement so they can work in parallel. That
agreement is the contract's real job.

**Skip it** when the feature is frontend-only over an existing endpoint —
reference the existing implementation by path instead. A copied contract
drifts from the code, and a drifted contract is worse than none because
people trust it.

**Skip it** when there's no API involved at all. Including an empty or
speculative contract for completeness invites someone to build to it.

When you do write one, include the authorization rule alongside the shapes —
it's the part most often left to the implementer's imagination and most often
got wrong.

## How much detail

Enough that an implementer doesn't have to guess about behaviour; not so much
that you've made their design decisions.

The test for any line: **does it describe something observable?** If it can
only be verified by reading source code, it's probably over-specification.
Component hierarchies, function names, variable names, internal class design
— all theirs.

The exception is where `Architecture.md` mandates a pattern. Then reference
the architecture rather than restating it, so there's one copy to maintain.

Length tracks the feature. A toggle is a short file. A permissions model is
not. Padding a small feature to look thorough trains people to skim.

## Smells

- Sections present because the template had them
- "N/A" where the section should have been deleted, or the scope sentence
  written instead
- Acceptance criteria that only cover the happy path
- Acceptance criteria that restate functional requirements verbatim
- "Should handle X properly", "must be performant", "must be accessible"
- Invented performance numbers
- A frontend scope that describes markup and forgets the data flow
- `backend: required` on a feature that only reads an existing endpoint
- An API contract duplicated from code that already exists
- Dependencies with no stated reason
- A forced user story on a migration or a job
- Open questions answered by guesswork to make the spec look finished
- Component hierarchies and function names specified
- A spec that redesigns something `Architecture.md` already settled
