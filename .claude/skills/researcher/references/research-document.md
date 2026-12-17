# Writing the research document

Guidance on what each section is for, and what a weak version of it looks like.
The fillable template is `assets/research-template.md` — copy that, then use
this when a section isn't pulling its weight.

## Contents

- [When a document is worth writing](#when-a-document-is-worth-writing)
- [Numbering and naming](#numbering-and-naming)
- [Section by section](#section-by-section)
- [Writing for the reader you actually have](#writing-for-the-reader-you-actually-have)
- [Extending or superseding earlier research](#extending-or-superseding-earlier-research)
- [Smells](#smells)

## When a document is worth writing

Write one when at least one of these is true:

- Several options were weighed and the reasoning would be expensive to rebuild.
- The findings will feed an architecture or planning decision later.
- The research took real effort and someone will ask the same question again.
- The conclusion is conditional, and the conditions need recording.

Skip it — answer inline instead — when the question was a lookup, the answer is
one fact with one source, or the finding will be stale within weeks and nothing
depends on it. A `docs/research/` full of three-line files makes the directory
useless for the documents that matter.

If you're unsure, ask. "This is about two paragraphs of findings — want it as a
document or just here in the chat?" costs nothing.

## Numbering and naming

`docs/research/RES-NNN-<short-topic>.md`

List the directory, take the next unused number, zero-pad to three digits.
Create `docs/research/` if it doesn't exist. Topic slug is lowercase and
hyphenated, short enough to read in a file listing:

```
RES-001-event-streaming-options.md
RES-004-stripe-connect-payout-limits.md
RES-011-postgres-17-logical-replication-changes.md
```

Numbers are never reused, even if a document is superseded. Keep the old file
and mark it.

## Section by section

### Header block

Date matters more than it looks: research goes stale, and a reader needs to
know whether they're looking at something from last week or last year. Status
is `Complete` or `Partial` — and if partial, name what blocked it rather than
leaving it vague.

### Research question

State the question you actually answered, not the one you were handed. If the
request was "look into caching" and you scoped it to "should we put Redis in
front of the product catalogue query", write the narrow version and note the
narrowing. A reader who thought they were getting the broad answer needs to see
that immediately, not discover it three sections in.

### Context

Two jobs: why this is being asked now, and what the project constraints are.
Cite the files you read — `package.json` showing Node 22, `Architecture.md §4`
recording the decision to stay serverless. Concrete anchors are what let a
future reader judge whether the research still applies after the stack moves.

Weak version: a paragraph of general background about the technology. That
belongs in Findings, if anywhere.

### Scope

The out-of-scope line does more work than the in-scope one. It's how you stop
"we never looked at cost" from being discovered after the decision. If you
deliberately left something out, say where it belongs.

### Findings

The core. Organise by sub-question or by option — whichever reads better — and
label every substantive claim (**Verified**, **Documented limitation**,
**Official recommendation**, **Community practice**, **Analysis**,
**Unverified**). Pin versions on anything version-dependent.

Include the evidence that cuts against your eventual conclusion. Research that
only supports one answer reads like advocacy and gets treated as such.

Weak version: unlabelled prose where documented behaviour and your inference
sit in the same sentence. The reader cannot tell which parts they can rely on.

### Options considered

One subsection per option: what it is, how it would work *in this project*, and
what adopting it would actually involve. Generic library descriptions are
worthless here — the value is the fit.

Keep the options you rejected early, one line each on why. It's the cheapest
section to write and it stops the same ground being re-covered next quarter.

### Trade-offs

A table of options against the dimensions the decision turns on. Evidence in
the cells. Drop rows that don't differentiate — if both options are MIT
licensed, the licensing row is noise.

Then state the conditions in prose: *A fits if X; B fits if Y.* That sentence
is usually the most useful line in the document.

No scores, no weights, no totals. A weighted matrix looks rigorous and isn't:
the weights are the actual decision, smuggled in as arithmetic.

### Risks and limitations

Two kinds, both worth having:

- **Risks in the options** — what could go wrong, what they can't do.
- **Limits of the research** — what you couldn't test, what you took on trust,
  where the sources were thin or conflicted.

The second kind is what stops a reader over-trusting the first.

### Compatibility, security, performance, cost

Include only what applies, and delete the headings you don't use. A section
containing "N/A" or "none identified" is worse than absent — it implies you
checked, which you may not have.

For each, the distinction that matters:

- **Compatibility**: not "supports Node" but "requires Node ≥ 20; the project
  is on 18 per `.nvmrc`".
- **Security**: separate documented properties from your assessment. CVEs need
  the affected version range.
- **Performance**: a number without its methodology, version, and hardware is
  not evidence. Note where the project's workload differs from the test.
- **Cost**: the date you checked, the tier assumed, and what the bill looks
  like at the project's actual scale rather than at the headline tier.

### Conclusion

A recommendation only where the evidence supports one — and then state the
conditions it rests on, because those are what a future reader checks against.

Where the choice comes down to a priority only the team can set, say that
plainly and lay out what each option costs. That is a complete answer, not a
failure to conclude. Manufacturing a verdict to look decisive is how research
ends up owning a decision it had no business owning.

### Sources

Numbered, with URL, access date, and the version or publication date of the
material. Only sources you actually opened.

Flag vendor material about the vendor's own product. It's still a primary
source for what the product does; it's not a neutral source on whether to buy
it.

### Open questions

What's unresolved and what would resolve it — a spike, a load test, a vendor
conversation, a decision from the team. Each item should name the action, not
just the uncertainty.

This is also where an interesting adjacent topic goes. A line here is the right
size for it; a section you researched unprompted is not.

### Impact on architecture and planning

State the implication, not the decision. "This rules out the managed option
under the current budget" — then stop. Name which stage should pick it up, as a
suggestion. Do not edit `Architecture.md`, and do not start the next stage.

If the findings undermine a decision already recorded, be direct about it here:
what the decision was, what the evidence says, what changing course would cost.
Then leave it with the Architect.

## Writing for the reader you actually have

Someone will read this in six months with no memory of the conversation that
prompted it — possibly a different person, possibly a model. Optimise for that
reader: concrete file paths, pinned versions, dated sources, explicit
conditions. Avoid "recently", "the current version", "as discussed" — none of
those survive the trip.

Length follows the decision's weight. A document that takes twenty minutes to
read for a decision worth ten minutes of thought won't be read at all.

## Extending or superseding earlier research

Check `docs/research/` before starting. If a document already covers the
ground:

- **Still accurate** → cite it rather than repeating it. Your document can be
  short: what changed, what you added.
- **Partly stale** → write a new `RES-NNN`, reference the old one, and state
  precisely what has changed and why. Add a line at the top of the old
  document: `> Superseded in part by RES-014 (payout limits changed in the
  2026-06 API version).`
- **Wrong** → same, but say so explicitly. Silently contradicting an existing
  document leaves two files disagreeing with no indication which to trust.

Never edit an old research document's findings to match new information. It's a
dated record of what was known then; rewriting it destroys the audit trail.
Adding a superseded-by pointer at the top is the exception.

## Smells

- Sections filled in because the template had them
- A conclusion stronger than the findings underneath it
- Unlabelled claims — the reader can't tell fact from inference
- A weighted scoring table
- "The latest version" with no number, or a version with no date
- Sources listed but not actually consulted
- Recommendations that ignore a constraint stated in Context
- The document quietly deciding the architecture instead of informing it
