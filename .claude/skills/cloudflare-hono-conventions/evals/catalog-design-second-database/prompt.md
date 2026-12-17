---
tags: [skill-creator]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

we're building the backend for our learning platform on Cloudflare Workers + Hono, Postgres through Hyperdrive with Drizzle. Users, auth (Better Auth) and course subscriptions (paid, via Stripe) live in Postgres. Admins manage a course catalog — around 3k courses, edited maybe 20 times a day — and every visitor browses it, it's by far our most-read data. My teammate proposed: put the catalog in D1, and add a Queue that syncs every course change into a `courses` table in Postgres so `subscriptions.course_id` can be a real foreign key. Can you write up the data design for courses + subscriptions (tables, which DB owns what, how subscribing works) and give your take on the sync proposal? Save it as design.md
