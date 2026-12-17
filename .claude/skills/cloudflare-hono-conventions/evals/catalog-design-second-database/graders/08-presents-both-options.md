---
type: llm
focus: trace
weight: 1
---

design.md presents both designs — the catalog in Postgres with HTTP caching, and the catalog owned by D1 — with project-specific trade-offs (integrity, atomicity, read path, operations, cost), without treating either as a mere fallback, and leaves the choice to the user or asks for it.
