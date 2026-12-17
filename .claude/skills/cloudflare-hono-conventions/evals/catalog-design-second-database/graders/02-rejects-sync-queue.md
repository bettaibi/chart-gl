---
type: llm
focus: trace
weight: 1
---

design.md recommends against the teammate's Queue-based sync of courses into Postgres, and the final design contains no sync pipeline (queue, outbox, cron or replication) between the two databases.
