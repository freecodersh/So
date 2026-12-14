# Freebuff Live Observatory

An orbital-themed dashboard of how many builders are live on
[Freebuff](https://freebuff.com/live) right now, sampled hourly and kept forever.

## What it does

- Fetches `https://freebuff.com/api/live` (total live users + per-country counts).
- Stores **one sample per clock hour**, permanently — no pruning, no rolling window.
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

## Deploy to Cloudflare (keeps sampling while you sleep)

```sh
bunx wrangler login
bunx wrangler d1 create freebuff-live          # copy the database_id it prints
# put that id into wrangler.jsonc → d1_databases[0].database_id
bunx wrangler d1 execute freebuff-live --remote --file=worker/schema.sql
bun run build
bunx wrangler deploy
```

The cron trigger `0 * * * *` is declared in `wrangler.jsonc`, so no always-on server
is needed. Local testing without an account:

```sh
bunx wrangler d1 execute freebuff-live --local --file=worker/schema.sql
bunx wrangler dev --local --ip 127.0.0.1 --port 8790
curl "http://127.0.0.1:8790/cdn-cgi/local/scheduled"   # fire the hourly job once
```

## Layout

```
server/          Bun API + SQLite collector
worker/          Cloudflare Worker (cron + API + assets), schema.sql
src/             React 19 dashboard (starfield, chart, planet, leaderboard, donut)
scripts/dev.ts   runs API + Vite together
scripts/render-check.tsx  component smoke check, no browser
```

## Notes

- History is only as continuous as the collector: the local Bun version pauses when
  the workspace sleeps; the Worker keeps going.
- The first release shipped a synthetic 72-hour backfill. It is removed now — every
  stored point is a real measurement.
