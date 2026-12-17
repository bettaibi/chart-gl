# Messaging

Positioning, value propositions, page structure, hero craft, feature
messaging, and competitive positioning.

## Contents

- [Positioning before copy](#positioning-before-copy)
- [The messaging hierarchy](#the-messaging-hierarchy)
- [The hero](#the-hero)
- [Feature messaging](#feature-messaging)
- [Page structure](#page-structure)
- [Proof and objections](#proof-and-objections)
- [Competitive positioning](#competitive-positioning)
- [Offering variations](#offering-variations)

## Positioning before copy

Positioning is the decision; copy is the expression of it. Writing headlines
before the positioning is settled produces five good-sounding sentences that
point in five directions.

Settle four things first:

**Category.** What kind of thing is this, in the reader's existing mental
model? Readers file a product within seconds, and if you don't tell them, they
guess — usually wrong. "A database" and "a backend for AI agents" set entirely
different expectations about price, integration effort and who decides.

**Audience.** Who is this for, specifically? Not "teams" — which teams, doing
what, at what scale, with what existing tooling? Copy aimed at everyone
persuades no one, because it can't reference a problem anyone actually has.

**The problem.** What does the reader currently do instead, and what's wrong
with it? The alternative is rarely a competitor. Usually it's a spreadsheet, a
manual process, a script someone wrote, or doing nothing. Name that, and the
product has something to be better than.

**The differentiated value.** What can this reader get here that they can't
easily get from the alternative? If the honest answer is "nothing much yet,"
say so — that's a product finding worth surfacing, not something to paper over
with adjectives.

Write these down before drafting. When a headline is hard to write, the
positioning is usually the thing that's actually unresolved.

## The messaging hierarchy

A page works when each layer answers the question the previous one raises:

```
Primary message      — what this is and why it matters
      ↓
Value proposition    — the specific value, for a specific reader
      ↓
Key benefits         — the two to four things that value breaks into
      ↓
How it works         — enough mechanism to make it believable
      ↓
Features             — the capabilities behind the benefits
      ↓
Proof                — why believe any of it
      ↓
Objections           — what's stopping them
      ↓
CTA                  — the next step
```

Don't force every page through every layer. A feature page for existing users
can skip category-setting entirely; a pricing page is mostly objections and
CTA. Choose the smallest structure that does the job — every section a reader
scrolls past dilutes the ones that mattered.

The common failure is a page that repeats layer one four times in different
words. If two sections answer the same question, one of them is filler.

## The hero

The hero has one job: a reader who reads nothing else should still know what
this is and whether it's for them.

### Headline

Communicate the central value fast. The strongest headlines usually contain
some combination of **what it does**, **who it's for**, and **why it matters** —
not necessarily all three, and not mechanically.

Weak, because they'd fit any product:

```
The Future of Everything
Next Generation AI Platform
Revolutionizing Your Workflow
Seamless collaboration, reimagined
```

These aren't bad because they're ambitious. They're bad because they're
portable — paste them on a competitor's page and nothing breaks.

Stronger, because they only fit one product:

```
Ship your Postgres schema changes without downtime
Design systems that stay in sync with your code
Review your team's pull requests from the terminal
```

Two tests:

1. **The portability test** — could a competitor in a different category use
   this unchanged? If yes, it isn't about this product.
2. **The stranger test** — would someone who's never heard of this product
   know what it does after reading only the headline and subhead? If not, the
   hero has failed regardless of how good it sounds.

A short evocative headline can work *when the subhead does the explaining*.
"Databases, branched." is fine if the line under it says what that means.
Judge the pair, not the line.

### Supporting text

One or two sentences that **extend** the headline rather than restate it. If
the subhead is the headline with more words, delete it and write the thing the
reader actually needs next — usually the mechanism, the audience, or the
concrete outcome.

### CTA

Name the next action. Match it to what actually happens when the reader
clicks, and to where they are in deciding:

```
Start building        — the product is self-serve and free to start
Try it free           — there's a genuine free tier or trial
Create your workspace — signup leads directly into that
Read the docs         — developer audience that evaluates by reading
Book a demo           — sales-led, and the reader can't self-serve
```

**Never promise an action the product doesn't support.** "Start free" on a
product with no free tier is the fastest way to lose the trust the rest of the
page built. Check the actual flow before writing the button.

A secondary CTA is useful when two audiences arrive with different readiness —
typically "start now" plus "see how it works". Two CTAs of equal weight
competing for the same reader is worse than one.

## Feature messaging

Keep three things distinct, and include the ones the reader needs:

**Feature** — what the product does. *Real-time collaboration.*

**Benefit** — why that capability matters. *Multiple people can work on the
same thing without manually reconciling changes.*

**Outcome** — what the user can now accomplish. *A review that used to take a
day of back-and-forth happens in one sitting.*

A page of pure features asks the reader to do the translation themselves, and
most won't bother. A page of pure outcomes sounds like it's hiding something,
and technical readers distrust it immediately. The mix depends on the
audience: the more technical and the further along in evaluation, the more the
feature itself is the useful information.

When naming a feature: prefer a name that describes what it does over one
that's clever, keep it consistent with the product's existing vocabulary, and
check whether the concept already has a name in the codebase before inventing
a second one.

## Page structure

A flexible framework, not a checklist:

1. **Hero** — what this is, who for, next step
2. **Problem** — the situation the reader recognises
3. **Product value** — the answer to that problem
4. **Key benefits** — two to four, each concrete
5. **How it works** — enough mechanism to be believable
6. **Feature highlights** — the capabilities that matter most
7. **Use cases** — the reader finds themselves here
8. **Proof** — evidence, only if it exists
9. **Objections / FAQ** — what's holding them back
10. **CTA** — the same action as the hero, now earned

Choose the smallest set that communicates the product. A focused four-section
page beats a complete ten-section one that nobody scrolls.

Order by what the reader needs next, not by what the team finds interesting.
Teams consistently want to talk about mechanism earlier than readers want to
hear it.

## Proof and objections

Proof is the section most likely to tempt invention. **Only include proof that
exists.** If there are no customers, no logos, no metrics and no testimonials,
the honest options are to leave the section out, or to substitute proof of a
different kind that's actually true: an open-source repository, public
documentation, a live demo, a technical explanation detailed enough to
demonstrate competence, or a transparent changelog.

Where the team plausibly has proof you can't see, ask for it rather than
drafting a placeholder that reads as real.

Objections are worth taking seriously in copy because the reader already has
them. Common ones: migration effort, lock-in, pricing at scale, security and
compliance posture, team adoption, what happens when it breaks, and whether
the project will still exist in two years. Answer the ones this product
actually faces — and where the honest answer is weak, that's a product
finding, not a wording problem.

## Competitive positioning

Structure it only from evidence the user provides or that verified research
produced.

Useful axes: capabilities, workflow and developer experience, target user,
pricing model, integrations, operational burden, lock-in, maturity.

Rules:

- **Never invent a competitor weakness, price, limitation or missing feature.**
  Competitor claims are checkable, and a wrong one is publicly embarrassing.
- Prefer positioning by *difference* over positioning by *deficiency* — "built
  for X" travels better than "unlike Y, we…", ages better, and doesn't date
  when the competitor ships the missing feature next quarter.
- If competitor facts are needed and unavailable, recommend the Researcher
  skill and stop. Don't fill the gap with recall.

## Offering variations

Give alternatives when the choice is strategic, and say what each one trades:

```
### Direct
What it is, plainly. Widest comprehension, least distinctive.

### Benefit-led
The outcome first. Strongest for readers who don't yet know they have
the problem.

### Technical
The mechanism first. Strongest for an evaluating engineer; loses a
non-technical buyer.
```

Two or three genuinely different options with a recommendation beats ten
rewordings. If you can't articulate what distinguishes two options, they're
the same option.
