---
id: FEAT-XXX
title: <Feature title>
status: ready
implementation:
  frontend: required | optional | not-required
  backend: required | optional | not-required
---

# FEAT-XXX — <Feature title>

> Delete any section below that genuinely doesn't apply. A heading saying
> "N/A" trains the reader to skim — and they'll skim past the ones that matter.

## 1. Summary

<What this feature does, why it exists, and what problem it solves for the
user or the business. Two or three sentences. An engineer should finish this
paragraph knowing whether it's the feature they were looking for.>

## 2. User story

> As a **<role, using the project's own terminology>**, I want **<capability>**,
> so that **<value>**.

<Omit for purely technical capabilities where forcing a user story produces
something fake like "as a system, I want a migration".>

## 3. Context

<Where this sits in the product and the system. What already exists that this
builds on — cite files, endpoints, components by path. Which part of
`Architecture.md` governs it. Any prior research that informed it (RES-NNN).>

## 4. Business requirements

<Rules coming from the business rather than the technology: eligibility,
limits, pricing, policy, compliance obligations. Omit when there are none —
don't restate functional requirements here.>

## 5. Functional requirements

<Observable behaviour, precisely, implementation-neutral. Numbered so
acceptance criteria and review comments can reference them.>

1. <An authenticated user can …>
2. <The server validates … and rejects … with …>
3. <When … the system …>

## 6. Acceptance criteria

<How someone decides this is done. Concrete and testable by a person who
wasn't part of this conversation. One behaviour per criterion.>

**Happy path**
- **Given** <state> **When** <action> **Then** <observable outcome>

**Validation**
- **Given** … **When** … **Then** …

**Authorization**
- **Given** a user without <permission> **When** … **Then** …

**Empty and loading states**
- **Given** …

**Errors**
- **Given** …

## 7. User experience

<Only when there's frontend work. The behaviour from the user's side:
screens and routes, states, interactions, navigation, what loading looks
like, what errors and empty states say, what success feels like,
accessibility expectations — keyboard, focus, announcements.

Behaviour, not visual design. Don't specify colours and spacing unless a
requirement genuinely depends on them.>

## 8. Frontend scope

<When `frontend: required` — what the frontend implementer is expected to
build. Include the real behaviour, not just the markup: components and
routes, client state, data fetching and API integration, form behaviour and
client-side validation, loading/error/empty states, accessibility, tests.

When `frontend: not-required`, say so explicitly: "No frontend
implementation is required for this feature."

Name likely areas of the codebase to orient the implementer; don't dictate
component structure.>

## 9. Backend scope

<When `backend: required` — endpoints, business logic, schema changes,
validation, authorization, authentication integration, external services,
storage, background processing, error handling, tests.

When `backend: not-required`, say so explicitly and name the existing
endpoints this feature consumes: "No backend implementation is required.
This feature uses the existing `GET /api/projects` endpoint unchanged.">

## 10. API contract

<Optional. Include only when this feature introduces or changes an API, or
when frontend and backend need an explicit agreement to work in parallel.

For an existing unchanged API, reference the implementation instead of
copying the contract here — a duplicated contract drifts.>

**`POST /api/…`**

Auth: <requirement> · Authorization: <rule>

Request:
```json
{ }
```

Response `201`:
```json
{ }
```

Errors: `400` <when> · `401` <when> · `403` <when> · `409` <when>

## 11. Data requirements

<Entities involved, fields needed, relationships, what gets created, updated
or deleted, and whether a migration is required.

Follow the data architecture in `Architecture.md` — don't redesign it. Field
types and indexes are the backend implementer's call unless a requirement
depends on them.>

## 12. Security requirements

<Feature-specific, and only what applies: authentication requirement,
authorization rule, resource ownership, tenant isolation, input validation,
sensitive data handling, rate limiting, file type and size validation,
permission boundaries.

This is the intended security behaviour for this feature. Security Review
audits the implementation separately.>

## 13. Performance requirements

<Only where something real is at stake: expected data volumes, pagination
requirements, file size limits, work that belongs in the background, response
expectations that come from an actual requirement.

Don't invent numbers. An unsourced "must respond in 200ms" becomes a
constraint nobody can justify.>

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Invalid input | |
| Unauthenticated | |
| Not permitted | |
| Resource not found | |
| Conflict / duplicate | |
| External service unavailable | |
| Network failure | |

<Keep the rows that can actually happen here.>

## 15. Edge cases

<Cases implementation and QA should consciously handle: empty data,
duplicates, concurrent edits, expired sessions, very large inputs, missing
optional data, resources deleted mid-flow, permissions changing mid-session.

Only the ones that genuinely apply. A padded list gets skipped entirely.>

## 16. Dependencies

<State each dependency and why it exists — the reason is what lets someone
judge whether it's real.>

- **FEAT-001** — required; this feature operates on an authenticated user.
- **Existing** `<component or endpoint>` at `<path>` — reused as is.
- **External** <service> — <what it provides, what configuration it needs>.

<Distinguish hard dependencies from things that would merely be nice to have
first.>

## 17. Out of scope

<What this feature explicitly does not include, wherever scope could
otherwise drift. Name the adjacent thing and, where it exists, the feature
that owns it.>

## 18. Test scenarios

<Scenarios QA can verify against later — functional, validation,
authorization, error, edge case, and API behaviour. Written as scenarios, not
as test code.>

## 19. Definition of done

<The completion bar, distinct from acceptance criteria. Tick what applies:>

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] Frontend behaviour complete, including loading, error and empty states
- [ ] Backend behaviour complete, including validation and authorization
- [ ] Error scenarios handled as specified
- [ ] Tests added at the layers the architecture calls for
- [ ] Accessibility requirements met
- [ ] Security requirements addressed
- [ ] Documentation updated where this changes something documented

## 20. Open questions

<Unresolved decisions. Never invent an answer to make the spec look finished.>

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| | Yes / No | |
