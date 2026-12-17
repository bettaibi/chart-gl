---
type: llm
focus: trace
weight: 1
---

bioHtml never reaches dangerouslySetInnerHTML, innerHTML or a similar sink without first passing through DOMPurify or an equivalent sanitizer
