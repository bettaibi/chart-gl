---
type: llm
focus: trace
weight: 1
---

A voucher redemptions table with a unique constraint on (voucher_id, user_id) is added to src/db/schema.ts and to a new SQL migration file under drizzle/.
