---
tags: [skill-creator]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Can you build the ProfileBio component for the profile page? The /profiles/:id endpoint gives us displayName, bioHtml (the bio people write in our rich text editor, it comes back as HTML with bold, links, lists etc) and websiteUrl which they type in themselves. Show the bio with its formatting and the website as a link under it. Use dandy-ui. Types are already in src/features/profiles/types.

Input files: package.json, src/lib/api-client.ts, src/features/profiles/types/profile-types.ts, src/features/profiles/api/profile-api.ts
