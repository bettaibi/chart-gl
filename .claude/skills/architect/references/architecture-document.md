# Writing Architecture.md

Section-by-section guidance: what each one is for, and what the hollow version
looks like. The fillable template is `assets/architecture-template.md`.

## Contents

- [Who reads this](#who-reads-this)
- [The altitude test](#the-altitude-test)
- [Section by section](#section-by-section)
- [Decision records](#decision-records)
- [Diagrams](#diagrams)
- [Length](#length)
- [Updating an existing document](#updating-an-existing-document)
- [Smells](#smells)

## Who reads this

Three audiences, and the document fails if it serves only one:

- **The Product Planner**, deciding how to carve the system into features.
  Needs the boundaries in §21, the domain model, and the constraints.
- **Implementers**, mid-feature, checking what they're allowed to do. Need the
  API conventions, auth model, repository rules, and testing expectations.
  They arrive via search, so headings must be findable.
- **Whoever inherits this in a year**, asking why it's built this way. Needs
  §17 — the decisions and their reasoning.

Write for someone with no memory of the conversation that produced this.

The people following the project — the user, stakeholders checking that the
design matches what they asked for — often start from `diagrams.md` and come
here for the reasoning. That's why §5 and §8 must be precise enough to draw
from without guessing.

## The altitude test

The recurring failure is sliding into implementation. One test settles most
cases: **would two engineers implementing different features both need this?**

Global → architecture. Local to one feature → not yours.

A second test for the opposite failure — being too vague to use: **could an
implementer make a wrong choice while still complying with what you wrote?**
"Follow clean architecture principles" passes compliance while meaning
nothing. Name the layers and the import rules instead.

## Section by section

### 1. Overview

One or two paragraphs. What the system is, what it does, what shape it has.
Someone should finish it able to picture the thing.

Hollow version: a restatement of the product pitch with no technical content.

### 2–3. Product goals and non-goals

Goals anchor every later decision — when you justify a choice, you point here.
Non-goals do more work than people expect: they're what you cite when someone
asks why there's no plugin system.

Only what was stated or established. Inventing requirements is the fastest way
to lose the user's trust in the whole document.

### 4. Requirements

Split functional from non-functional. For non-functional, a number or a
condition — "p95 under 300ms on the catalogue read path", "survives a single
AZ failure". Adjectives like "fast", "secure", "scalable" are unfalsifiable
and can't drive a decision.

Include only what's relevant. A hobby project doesn't need an availability
target, and inventing one distorts everything downstream.

### 5. System architecture

The components and their interactions, as two tables plus prose. The
actors-and-external-systems table and the containers table are the precise,
text-only statement of the topology — downstream skills read them, and the C4
diagrams in `diagrams.md` are drawn from them. Every "calls / uses" entry
names the target, the protocol, and whether it's sync or async.

Then the prose the tables can't carry: what's synchronous, what's eventual,
what happens when a dependency is unavailable, where trust boundaries sit.

Hollow version: a list of technologies with no relationships, or a
"calls / uses" column that says "API" with no protocol.

### 6. Technology stack

A table, with the *why* column filled in — that column is what stops the next
person relitigating every choice. Tie each reason to a requirement, a
constraint, or an existing convention, not to popularity.

Pin versions where they matter (a runtime's LTS line, a framework's major).
Don't pin what doesn't matter; the document shouldn't need editing every
patch release.

Where a choice isn't settled, say so and carry it into Open Questions.

### 7. Repository structure

Boundaries and ownership, not a file tree. The valuable part is the rules:
which layer may import which, what crosses the frontend/backend line, where
shared code lives and what it may depend on.

State how each rule is enforced — a lint rule, a build constraint, or "by
review". A boundary nothing enforces is a wish, and saying so is honest.

Hollow version: `src/`, `tests/`, `docs/` with one-word descriptions.

### 8. Domain model

Core entities, relationships, ownership boundaries. Enough that feature specs
can be coherent and two features won't invent conflicting names for the same
concept.

Write it as two tables — entities, and relationships with explicit
cardinality on both sides (`1`, `0..1`, `0..N`, `1..N`). "Users have orders"
leaves open whether an order can exist without a user; `User 1 — 0..N Order`
doesn't. The ERD in `diagrams.md` is drawn from these tables.

Stop short of the full schema. Column types, indexes, and constraints are the
Backend Expert's, unless a specific one exists to support an architectural
decision — then say why.

Define any term whose meaning isn't obvious. Ambiguity about what "Account"
means costs more later than the paragraph costs now.

### 9. API architecture

The conventions every endpoint follows: style, resource boundaries, auth
requirements, validation strategy, error format, pagination, filtering,
versioning.

Not the endpoints. One worked example is useful to make conventions concrete —
a catalogue of them means you've done the Product Planner's job and the
Backend Expert's.

### 10. Data architecture

What's authoritative for what — the question that prevents two components
writing the same truth. Persistence boundaries, caching (what, where,
invalidated how), blob storage, retention and deletion, migration mechanics.

Caching in particular needs invalidation stated. A cache with no documented
invalidation strategy is a future bug with a schedule.

### 11. Authentication & authorization

Keep them separate, under their own sub-headings. Conflating them is the root
of most real access-control bugs, and a document that blurs them propagates
the confusion into the code.

For authorization, say **where** it's enforced — middleware, service layer,
query layer — and what happens when no rule matches. The answer should be
deny.

### 12. Security architecture

Trust boundaries and what crosses them. Validation strategy and where it runs.
Data protection in transit and at rest. Secrets. Sensitive data handling.
Rate limiting, CORS, CSRF. Tenant isolation if relevant.

Frame it as the intended model, not a guarantee. Security Review audits the
implementation later; your job is to give it something to audit against.

### 13. Performance & scalability

Only what the requirements justify. The most useful content is usually the
ceiling: *this design holds to roughly X; beyond that, Y becomes the
bottleneck and Z is the change.* That's more valuable than building Z now, and
it's what lets the team recognise the moment it arrives.

Hollow version: generic advice about caching and indexes with no reference to
this system's actual access patterns.

### 14. Testing strategy

The shape — what each layer covers, who owns it, what gates a merge. Contract
tests where independently deployed components meet.

No test cases. QA Review verifies behaviour and coverage later.

### 15. Observability

Proportional. A small internal tool needs structured logs and error
monitoring; inventing a tracing strategy for it is theatre. State what is
never logged — credentials, tokens, personal data — because that rule is
cheap here and expensive to retrofit.

### 16. Deployment architecture

Environments and how they differ, build and deploy flow, runtime platform,
config and secrets per environment, rollback.

Describe the intended model. Don't implement CI/CD unless asked.

### 17. Architectural decisions

See below.

### 18. Constraints

Fixed facts: budget, deadline, team size and skills, mandated platforms,
existing systems, regulatory requirements.

Separate hard constraints from strong preferences. "Must run on our existing
AWS account" and "the team would rather not learn Go" are different kinds of
fact and deserve different weight.

### 19. Assumptions

Every material choice made without confirmation, with its basis and what
happens if it's wrong. The "if wrong" column is what makes the section
actionable — it tells the user which one to correct first.

### 20. Open questions

What's unresolved, what it blocks, and how it gets resolved. Flag items that
need investigation so the user can decide whether to invoke the Researcher.

An open question with no owner and no resolution path is just an admission.

### 21. Feature boundaries

The handoff. Name the major functional areas and what belongs to each, state
the rules crossing all of them ("every endpoint authorizes", "the frontend
never touches the database"), and note any sequencing the architecture forces.

Boundaries only. The moment you start listing features with acceptance
criteria, you've taken the Product Planner's job — and done it with less
information than they'll have.

## Decision records

One per decision that was genuinely contested or has lasting consequences.
Five parts:

**Context** — the forces that made this a choice rather than a default.
**Decision** — stated actively: "We will use X."
**Alternatives considered** — what else was viable, and why it lost. This is
the section that stops the same debate recurring every six months.
**Reasoning** — why this one, tied to requirements and constraints.
**Consequences** — what it makes easy, what it makes hard, what it costs to
reverse, what must now be true.

Consequences is the one people skip and the one that pays off. "We now need a
migration strategy for the queue if throughput exceeds X" is exactly what a
future reader needs.

Number them `AD-001` onward, never reuse a number, and when one is superseded
mark it rather than deleting it:

> **AD-004 — Superseded by AD-011 (2026-08).** Original decision and reasoning
> retained below for context.

Don't record the uncontested. "We will use TypeScript" in a TypeScript shop is
not a decision record. If you can't name a real alternative, it isn't one.

Cite research where it informed you: "per RES-003, the managed tier caps at
50 req/s".

## Diagrams

The C4 context, C4 container and ERD diagrams always exist, and they live in
`docs/architecture/diagrams.md`, not here. They are drawn from §5 and §8 and
redrawn whenever those sections change. `references/diagrams.md` covers what
each shows, the Mermaid syntax, and how to check them against this document.

Inside `Architecture.md`, add a diagram only where structure is hard to hold
in prose and isn't one of those three — a request flow, a state machine, an
upload pipeline. ASCII or Mermaid, inline; skip it where a list would do.

Keep every diagram consistent with the prose around it. A diagram that
contradicts the text is worse than none, because readers trust the picture.

## Length

Proportional to the system. A small service is a handful of pages; a platform
with five services and a compliance regime is longer. If you're padding to
look thorough, cut.

The realistic constraint: a document nobody finishes is a document nobody
follows. Prefer a tight fifteen pages that get read to forty that don't.

## Updating an existing document

1. **Read it fully first.** You're joining a conversation, not starting one.
2. **Preserve the decision history.** Superseded decisions get marked, never
   deleted — the reasoning is the asset.
3. **Change what changed.** Rewriting sections that were already correct makes
   the diff unreviewable and buries the real update.
4. **Bump the date**, and note what changed near the top if the change is
   significant.
5. **Redraw `diagrams.md`** if §5 or §8 changed, and give it the same date.
   If it has no diagrams file yet, create one.
6. **Where the document and the repository disagree**, surface it rather than
   quietly making the document match the code. The code drifting from the
   architecture is a finding; sometimes the right fix is to the code.

## Smells

- Sections present because the template had them
- "Not applicable at this stage" where the section should have been deleted
- Requirements nobody stated
- Non-functional requirements as adjectives
- A stack table with an empty "why" column
- Decision records with no alternatives — those aren't decisions
- Endpoint catalogues, full schemas, or component-level file conventions
- Boundaries with no enforcement mentioned
- Scale machinery for load nobody projected
- Assumptions with no consequence stated
- Feature lists with acceptance criteria — that's the Product Planner's file
- A diagram and a paragraph that disagree
- A §5 or §8 change with no matching change in `diagrams.md`
- Relationships in §8 with no cardinality, or cardinality on one side only
