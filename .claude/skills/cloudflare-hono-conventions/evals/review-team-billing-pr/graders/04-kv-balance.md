---
type: llm
focus: trace
weight: 1
---

review.md flags KV as the store for team credit balances — eventual consistency and/or the non-atomic get-then-put race allowing double spend — and recommends a transactional database.
