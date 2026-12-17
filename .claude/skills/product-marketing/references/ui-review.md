# Reviewing an existing interface

How to review a page or screen that already exists, and how to hand back
findings someone can act on.

## Contents

- [Look before you write](#look-before-you-write)
- [What to examine](#what-to-examine)
- [The three levels](#the-three-levels)
- [Judging severity](#judging-severity)
- [Writing the finding](#writing-the-finding)
- [Restraint](#restraint)

## Look before you write

Reviewing copy you haven't read is guessing. Find the actual source before
proposing a single word:

- The page or component itself — marketing pages, route components, layouts
- Strings living elsewhere: i18n or locale files, constants, a CMS, a config
- The states you can't see in the markup at a glance: loading, empty, error,
  success, disabled, permission-denied
- Validation messages and form copy, often defined in a schema rather than the
  component
- The feature spec under `docs/features/`, if one governs this screen

Two things this protects you from. First, proposing copy for a state that
doesn't exist, or missing a state that does. Second, recommending a change in
one file when the string is shared across six screens — which turns a
five-minute edit into a decision about all six.

Note where each string lives. "Change the label in
`src/features/projects/empty-state.tsx:14`" is actionable; "improve the empty
state" is a task someone still has to scope.

While you're there, read the surrounding screens. Consistency is judged across
the product, not within one file, and you can't spot a terminology conflict
from a single page.

## What to examine

Work through what the screen actually has:

**Marketing surfaces** — headline, subhead, section headings, body copy,
feature descriptions, CTAs, navigation labels, footer, meta title and
description.

**Product surfaces** — page and section titles, button labels, form labels and
helper text, validation messages, empty states, error states, success and
confirmation messages, loading text, tooltips, onboarding and first-run copy,
notifications, dialog copy including the confirm and cancel buttons,
navigation and menu items, table headers and column names, filter and sort
labels, permission and access messages.

For each, ask the same four questions:

1. Would a first-time user understand this?
2. Does it say the specific thing, or a generic version of it?
3. Is it consistent with how the rest of the product says it?
4. If something has gone wrong or is missing, does this help the user act?

## The three levels

Separate findings by what it would take to fix them. This is the single most
useful thing you do for the reader of the review, because the three levels go
to different people on different timelines.

**Level 1 — Copy.** The words are wrong. A frontend engineer can change a
string and ship it. Better headline, specific CTA, real empty state, clearer
label, error that enables recovery.

**Level 2 — Content hierarchy.** The words are fine; the order or prominence
isn't. The value proposition sits below three feature cards. Benefits arrive
after the technical detail. The primary CTA competes with two secondary ones.
The critical constraint appears after the field it constrains. Fixing this
means moving things, not rewriting them — usually a small frontend change,
sometimes a design conversation.

**Level 3 — UI / UX.** The interface can't carry the message as built. Needs a
contextual explanation that doesn't exist, a preview, progressive disclosure,
an onboarding step, a comparison, or the CTA somewhere else entirely. This is
a design and engineering task.

**Don't reach for level 3 when level 1 fixes it.** If "Create Workspace" is
confusing because a user doesn't know what a workspace does, a subtitle —
"Organize your projects, invite your team, and start building" — probably
solves it. Proposing an onboarding flow instead is an expensive answer to a
cheap problem, and it's how a copy review turns into a redesign nobody asked
for.

Keep the levels visually separate in the output. A team should be able to take
all of level 1 this afternoon without reading level 3.

## Judging severity

Prioritise by impact on the user's understanding or ability to act — not by
how much the wording bothers you.

**High** — the user can't understand what something does, can't recover from
an error, is actively misled, or the page fails to communicate the product at
all. Anything that blocks the primary action belongs here.

**Medium** — the user gets there, but with unnecessary friction: vague labels,
missed explanation at the moment it was needed, inconsistent terminology
across screens, empty states that waste the moment.

**Low** — real but minor. Slightly wordy copy, a weaker-than-possible
headline, small tone inconsistencies.

Don't inflate. A review where everything is High is a review nobody can
sequence. Most findings in a competent product are Medium and Low, and saying
so plainly makes the High ones credible.

**No numeric scores and no ratings.** Not "7/10", not "copy quality: B−". A
score invites argument about the number instead of attention to the findings.

## Writing the finding

Each one needs four things: what it says now, why that's a problem, what to
say instead, and why the replacement is better.

```
### Empty project list gives the user nothing to do

- **Current:** "No data"
- **Location:** `src/features/projects/project-list.tsx:42`
- **Problem:** This is the first screen a new user sees after signup. It
  doesn't explain what projects are for or offer a way to create one, so the
  user has to find the action elsewhere.
- **Suggested:**
  > **No projects yet**
  > Create your first project to start organizing your work.
  > [Create project]
- **Reason:** Names what's missing, says what projects are for, and puts the
  next action in the place the user is already looking.
- **Level:** 1 — copy, plus one button that may already exist in the header
```

The suggested replacement is the part that gets used, so write it as final
copy, not as a description of what the copy should do. "Make the empty state
more helpful" is not a deliverable.

Where a suggestion depends on something you couldn't verify — whether a free
tier exists, whether that button is already available, what the file size
limit actually is — say so in the finding rather than writing confident copy
on top of a guess.

## Restraint

**Don't rewrite what already works.** A review that touches every string
signals that you weren't reading, and buries the changes that mattered. If a
label is fine, leave it.

**Don't redesign the interface.** You may propose a UI change where copy
genuinely can't solve the problem, but the brief is communication, not layout.

**Don't impose a voice the product hasn't chosen.** Match the existing voice
unless the user asked you to define a new one, or unless the current voice is
itself the problem — in which case say that explicitly as one finding rather
than rewriting everything in your preferred register.

**Stay out of visual design** unless the implementation itself creates the
communication problem — text over an image at unreadable contrast, a critical
message in a dismissible toast, a CTA below the fold on every viewport.

**Note what's good, briefly.** Two or three genuine observations tell the team
what to preserve as they change other things. Keep them short and never let
them soften a High finding.
