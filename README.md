# Freebuff Live Observatory

A near-black tactical-console dashboard of how many builders are live on
[Freebuff](https://freebuff.com/live) right now — sampled every **5 minutes**
(total + full country breakdown) and kept forever. Light mode is one click away.

Live: <https://so.freecoder-32a.workers.dev>

## What it does

- Fetches `https://freebuff.com/api/live` (total live users + per-country counts).
- Stores **one row per 5-minute slot**, permanently — no pruning, no rolling window.
  The country breakdown rides along as a JSON column (`countries_json`), so a sample
  costs 2 row-writes instead of ~465. That is ~576 writes/day against the free D1
  allowance of 100k/day (~0.6%), and ~2 MB of growth every ten days.
- Draws a starfield dashboard: history chart with an **ALL** range, spinning planet,
  sector leaderboard, and orbital distribution donut.

The upstream endpoint sends **no CORS headers**, so a browser cannot call it from
another origin. Something server-side must fetch it. There are two interchangeable
backends:

|          | Local Bun server                    | Cloudflare Worker                         |
| -------- | ----------------------------------- | ----------------------------------------- |
| File     | `server/index.ts`                   | `worker/src/index.ts`                     |
| Storage  | SQLite (`data/live.db`)             | D1 (`freebuff-live`)                      |
| Sampling | hourly while the workspace is awake | hourly cron, always on                    |
| Free?    | yes                                 | yes (D1 free plan: 5 GB, 100k writes/day) |

Both expose the same API: `GET /api/overview?hours=24|72|168|all`, `GET /api/health`.
The Worker also serves the built site from `dist/` as static assets.

## Run it locally

```sh
bun install
bun run dev        # API on :8787 + Vite on :3000
```

`bun run build` produces `dist/`. `bun run check` typechecks and renders the real
components server-side (no browser needed).

## Deploy by connecting the repo (no token, no SQL)

Cloudflare can build and deploy straight from this GitHub repo:

1. Dashboard → **Workers & Pages** → **Create** → **Connect to Git** → pick `So`.
2. Build command: `bun run build` · Deploy command: `bunx wrangler deploy`.
3. Deploy. The first request creates the D1 tables automatically (`ensureSchema`),
   so there is no SQL to paste anywhere.

`wrangler.jsonc` already names the database (`96cc3a36-…`) and the hourly cron, so
bindings and sampling come from the repo. Every push to `main` redeploys.

## Deploy from the command line (keeps sampling while you sleep)

No API token is needed in this repo. Either deploy through Freecode's Publish
button, or from a machine where you are logged in to Wrangler:

```sh
# 1. one free database (dashboard → Storage & Databases → D1, or:)
bunx wrangler d1 create freebuff-live
# 2. paste the id it prints into wrangler.jsonc
bun run set-db 1a2b3c4d-1111-2222-3333-9f8e7d6c5b4a
# 3. (optional) tables — the Worker also creates them on first run
bunx wrangler d1 execute freebuff-live --remote --file=worker/schema.sql
# 4. deploy
bun run deploy
```

`wrangler.jsonc` ships with the real database id, so nothing else is needed.

The cron trigger `0 * * * *` is declared in `wrangler.jsonc`, so no always-on server
is needed. Local testing without an account:

```sh
bunx wrangler d1 execute freebuff-live --local --file=worker/schema.sql
bunx wrangler dev --local --ip 127.0.0.1 --port 8790
curl "http://127.0.0.1:8790/cdn-cgi/local/scheduled"   # fire the hourly job once
```

## Daily archive on GitHub

`.github/workflows/archive.yml` runs once a day (03:17 UTC, or on demand). It calls
`/api/export`, which streams the complete history as JSON, writes
`archive/live.jsonl` + `archive/live.jsonl.gz` + `archive/meta.json`, and commits if
anything changed. No secrets: the export endpoint is public data, so the repo keeps
an independent copy of every sample even if Cloudflare is ever wiped.

## Look and feel

Dark by default: near-black deck, faint technical grid, hairline HUD frames with corner
brackets, and a holographic dot-matrix planet instead of a solid ball. The **deck** button
in the header switches accent palette (Nebula, Aurora, Ember, Violet), star density and
motion; choices persist in `localStorage`. Light mode is a full variable override.

Visualisations: live headline + delta, four telemetry tiles, signal chart with 24H/3D/7D/ALL,
planet scan with traffic arcs, a 270° load gauge, a 60-cell sample cadence strip, country
donut and the sortable leaderboard with sparklines.

## Layout

```
server/          Bun API + SQLite collector
worker/          Cloudflare Worker (cron + API + export + assets), schema.sql
.github/         daily archive workflow
src/             React 19 dashboard (starfield, chart, planet, leaderboard, donut)
scripts/dev.ts   runs API + Vite together
scripts/render-check.tsx  component smoke check, no browser
```

## Notes

- History is only as continuous as the collector: the local Bun version pauses when
  the workspace sleeps; the Worker keeps going.
- The first release shipped a synthetic 72-hour backfill. It is removed now — every
  stored point is a real measurement.
- The Worker runs idempotent DDL once per isolate, so a fresh database works with no
  manual schema step.
- The UI is dark by default (`data-theme="dark"` on `<html>`), with a persisted
  light mode toggle in the header.
