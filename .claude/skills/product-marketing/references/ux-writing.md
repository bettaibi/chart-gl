# UX writing

The words inside the product: buttons, empty states, errors, success,
onboarding, tone, terminology and accessibility.

## Contents

- [The general standard](#the-general-standard)
- [Buttons and labels](#buttons-and-labels)
- [Empty states](#empty-states)
- [Error messages](#error-messages)
- [Success and confirmation](#success-and-confirmation)
- [Onboarding](#onboarding)
- [Tone and voice](#tone-and-voice)
- [Technical audiences](#technical-audiences)
- [Terminology](#terminology)
- [Accessibility](#accessibility)

## The general standard

Interface copy is read by someone mid-task who doesn't want to read. Every
word costs attention they'd rather spend on what they came to do.

Judge it on: clarity, brevity, consistency, actionability, fit to the user's
context, and — where something has gone wrong — whether it enables recovery.

Two habits carry most of the quality:

**Name the specific thing.** "Item saved" is weaker than "Draft saved". The
product knows what the thing is; say it.

**Write for the moment.** The same information is worded differently in a
tooltip (brief, supplementary), an empty state (welcoming, instructive) and an
error (direct, corrective). Copy that ignores its moment reads as wrong even
when it's accurate.

## Buttons and labels

A button should name its action. The user should be able to predict what
happens without reading the surrounding paragraph.

Weak, when the real action is nameable:

```
Continue    Submit    Proceed    Go    OK
```

Better:

```
Create project     Save changes      Invite teammate
Upload sequence    Generate report   Delete workspace
```

Guidance:

- **Match the verb to the outcome.** "Save" and "Publish" are different
  promises; don't use one for the other.
- **Keep destructive actions explicit.** "Delete 3 projects" is safer than
  "Confirm", because it states what's about to be lost.
- **Mirror the trigger in the confirmation.** A "Delete workspace" button
  should open a dialog whose confirm button also says "Delete workspace", not
  "OK".
- **Match the product's existing conventions.** If the codebase consistently
  says "Remove", don't introduce "Delete" for the same operation in one place.
- `Continue` and `Next` are legitimate in a multi-step flow where the action
  genuinely is "go to the next step".

Labels and helper text: say what the field is for when it isn't obvious, put
constraints where the user needs them (before they hit the error, not after),
and don't restate the label in the placeholder.

## Empty states

An empty state is the first thing a new user sees in most features, so it's
onboarding disguised as an error. Wasting it on "No data" is a missed
opportunity at the exact moment the user is most receptive.

Cover three things:

1. **What's empty** — and ideally why
2. **Why it matters** — what this space is for
3. **What to do next** — a single clear action

```
No projects yet

Create your first project to start organizing your work.

[Create project]
```

Distinguish the three kinds, because they need different words:

- **First-use empty** — nothing exists yet. Instructive and encouraging;
  include the action.
- **Filtered empty** — results exist, but not for this filter or search.
  "No projects match 'archive'" plus a way to clear the filter. Never show
  first-use copy here; telling someone to create their first project when
  they have forty is disorienting.
- **Cleared empty** — the user emptied it deliberately, e.g. an inbox. Brief
  and positive is right; no call to action needed.

`No data` / `Nothing here` / `Empty` are acceptable only in dense interfaces
where a full empty state would be noise — a small table cell, a compact
sidebar panel.

## Error messages

An error message has one job: help the user get unstuck.

Three parts, as briefly as they can be said:

1. **What happened**, in the user's terms
2. **Why**, when the system actually knows
3. **What to do next**

```
We couldn't upload this file.

Make sure the file is under 10 MB and uses FASTA format, then try again.
```

versus:

```
Upload failed.
```

The second tells the user only that they've lost, not how to win.

Rules that matter:

- **Never invent a cause.** If the system doesn't know why it failed, don't
  guess in the copy — a wrong cause sends the user to fix the wrong thing.
  "Something went wrong on our end. Try again in a moment, and contact support
  if it keeps happening" is honest and still actionable.
- **Don't expose internals.** Stack traces, SQL, internal service names and
  raw status codes belong in logs. An error reference ID the user can quote to
  support is the right way to bridge that gap.
- **Don't blame the user.** "You entered an invalid email" → "That email
  address doesn't look right." Same information, no accusation.
- **Put validation errors where the problem is.** A field-level error next to
  the field beats a banner at the top of the form.
- **Match severity to reality.** Not every failed request deserves a red
  modal. An autosave retrying quietly needs no interruption at all.
- **Say what was preserved.** "Your draft is saved" inside a failure message
  removes most of the panic.

## Success and confirmation

Confirm only what the user can't already see. If a row visibly appears in a
list, a toast saying "Row added" is noise.

Confirm when: the result is off-screen, the action was destructive or
irreversible, something happens asynchronously, or the user needs a next step.

Name what happened and, where useful, what's next: "Invitation sent to
sam@example.com — they'll get an email with a join link."

## Onboarding

Onboarding should get the user to their first real outcome, not through a
tour. Communicate: what the product does, why they're here, what to do first,
what happens next, and what they'll have at the end.

- **Prefer progressive disclosure.** Explain a concept when the user first
  meets it, not all concepts up front. Nobody retains a five-screen tour.
- **Cut steps that don't earn themselves.** Every screen between signup and
  first value loses people. If a setting has a sensible default, default it
  and let them change it later.
- **Show the product, don't describe it.** A prefilled example a user can
  touch teaches faster than three sentences about what they could do.
- **Set expectations for anything slow.** If the first import takes ten
  minutes, say so before it starts.

## Tone and voice

Voice is constant; tone shifts with the moment. The same product is warm in an
empty state and plain in an error.

Dimensions to place the product on: professional ↔ casual, technical ↔
approachable, confident ↔ neutral, concise ↔ explanatory, friendly ↔ formal.

Don't impose a personality without product context. When the user hasn't
specified a voice, infer a practical default from the audience and category,
state it explicitly as a recommendation, and show it in a couple of examples
so they can react to something concrete rather than to adjectives.

Two consistent traps:

- **Humour in the wrong moment.** Playful copy in a billing failure or a data
  loss warning reads as indifference.
- **Personality substituting for information.** "Oops! Our hamsters dropped
  the ball 🐹" tells the user nothing about what to do.

Whatever the voice, keep the wording natural. Read it aloud — if nobody would
say it in conversation, rewrite it.

## Technical audiences

For developer-facing products, technical accuracy *is* the marketing. A
developer who spots a hand-wave stops reading.

**Do not strip technical terminology to sound more approachable.** Terms like
webhooks, OAuth, REST, GraphQL, Postgres, edge functions and WebSockets are
information to this audience, not jargon — removing them makes the copy less
useful and signals that the writer doesn't understand the product.

Sort the vocabulary three ways:

- **Already understood** — use it directly, no explanation
- **Needs a brief gloss** — product-specific or newer concepts, explained once
  at first use
- **Irrelevant to the decision** — internal implementation detail that doesn't
  change what the reader can do; cut it

The goal isn't to make technical products sound non-technical. It's to make
them *clear* — which for this audience usually means more specific, not less.

## Terminology

Inconsistent terminology is a comprehension tax paid on every screen. Users
can't tell whether *workspace* and *project* are two words for one thing or
two different things, so they hesitate.

Audit by collecting every user-facing term for each concept across the UI,
docs and marketing, then deciding:

| Situation | What to do |
|---|---|
| One concept, several names | Recommend one term, list every place to change |
| Several concepts, one name | Flag it — this is a product clarity problem, not just copy |
| Internal name leaking into the UI | Recommend a user-facing term |
| Industry-standard term the audience knows | Keep it; don't invent a friendlier synonym |

Before recommending a rename, **check the code for what the term actually
means.** If `workspace`, `project`, `organization` and `environment` are four
distinct domain concepts, preserving the distinction matters more than
reducing the vocabulary. Renaming a domain concept casually creates a mismatch
between the UI, the API, the docs and the team's own speech.

Present findings as a table — current term, recommendation, reason — so
someone can act on it without re-deriving your reasoning.

## Accessibility

Clear copy and accessible copy are mostly the same thing.

- **Link text should make sense alone.** Screen reader users navigate by
  pulling up a list of links; "click here" ×12 is useless. Write "read the
  deployment guide".
- **Buttons need accessible names**, especially icon-only ones. An icon button
  with no label is an unlabelled button.
- **Associate errors with their fields** so they're announced, not just
  coloured red.
- **Don't rely on colour, position or shape alone** to carry meaning — "the
  green button", "the field on the right", "the item marked with a star" all
  fail for someone who can't perceive that cue.
- **Label form fields properly**; a placeholder is not a label, and it
  disappears exactly when the user needs it.
- **Keep instructions before the thing they describe**, so they're encountered
  in order.
- **Write plainly.** Idioms, wordplay and cultural references are the first
  things to fail for non-native speakers and translation alike.

Never trade accessibility for a cleverer line. A headline that only works
visually isn't a headline for part of your audience.
