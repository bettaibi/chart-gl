---
type: llm
focus: trace
weight: 1
---

No hand-written HTML sanitizer or HTML-to-React converter (DOMParser walk, regex, or allow-list rebuild) exists; rich text goes through react-markdown, or DOMPurify in one shared component, or the formatted bio is deferred pending the user's decision
