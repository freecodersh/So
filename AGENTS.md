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
- Visual direction: **Star Wars–style tactical console**. Near-black deck (`#03050b`),
  hairline HUD frames with corner brackets, technical grid + faint scanlines, hologram
  reticle behind the hero text (never over it). Light mode is the only full variable
  override in `src/index.css`.
- Four accent palettes on `<html data-accent>`: `nebula` (default), `aurora`, `ember`,
  `violet`. Each sets `--accent`, `--accent-2`, `--accent-3`, `--accent-rgb`. Canvas
  components read these via `getComputedStyle` and repaint on a MutationObserver, so
  palette changes reach the globe and the starfield too.
- `src/lib/prefs.ts` (`data-accent`, `data-stars`, `data-motion`, localStorage
  `freebuff-prefs`) + `ControlDeck.tsx` popover drive customisation.
- The planet is a **dot lattice**, not a solid sphere: 1,500 Fibonacci points, faint
  graticule, glowing country nodes and great-circle traffic arcs from the busiest
  visible node. No white fill, no text underneath.
- The globe canvas MUST stay square. `width:100%` + `max-height` used to squash the
  square drawing into a wide ellipse on landscape cards; the box is now
  `width: min(100%, 368px); aspect-ratio: 1/1` and `resize()` takes the smaller side.
  All artwork is sized off `R = size * 0.325` so the ring (×1.34, ×1.1 bands, glow)
  fits inside the square with ~14px margins.
- Globe visuals are deliberately colourful: iridescent dot hues (teal/green at the
  equator through cyan/violet to magenta at the poles, precomputed in `DOTS`),
  drifting magenta/violet/teal/gold nebula pockets inside the body, a rainbow tilted
  ring with three orbiting satellites, twinkling tinted stars, a gold-rose light side
  and nodes coloured with `BAND_COLORS` so the globe matches the stacked chart bands
  and chips. Light theme gets a pale planet with deepened dots and rim, not a black
  disc on a pastel page.
- `SpaceBackdrop.tsx` layers real NASA/ESA imagery (`public/space/*.webp|jpg`, ~87–288 kB,
  1800px wide, brightened slightly rather than pre-darkened) under an EDGE-ONLY vignette:
  clear through the middle, dark at the frame edges, so the nebulae actually read while
  panels carry their own opaque backgrounds for text contrast. Chosen from the deck
  (off/cliffs/helix/jet/tidal), stored as `freebuff-backdrop`, credit shown bottom-right.
  Sources: Webb Carina "Cosmic Cliffs", GALEX Helix Nebula, JPL black-hole jet and tidal
  disruption artist concepts — public NASA imagery, attributed on screen.
- `.hero-main` is a "window onto the deep field": a left-to-right gradient keeps the
  text column near-opaque and lets the image glow through the right where only the
  reticle lives. Never darken the whole frame again — that read as a black page.
- `/api/series?hours=&all=1&top=20` returns a compact matrix (codes x buckets) of the
  top 20 countries plus `other`, on the SAME bucket grid as `/api/overview` history.
  `other` is `total - sum(top)` so the stack closes exactly onto the total line. Long
  ranges merge base buckets to stay under 220 columns (~2 kB payload).
- The top-N set is "top N right now": chosen by each country's count in the newest
  sample, so the stack always includes whoever is on the live leaderboard (ranking by
  whole-range SUM was tried first and hid countries that had just climbed, e.g. AU at
  #11 with a range sum below #20). Ties break on range total, then code; if the newest
  sweep names fewer than N countries, leftover slots go to the largest window totals.
  The selected set stays fixed for the whole chart; a country outside it is simply
  counted inside `other`. 20 band colours are defined in `BAND_COLORS` (one per rank).
- Country stacking is OFF by default (`overlayOn` starts false): the chart opens on the
  plain total line, and countries is opt-in via the card button. Each band is an area;
  the total line sits on top. Axis is zero-based while stacked, autoscaled when off.
  Band geometry is straight-edged on purpose — smoothing stacked areas lets one band
  slip under the next.
- Clicking a band pins it: the rest dim, an in-band label shows "US 10.0%", and a
  `.band-focus` line above the chart names the country, its share and its count. Band
  hits resolve from the pointer's y position (`bandAt`) rather than the 1–2px path, so
  thin bands are still easy to click, especially on a phone. That readout bar always
  renders (idle hint) so selecting never shifts the chart.
- Percentages come from the newest sample and sum to 100 across the 10 bands + other.
- Country station: `/api/country?code=<ISO2>&hours=` (Worker + local mirror `countryDetail`)
  returns live count, share of the summed country counts, rank, delta vs the previous
  sample that mentions the country, window stats and a bucketed `points` series with
  `{t, v, total}` so the chart can switch between builders and share %. Any two-letter
  code is accepted (`/^[A-Z]{2}$/`, falls back to AU only when malformed); unknown
  regions chart at zero instead of erroring. `CountryPanel.tsx` sits between the trio
  row and the leaderboard. It defaults to the viewer's country: `GET /api/me` returns
  Cloudflare's `request.cf.country` (local server: `VIEWER_COUNTRY` env or null), with
  `src/lib/viewer.ts` falling back to `navigator.language` region → timezone map → AU.
  A manual pick is stored in `localStorage` as `freebuff-country` and wins over geo;
  the card note shows `auto · your region` vs `selected`. The station has its own
  range tabs (24H/3D/7D/ALL, default 24H) independent of the main chart so you can
  look past 24h without changing the overview; it refetches on range, country or
  overview `data.fetchedAt`.
- Extra visualisations: `Pulse.tsx` (270° load gauge with tick ring, floor/mean/ceiling
  readouts) and `CadenceStrip.tsx` (60-cell change histogram, accent for rises, red for
  drops). Both sit in the `.grid-trio` row with the donut.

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
- Text contrast is measured, not guessed: body 15.7:1, dim 4.8:1, muted 7.9:1 on panels.
  `--dim` is `#6b7f96` in dark mode to keep small caps above 4.5:1 — do not darken it.
- Charts and canvases must use CSS variables, never literals: the earlier `--lime`/
  `--rose` bug left sparklines invisible in every theme.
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
