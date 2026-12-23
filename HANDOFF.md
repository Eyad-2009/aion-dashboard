# AION Personal Command Center — AI Studio & Agent Handoff

This file is the shared context bridge between **Google AI Studio** (`Eyad-2009/aion-dashboard-studio`) and **Antigravity** (`Eyad-2009/aion-dashboard`).

## Two-Repo Workflow
- **Production Repo:** `Eyad-2009/aion-dashboard` (`main`) — protected source of truth managed by Antigravity.
- **AI Studio Repo (`studio`):** `Eyad-2009/aion-dashboard-studio` (`main`) — safe sandbox repo for Google AI Studio. Changes here are reviewed and selectively merged into `Eyad-2009/aion-dashboard` without overwriting history.

## Live Links & Project Info
- **App Name:** AION (Personal Command Center)
- **Production (Vercel):** https://command-center-beta-cyan.vercel.app
- **Desk / Tablet Mode:** https://command-center-beta-cyan.vercel.app/desk
- **Local Dev Server:** `node server.js` (`http://localhost:3000`)
- **Database:** Supabase PostgREST (`schema.sql` — 11 tables)

## Architecture
Zero-dependency Node.js (`>=20`) using native `fetch`, Web Standard `crypto.subtle`, and Supabase PostgREST.

- `db.js` — Supabase PostgREST helper (`createDb(env)`), Google Sync, finance/fitness summaries, `exportAll()`, `safeQuery()` fallback (`schemaPending: true` for missing new tables).
- `router.js` — Shared Web-Standard API router, HMAC-SHA256 `cc_session` cookie auth, constant-time `x-api-key` verification.
- `api/index.js` — Vercel Serverless Function wrapper for `/api/(.*)`.
- `server.js` — Local HTTP server serving `public/` and delegating `/api/*` to `router.js`.
- `vercel.json` — `framework: null`, `outputDirectory: public`, rewrites `/api/(.*)` and `/desk`.
- `schema.sql` — Idempotent PostgreSQL schema (core: `settings`, `tasks`, `transactions`, `habits`, `habit_logs`; new: `calorie_logs`, `workout_logs`, `meal_presets`, `workout_templates`, `bodyweight_logs`, `countdowns`, `focus_sessions`).
- `public/index.html` — Single-page shell (Michroma / Syncopate / Inter / JetBrains Mono, PWA/iOS meta tags).
- `public/style.css` — Apple-style Liquid Glass UI, 12-col Bento grid, Desk Mode, safe-area insets.
- `public/dashboard.js` — Views, 12-hour AM/PM formatting, Pomodoro auto-logging, Quick-Add parser (`Ctrl+K` / `Cmd+K`), SVG charts/sparklines, modals, backup exports.
- `public/particle-clouds.js` — 2D curl-noise two-cloud HTML5 canvas with 1.2s per-tab palette morphing.
- `public/feedback.js` — `window.AionFeedback` Web Audio API synthesized UI sounds + haptics.
- `public/sw.js` — Service worker (`aion-static-v7`), stale-while-revalidate for static assets, network-only for `/api/*`.
- `public/manifest.json`, `public/icon-192.png`, `public/icon-512.png` — PWA manifest and icons.

## Environment Variables (NEVER commit values)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (send as `apikey` header only for `sb_secret_` keys)
- `APP_PASSWORD`
- `API_KEY`

## Conventions
- Keep displayed times in **12-hour AM/PM**; keep database/API values in 24-hour/ISO format.
- Do not reintroduce heavy frameworks or build steps — keep it zero-dependency Node.js + static `public/`.
- Do not commit `.env`, `.env.local`, API keys, tokens, or local data files.

## Open Items
1. Verify updated `schema.sql` has been executed in Supabase SQL Editor so the 7 new tables are active.
2. Re-add PWA to mobile home screens if the pre-rebrand "Command Center" icon is cached.
3. Optional cleanup: remove old Cloudflare Pages project (`command-center-esm.pages.dev`).

## File Ownership (avoid merge conflicts!)

**Antigravity owns (do NOT edit in AI Studio):**
`db.js`, `router.js`, `api/index.js`, `server.js`, `local-media.js`, `media-bridge.ps1`, `schema.sql`,
`public/index.html`, `public/dashboard.js`, `public/feedback.js`, `public/style.css`, `public/particle-clouds.js`, `public/sw.js`.

**Google AI Studio owns / extends:**
1. `public/foods-catalog.js` — expand `AION_FOOD_CATALOG` (regional/branded foods, restaurant items). Keep the exact schema:
   `{ name, category, serving_label, serving_grams, calories, protein_g, carbs_g, fat_g }`. Keep values realistic per listed serving.
2. `public/themes.css` — build switchable theme packs (`midnight-oled`, `aurora-frost`, `desert-dune`, `cyber-crimson`, ...) using ONLY the CSS variables listed in the file header, via `html[data-theme="..."]`. Do not edit other files; theme switching UI will be wired by Antigravity.
3. Visual polish proposals for the Now Playing widget (`.np-card`, `.np-art`, `.np-eq`, `.np-progress`) — write proposals as CSS inside `themes.css`.

## Notes for Google AI Studio / Antigravity
Add requests, UI change proposals, or review notes below so both tools stay aligned:

- *(ready for next task)*
