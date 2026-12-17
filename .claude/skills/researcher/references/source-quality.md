# Source quality, versions, and comparison method

Read this when the research is comparative, security-sensitive, touches
pricing or licensing, or when sources disagree.

## Contents

- [The source hierarchy](#the-source-hierarchy)
- [What counts as having a source](#what-counts-as-having-a-source)
- [Pinning versions](#pinning-versions)
- [When sources conflict](#when-sources-conflict)
- [When documentation is missing or wrong](#when-documentation-is-missing-or-wrong)
- [Reading benchmarks](#reading-benchmarks)
- [Pricing and licensing](#pricing-and-licensing)
- [Security claims](#security-claims)
- [Comparing options without faking rigour](#comparing-options-without-faking-rigour)
- [Recognising your own bias](#recognising-your-own-bias)

## The source hierarchy

Roughly, most to least authoritative for technical facts:

1. **Official documentation and specifications** — the API reference, the RFC,
   the language spec. Authoritative for intent and contract.
2. **Changelogs, release notes, migration guides** — authoritative for what
   changed and when, which docs often obscure.
3. **The source code and its issue tracker** — authoritative for what actually
   happens, which occasionally differs from (1).
4. **Official blog posts, RFC discussions, maintainer statements** —
   authoritative for direction and rationale; sometimes aspirational.
5. **Reputable community write-ups, high-signal issues, Stack Overflow answers
   with maintainer involvement** — useful for real-world behaviour and
   gotchas. Label as community practice, never as documented behaviour.
6. **Aggregators, tutorials, listicles, AI-generated summaries** — treat as
   pointers to a primary source, not as evidence. Follow the link; cite what
   it links to.

Higher isn't always better. Official docs describe intent; the issue tracker
describes reality. When a question is "does this actually work in production",
level 3 and 5 often beat level 1.

## What counts as having a source

A source is a document you opened in this session and read the relevant part
of. Not a URL you constructed because it looked like the right pattern, not a
page you remember existing, not a citation you inferred from a search snippet.

Fetch failed? Then you don't have it. Either find another route to the fact, or
label the claim **Unverified** and say what would confirm it. A citation that
doesn't support what it's attached to is worse than no citation, because it
survives review.

Recall is fine for stable, widely-known background — how TCP works, what a
B-tree is. It is not fine for version numbers, API signatures, quotas, prices,
or anything that could have changed since training. Those get verified or
labelled.

## Pinning versions

Most research goes stale through versions, so tie facts to them:

- "as of v4.2, released 2026-03" rather than "in recent versions"
- "the project is on 18.2 per `package.json`" rather than "the project uses an
  older version"
- "changed in 3.0; the 2.x behaviour was X" when the difference matters

Check what the project actually runs before reporting what the latest release
does. Research about v5 is not useful to a codebase pinned to v3 unless the
question is whether to upgrade — and if it is, the migration path is part of
the answer.

Watch for documentation sites that default to the latest version. If the
project is on an older line, find that line's docs; the URL usually has a
version segment you can change.

## When sources conflict

Don't average them and don't silently pick the convenient one. Work out *why*
they disagree — the reason is usually the finding:

- **Different versions.** The most common cause. Date both claims.
- **Docs vs. behaviour.** The docs describe intent, an issue thread describes a
  bug. Both are true; report both.
- **Deprecated guidance.** An old official post recommends what the current
  docs discourage. Note the shift and its date.
- **Genuine disagreement about practice.** Two credible sources recommend
  opposite approaches. That's a real trade-off, not a resolvable fact — report
  both positions with their reasoning.

Write it up as a conflict: what each source says, when each was written, which
applies to this project's version, and what would settle it.

## When documentation is missing or wrong

Common enough to plan for:

- **Check the source.** For open source, the implementation is definitive.
- **Check the tests.** A library's test suite documents the intended contract
  precisely, including edge cases the prose skips.
- **Check the types.** A `.d.ts` or type stub reveals the real signature when
  the prose is vague.
- **Check the issue tracker.** "Docs say X but it does Y" is usually already
  filed.

If the answer requires running something, say so rather than inferring: "the
docs don't specify the behaviour on duplicate keys; a five-minute spike against
v4.2 would settle it." Naming the experiment is a legitimate deliverable.

## Reading benchmarks

A benchmark without methodology is an advertisement. Before citing one, record:

- What versions were tested
- What hardware, and in what environment
- What the workload was, and whether it resembles this project's
- Who ran it, and what they were selling
- Whether the comparison was tuned fairly, or default-config on one side and
  tuned on the other

Vendor benchmarks are not worthless, but they are chosen. Cite them as "the
vendor reports", note the conditions, and prefer independent runs where they
exist.

Most of the time, the honest finding is "published figures span an order of
magnitude depending on configuration; a test against our workload is the only
way to know." Say that instead of picking a number.

## Pricing and licensing

Both change, and both cause damage late.

**Pricing:** record the date you checked, the tier, the region if it varies,
and — most importantly — what the cost looks like at *this project's* expected
scale, not at the headline tier. Watch for egress, per-seat pricing, and the
free tier's actual limits. Never cite a price from memory.

**Licensing:** check the licence file in the repository, not a summary. Watch
for:

- Relicensing to a source-available licence (BSL, SSPL, Elastic) and which
  version the change took effect in — an older version may still be Apache 2.0
- Copyleft reaching further than expected (AGPL over a network boundary)
- Different licences for core, plugins, and enterprise features
- Commercial-use thresholds tied to revenue or headcount

You are not giving legal advice. State the licence, the version it applies to,
and the clause that matters, and flag when a lawyer should look.

## Security claims

Hold these to the strictest standard, because they're the ones people act on
without checking.

- Name CVEs with their identifier and the affected version range, from the
  advisory rather than a summary.
- Distinguish "no known vulnerabilities" from "audited" from "designed for
  this threat model". They are very different assurances.
- Check whether a security property is default-on or requires configuration —
  an option nobody enables provides nothing.
- Note the maintenance signal: when was the last release, how quickly are
  advisories addressed, is there a disclosure policy.
- Be explicit when you're assessing rather than reporting. "The library does
  not appear to validate redirect URIs, based on reading `auth.ts`" is
  analysis, and should be verified before anyone relies on it.

Never assert that something is secure. Report what it does, what the source
claims, and what you could not confirm.

## Comparing options without faking rigour

Comparison is where research most often oversteps, by converting a judgement
into a number and then presenting the number as the finding.

**Do:**

- Pick the dimensions this decision actually turns on — usually three to six.
- Fill the cells with evidence: figures, quotes, documented limits, "not
  supported".
- Leave a cell as "not investigated" when it wasn't, rather than guessing.
- State the conditions: *A if you need X and can accept Y; B if Z matters more.*
- Name what each option costs to reverse. Reversibility is often the deciding
  factor and rarely appears in comparisons.

**Don't:**

- Score out of ten, star-rate, or weight-and-total. The weights *are* the
  decision; burying them in arithmetic hides the only part the team should be
  arguing about.
- Compare a tool's marketing page against another's known limitations. Use
  equivalent source quality on both sides.
- Present three options when one is obviously unviable, to make the middle look
  reasonable.
- Conclude "it depends" without saying *on what*. That's the useful half.

## Recognising your own bias

Two failure modes worth watching for in your own output:

**Recency and popularity.** The most-discussed option is not the most suitable
one, and a technology's momentum in blog posts is not evidence about its fit
here. Weight the project's constraints above the ecosystem's enthusiasm.

**Conclusion-first research.** If you formed a view in the first two minutes
and everything since has supported it, go looking specifically for the
strongest case against. If you can't find one, say so — that's a real finding.
If you can, it belongs in the document.
