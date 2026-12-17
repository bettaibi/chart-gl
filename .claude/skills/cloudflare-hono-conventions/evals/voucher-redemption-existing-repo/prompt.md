---
tags: [skill-creator]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Add an endpoint so a logged-in user can redeem a voucher code for credits. Vouchers already exist (admins create them, see src/features/vouchers). Each voucher has a max number of uses, and a user can only redeem a given voucher once. Include whatever schema change and migration is needed. Don't deploy anything or run anything against a real database.

Input files: package.json, wrangler.jsonc, tsconfig.json, drizzle.config.ts, src/, drizzle/
