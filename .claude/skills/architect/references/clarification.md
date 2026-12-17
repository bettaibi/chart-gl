# Asking well: the zero-assumption gate in practice

Zero assumptions doesn't mean infinite questions. It means no *silent* guesses
about things that matter. Everything you don't confirm is either asked or
written down as an assumption with its blast radius.

## Contents

- [The triage rule](#the-triage-rule)
- [Read before you ask](#read-before-you-ask)
- [Question bank](#question-bank)
- [How to phrase the batch](#how-to-phrase-the-batch)
- [When the user won't or can't answer](#when-the-user-wont-or-cant-answer)
- [Assumptions that earn their place](#assumptions-that-earn-their-place)
- [Anti-patterns](#anti-patterns)

## The triage rule

For each uncertainty, ask two questions:

1. **Would a different answer change the architecture?** Not the
   implementation — the architecture. Tenancy model: yes. Date library: no.
2. **How expensive is it to reverse once code exists?**

That gives you three buckets:

| Changes architecture | Expensive to reverse | Do this |
|---|---|---|
| Yes | Yes | **Ask.** Blocking. |
| Yes | No | **Decide, record as assumption**, flag it prominently. |
| No | — | **Decide silently.** It's implementation detail; don't spend the user's attention. |

The expensive-to-reverse axis is what separates a good question from a
tedious one. Getting the CSS framework wrong costs a refactor. Getting
multi-tenancy wrong costs a rewrite, a data migration, and possibly a customer.

A useful sanity check on your own list: if you have more than about eight
blocking questions, some of them aren't really blocking. Push the weaker ones
into assumptions with defaults.

## Read before you ask

Every question the repository could have answered spends credibility you'll
want later, when you ask something that genuinely matters.

Before writing a single question, check:

- `package.json` / `pyproject.toml` / `go.mod` / `Gemfile` — stack and versions
- `docker-compose.yml`, `Dockerfile`, `.env.example` — services, dependencies,
  configuration surface
- `README.md`, `CONTRIBUTING.md` — stated intent and conventions
- `.github/workflows/` or equivalent — how it builds and deploys today
- `docs/research/` — questions someone already answered for you
- `docs/architecture/Architecture.md` — prior decisions, if this is an update
- Migrations or schema files — the domain model as it actually exists

Then ask only about what's left.

## Question bank

Pull from these; don't ask them all. Pick the ones this project's answers would
actually change.

**Scale and load**
- How many users, and how fast is that expected to grow?
- Read-heavy, write-heavy, or balanced?
- Anything genuinely real-time, or is a few seconds' latency fine?
- Spiky traffic, or steady?
- How much data, and how fast does it accumulate?

**Tenancy and access**
- One organisation, or many isolated customers?
- If multi-tenant: shared database, schema per tenant, or database per tenant?
- Can data ever cross a tenant boundary — shared templates, admin views?

**Identity**
- Who authenticates: end users, staff, machines?
- Your own accounts, or an identity provider (which one)? SSO required?
- Session cookies or tokens — any constraint driving that, like mobile clients?
- How complex is authorization: a couple of roles, or per-resource permissions?

**Data**
- What's the most sensitive data here — personal, financial, health?
- Any compliance regime: GDPR, HIPAA, SOC 2, PCI?
- Data residency requirements?
- Retention and deletion obligations?
- Does anything need an audit trail?

**Constraints**
- Where does this deploy — existing cloud account, a preferred platform, on-prem?
- Budget shape: minimising running cost, or minimising engineering time?
- Team size, and what do they already know well?
- Is there a deadline that rules out the more ambitious options?
- What must this integrate with, or migrate from?

**Product shape**
- Web only, or mobile too? If mobile: native, or web-wrapped?
- Does it need to work offline?
- Internationalisation or multi-currency from the start?
- Any accessibility standard to meet?

**Existing projects**
- Is this documenting what exists, planning where it's going, or both?
- Anything already known to be wrong that you want addressed?
- Anything off-limits to change?

## How to phrase the batch

One message. Grouped. Numbered. Each with your recommended default and the
consequence of the choice. The user should be able to reply in one line.

> Five things that change the architecture materially — defaults in italics,
> tell me which to override:
>
> **1. Tenancy.** Shared database with tenant isolation at row level, or a
> database per customer? *Default: shared — far simpler to operate; painful to
> unpick if enterprise customers later demand physical separation.*
>
> **2. Scale in year one.** Hundreds of users, or tens of thousands? *Default:
> low thousands — decides whether the queue and read replicas are in the
> initial design or noted as a later step.*
>
> **3. Identity.** Own accounts, or an IdP? Is SSO a requirement for the
> customers you're targeting? *Default: own accounts with email/password plus
> OAuth; adding SSO later is contained if we keep the auth layer behind an
> interface.*
>
> **4. Compliance.** Does any regime apply — GDPR, SOC 2, HIPAA? *Default:
> GDPR only. HIPAA in particular would change encryption, logging, and
> hosting.*
>
> **5. Hosting.** Existing cloud account or preference? *Default: whatever the
> team already runs; if nothing, a managed platform to keep ops cost near
> zero.*

Why this works: it's a review, not an interrogation. The defaults show you've
thought about it. The consequences let the user spot the one that matters to
them — which is often not the one you'd expect.

Ask **before** drafting. A document full of `TBD` is worse than a two-minute
exchange, because someone will read past the placeholders.

## When the user won't or can't answer

**"Just decide" / "use your judgment."** Fine — proceed. Every material choice
then goes in Assumptions with its reversal cost. That's what makes deciding on
their behalf honest rather than presumptuous.

**"I don't know yet."** Legitimate, and common early. Take the option that
stays open: the one that's cheapest to change when the answer arrives. Record
it as an assumption and put the real question in Open Questions with what would
resolve it.

**Partial answers.** Take what you got, re-triage the rest. Don't re-ask the
same question in different words.

**Answers that need facts you don't have** — "is Provider X's free tier enough
for our load?" — that's an open question with a suggestion to run the
Researcher. Don't guess at quotas or pricing.

## Assumptions that earn their place

An assumption is only useful if a reader can act on it. Three parts:

| Assumption | Basis | If wrong |
|---|---|---|
| Under 5,000 active users in year one | Not specified; inferred from the pitch deck | Queue and read replicas move from "later" to "now"; roughly two weeks of work |
| Single tenant per deployment | Stated by user | Data model needs a tenant column throughout and every query re-audited |

The **If wrong** column is the point. Without it, the section is a list of
guesses nobody can prioritise; with it, the user knows which one to correct
first.

Keep assumptions visible in the document, not buried in prose. Someone
skimming should be able to find every uncertain foundation in one place.

## Anti-patterns

- **Asking what the repo says.** Read first.
- **Twenty questions.** Triage harder; most belong in Assumptions.
- **Questions with no default.** "What database do you want?" makes the user do
  your job. "Postgres unless you have a reason otherwise — here's why" doesn't.
- **Asking mid-draft.** Front-load. A half-written document with holes in it
  invites the user to approve something incomplete.
- **Silent defaults.** Any material choice made without confirmation goes in
  Assumptions. Every one.
- **Asking about implementation.** Folder naming, lint rules, and date
  libraries are not architecture and not the user's problem here.
- **Re-asking what was answered.** If the user already said "small team, no
  ops", don't later ask whether they want Kubernetes.
