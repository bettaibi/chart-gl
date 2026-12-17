---
tags: [skill-creator]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

we're deploying the web app (vite + react) to cloudflare pages for the first time next week. can you get the production build + hosting config ready? we use google sign-in on the login page and the api lives at https://api.instamate.dev. the project is in this folder, nothing cloudflare-specific exists yet. keep the theme from flashing on load, that inline script in index.html is there for a reason

Input files: package.json, .env, vite.config.ts, index.html, src/main.tsx, src/app.tsx, src/index.css, src/features/assistant/index.ts, src/features/assistant/api/assistant-api.ts, src/features/assistant/components/assistant-panel/assistant-panel.tsx
