# RES-NNN — <Short topic name>

| | |
|---|---|
| **Research ID** | RES-NNN |
| **Date** | YYYY-MM-DD |
| **Status** | Complete / Partial — blocked on <what> |
| **Requested by** | <who asked, or what stage prompted it> |
| **Related** | <RES-NNN, Architecture.md §X, feature spec, issue — or none> |

## Research question

<The question in one or two sentences, as precisely as you can state it. If the
original request was ambiguous and you narrowed it, say what you narrowed it to
and why.>

## Context

<Why this is being asked now, and what decision is waiting on it. Include the
relevant facts about the current project: stack, versions, constraints,
existing decisions the answer has to live with. Cite the files you read.>

## Scope

**In scope:** <what this document answers>

**Out of scope:** <what it deliberately does not answer, and where that belongs>

## Findings

<The substance. Organise by sub-question or by option — whatever makes it
readable. Label every substantive claim:>

- **[Verified]** <fact, with the source that states it>
- **[Documented limitation]** <constraint the source itself names>
- **[Official recommendation]** <what the maintainers advise>
- **[Community practice]** <what people commonly do, and how widely>
- **[Analysis]** <your inference from the evidence above>
- **[Unverified]** <what you could not confirm, what you tried, what would settle it>

<Pin versions on anything version-dependent: "as of v4.2 (released 2026-03)".>

## Options considered

### Option A — <name>

<What it is, how it would work here, and what adopting it would involve.>

### Option B — <name>

<Same.>

<Include options you rejected early, with one line on why — it stops the same
ground being covered again next quarter.>

## Trade-offs

| Dimension | Option A | Option B |
|---|---|---|
| Compatibility with current stack | | |
| Operational complexity | | |
| Performance | | |
| Cost | | |
| Lock-in | | |

<Keep only the rows the decision actually turns on. Put evidence in the cells,
not scores — no ratings out of ten, no weighted totals. State the conditions
that favour each option below the table.>

## Risks and limitations

<What could go wrong, what the options cannot do, and where the evidence is
thin. Include limitations of the research itself: what you could not test,
what you had to take on trust.>

## Compatibility considerations

<Versions, runtimes, platforms, existing dependencies, migration paths.
Anything in the current project this would conflict with.>

## Security considerations

<Only if relevant. Authentication and authorisation model, data handling,
known CVEs with versions affected, secret management, transport, audit
posture. Distinguish documented security properties from your assessment.>

## Performance considerations

<Only if relevant. Published figures with their source, version, and test
conditions — a benchmark without its methodology is not evidence. Note where
the project's actual workload differs from what was measured.>

## Cost and operational considerations

<Only if relevant. Pricing with the date checked and the tier assumed, licence
terms, what running this requires from the team day to day.>

## Conclusion

<A recommendation only where the evidence and the project's constraints support
one — state the conditions it rests on. Where it comes down to a priority only
the team can set, say that instead and lay out what each choice costs. Do not
manufacture a verdict to look decisive.>

## Sources

1. <Title> — <URL> — accessed YYYY-MM-DD — <version or date of the material>
2. ...

<Only sources you actually read. Note when a source is vendor material for a
product it's selling.>

## Open questions

- <What remains unresolved, and what would resolve it — a test, a spike, a
  vendor conversation, a decision from the team.>

## Impact on architecture and planning

<What this unblocks, what it rules in or out, which existing decision it
supports or undermines, and which stage should pick it up next. State the
implication; leave the decision to the Architect, the Product Planner, or the
user.>
