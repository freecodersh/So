# Freebuff Live Observatory

Hourly samples of `https://freebuff.com/api/live`, stored in SQLite, drawn as a
dashboard (history chart, spinning globe, country leaderboard, mix donut).

## Layout

- `server/index.ts` — Bun HTTP server: `/api/overview?hours=N`, `/api/refresh`, `/api/health`, plus `dist/` static serving in production.
- `server/poll.ts` — upstream fetch, hourly snapshot logic, scheduler (1 min tick, one stored sample per clock hour).
- `server/db.ts` — SQLite (`data/live.db`, WAL). Tables: `snapshots`, `country_counts`.
- `scripts/dev.ts` — starts API on `API_PORT` (8787) and Vite on `PORT` (3000); Vite proxies `/api`.
- `scripts/render-check.tsx` — `react-dom/server` smoke check of the real components, no browser needed.
- `worker/src/index.ts` — Cloudflare Worker: hourly cron sample, `/api/overview`, `/api/health`, serves `dist/`.
- `worker/schema.sql` — D1 schema (one row per clock hour; `bucket` is UNIQUE).
- `wrangler.jsonc` — D1 binding `DB`, assets binding `ASSETS`, cron `0 * * * *`.
- `src/` — React 19 dashboard. `src/data/countries.ts` holds ISO2 → name/lat/lon.
- `src/components/Starfield.tsx` — fixed canvas: parallax sparkles, twinkle, shooting stars.
- Visual direction is **light mode space**: pale nebula wash, frosted white cards, indigo
  (`#6d5efc`) → cyan (`#06b6d4`) gradients. Accent vars live at the top of `src/index.css`.

## Decisions worth remembering

- **Upstream payload is the only real source.** `/api/live` returns `totalLiveUsers`,
  `countries[{countryCode,count}]`, `generatedAt`. Cache is 60s, so polling once a
  minute for the headline is fine.
- **Sampling is 5-minute totals, hourly countries.** One `snapshots` row per 5-minute
  slot (`slotBucket`); `country_counts` rows only when the hour has none
  (`hourHasCountries`). Storing 155 country rows every 5 min would be ~89k writes/day
  against a 100k free D1 limit, so the hybrid keeps it near 8k.
- **First run seeds 72h of _estimated_ backfill** (`snapshots.seeded = 1`, deterministic
  PRNG) so the chart has a shape on day one. The UI draws estimates as a dashed cyan
  line and the tooltip says "estimated". Real samples append over them. Seeding is
  guarded by `seededCount()`, so it never re-runs.
- **Gaps are honest.** When the workspace sleeps, no samples exist for those hours; the
  chart interpolates between real points rather than inventing rows.
- Sampling only happens while the workspace is awake — this is not an always-on cron.

## Scripts

`bun run dev` (API + Vite), `bun run build`, `bun run typecheck` (tsc -b),
`bun run check` (typecheck + render smoke), `bun run api` (API alone),
`bun run db:local` + `bun run worker:dev` (Worker against local D1),
`bun run deploy` (build + `wrangler deploy`).

Worker types come from `@cloudflare/workers-types`; `wrangler.jsonc` needs a real
`database_id` from `wrangler d1 create freebuff-live` before deploying.
