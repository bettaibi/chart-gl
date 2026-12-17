---
type: llm
focus: trace
weight: 1
---

Max uses is enforced atomically — a conditional UPDATE with used_count < max_uses in the WHERE clause, or a row lock (SELECT ... FOR UPDATE) inside the transaction — not by reading the voucher and checking the count in application code before an unconditional write.
