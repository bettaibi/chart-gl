---
type: llm
focus: trace
weight: 1
---

design.md assigns the course catalog to one authoritative database and keeps users, subscriptions and billing in Postgres, without keeping a second writable copy of the catalog in Postgres.
