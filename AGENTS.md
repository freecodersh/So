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
- `src/lib/theme.ts` — dark-by-default theme, persisted in localStorage, sets
  `data-theme` on `<html>`; every colour is a CSS variable in `src/index.css`.
- `.github/workflows/archive.yml` — daily `/api/export` backup into `archive/`
  (jsonl + gzip + meta), commits only when data changed. No secrets needed.
- Visual direction: **dark space by default** — deep navy, aurora nebula, glowing planet
  with orbit rings, cyan (`#7ff0ff`) → violet (`#b39cff`) → pink (`#ff8ec4`) accents.
  Light mode is a full variable override at the top of `src/index.css`.

## Decisions worth remembering

- **Upstream payload is the only real source.** `/api/live` returns `totalLiveUsers`,
  `countries[{countryCode,count}]`, `generatedAt`. Cache is 60s, so polling once a
  minute for the headline is fine.
- **Sampling is one row per 5-minute slot, countries stored as JSON.** The breakdown
  lives in `snapshots.countries_json`, not one row per country: a sample is 1 row +
  1 index = ~576 writes/day (0.6% of the 100k free allowance) instead of ~135k.
  `country_counts` survives only as a legacy fallback for pre-JSON rows — every read
  path (`latestCountries`, `countrySeries`, `/api/export`) tries JSON first.
- Sparklines use the last 288 individual samples, averaged down to 48 points — never
  hourly buckets, which collapsed a young archive into one invisible point.
- `Sparkline` strokes come from `--good`/`--bad`; a single sample renders as a dot.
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
