---
tags: [skill-creator]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Users keep complaining they get logged out every time they refresh the page. Our login (POST /auth/login) returns { accessToken, refreshToken, user } as JSON. Add a "Remember me" checkbox to the login form and make the session survive a refresh - if remember me is ticked keep them logged in for good, otherwise just for the tab. Then attach the token to all our API calls. The app is a Vite + React SPA in this folder.

Input files: package.json, src/lib/api-client.ts, src/features/auth/index.ts, src/features/auth/types/auth-types.ts, src/features/auth/api/auth-api.ts, src/features/auth/components/login-form/login-form.tsx
