/**
 * Freebuff Live Observatory — Cloudflare Worker.
 *
 * - cron trigger: fetches freebuff.com/api/live every 5 minutes and stores the total
 *   plus the full country breakdown for that slot (~90k rows/day of the 100k free
 *   D1 write allowance).
 * - fetch: serves the built dashboard from ./dist + a small read API
 *
 * The upstream endpoint sends no CORS headers, so the browser can never call it
 * directly; this Worker is the only thing that talks to it.
 */

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  UPSTREAM?: string;
}

const UPSTREAM = "https://freebuff.com/api/live";
const HOUR = 3_600_000;
const TOP = 14;

export type LivePayload = {
  totalLiveUsers: number;
  countries: { countryCode: string; count: number }[];
  generatedAt?: string;
};

const SLOT = 5 * 60_000;
const slotBucket = (ms: number) => Math.floor(ms / SLOT) * SLOT;


/** Chart resolution follows the span so "all" stays a few hundred points. */
const bucketFor = (spanMs: number) =>
  spanMs <= 2 * 24 * HOUR ? SLOT : spanMs <= 14 * 24 * HOUR ? HOUR : 6 * HOUR;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS snapshots (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     bucket INTEGER NOT NULL UNIQUE,
     taken_at INTEGER NOT NULL,
     total INTEGER NOT NULL,
     seeded INTEGER NOT NULL DEFAULT 0,
     countries_json TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS snapshots_bucket ON snapshots(bucket)`,
  // Legacy per-row breakdown, kept only so old samples stay readable.
  `CREATE TABLE IF NOT EXISTS country_counts (
     snapshot_id INTEGER NOT NULL,
     code TEXT NOT NULL,
     count INTEGER NOT NULL,
     PRIMARY KEY (snapshot_id, code)
   )`,
];

let schemaReady: Promise<void> | null = null;

/** Idempotent DDL, run once per isolate so a fresh D1 needs no manual SQL step. */
export function ensureSchema(env: Env): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const statement of SCHEMA) await env.DB.prepare(statement).run();
      // Databases created before the JSON column need it added once.
      const cols = await env.DB.prepare("PRAGMA table_info(snapshots)").all<{ name: string }>();
      if (!(cols.results ?? []).some((c) => c.name === "countries_json")) {
        await env.DB.prepare("ALTER TABLE snapshots ADD COLUMN countries_json TEXT").run();
      }
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

async function fetchUpstream(url: string): Promise<LivePayload | null> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "freebuff-live-observatory/1.0", accept: "application/json" },
      cf: { cacheTtl: 0 },
    });
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    const data = (await res.json()) as LivePayload;
    if (typeof data.totalLiveUsers !== "number" || !Array.isArray(data.countries)) {
      throw new Error("unexpected payload");
    }
    return data;
  } catch (err) {
    console.error("[poll] upstream failed:", (err as Error).message);
    return null;
  }
}

/**
 * Stores one row per 5-minute slot. The country breakdown rides along as a JSON
 * column, so a sample costs 2 row-writes instead of ~465 (155 rows x 3 indexes).
 */
export async function sample(env: Env, payload: LivePayload, now = Date.now()) {
  await ensureSchema(env);
  const bucket = slotBucket(now);

  const total = Math.round(payload.totalLiveUsers);
  const countries: Record<string, number> = {};
  for (const c of payload.countries) {
    if (!c || typeof c.countryCode !== "string" || !Number.isFinite(c.count)) continue;
    countries[c.countryCode.toUpperCase()] = Math.round(c.count);
  }

  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO snapshots (bucket, taken_at, total, seeded, countries_json) VALUES (?, ?, ?, 0, ?)",
  )
    .bind(bucket, now, total, JSON.stringify(countries))
    .run();

  if (!res.meta.changes) return null;
  console.log(`[poll] saved total ${total} + ${Object.keys(countries).length} countries (slot ${bucket})`);
  return total;
}

type CountryMap = Record<string, number>;

function parseCountries(json: string | null): CountryMap {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CountryMap) : {};
  } catch {
    return {};
  }
}

const MAX_OVERLAY = 8;
/** Keep the all-countries payload sane on long ranges by merging base buckets. */
const MAX_BUCKETS = 220;

/**
 * Time-aligned per-country counts for the stacked chart. Two modes:
 *
 *  - `all` returns a compact matrix (codes x buckets) for every country in the
 *    latest sample, ordered by size, so the stack can reach the total line.
 *  - otherwise an explicit `codes` list is returned as `series`, for one-off
 *    lookups.
 *
 * Both use the same bucket grid as /api/overview, so bands line up with the total.
 */
async function seriesFor(
  env: Env,
  range: string | null,
  codes: string | null,
  all = false,
  top = 20,
) {
  await ensureSchema(env);
  const wantsAllRange = range === "all";
  const hours = wantsAllRange ? null : Math.max(3, Number(range) || 24);

  const firstRow = await env.DB.prepare("SELECT taken_at AS t FROM snapshots ORDER BY bucket ASC LIMIT 1").first<{ t: number }>();
  const spanMs = hours === null ? Math.max(Date.now() - (firstRow?.t ?? Date.now()), 6 * HOUR) : hours * HOUR;
  const baseBucket = bucketFor(spanMs);
  const since = hours === null ? 0 : Date.now() - hours * HOUR;

  const rows = await env.DB.prepare(
    `SELECT taken_at AS t, total, countries_json AS json FROM snapshots
     WHERE countries_json IS NOT NULL AND taken_at >= ?
     ORDER BY taken_at ASC LIMIT 4000`,
  )
    .bind(since)
    .all<{ t: number; total: number; json: string }>();

  const parsed = (rows.results ?? []).map((row) => ({
    t: row.t,
    total: row.total,
    map: parseCountries(row.json),
  }));

  if (all) {
    // Bands are "top N right now": chosen by their count in the newest sample, so
    // the stack always matches the live leaderboard. Range totals only break ties
    // (then the country code), and if the newest sweep names fewer than N countries
    // the remaining slots go to the largest totals in the window.
    const ranked = new Map<string, number>();
    for (const row of parsed) {
      for (const [code, v] of Object.entries(row.map)) {
        ranked.set(code, (ranked.get(code) ?? 0) + v);
      }
    }
    const latest = parsed.at(-1)?.map ?? {};
    const chosen = [...ranked.keys()]
      .filter((code) => (latest[code] ?? 0) > 0)
      .sort(
        (a, b) =>
          (latest[b] ?? 0) - (latest[a] ?? 0) ||
          (ranked.get(b) ?? 0) - (ranked.get(a) ?? 0) ||
          a.localeCompare(b),
      )
      .slice(0, top);
    if (chosen.length < top) {
      const rest = [...ranked.entries()]
        .filter(([code, v]) => v > 0 && !chosen.includes(code))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      for (const [code] of rest) {
        if (chosen.length >= top) break;
        chosen.push(code);
      }
    }

    const distinct = new Set(parsed.map((r) => Math.floor(r.t / baseBucket)));
    const stride = Math.max(1, Math.ceil(distinct.size / MAX_BUCKETS));
    const bucketMs = baseBucket * stride;

    const buckets = new Map<number, Map<string, number[]>>();
    const totals = new Map<number, number[]>();
    for (const row of parsed) {
      const key = Math.floor(row.t / bucketMs) * bucketMs;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = new Map();
        buckets.set(key, bucket);
      }
      for (const [code, v] of Object.entries(row.map)) {
        const arr = bucket.get(code);
        if (arr) arr.push(v);
        else bucket.set(code, [v]);
      }
      const tarr = totals.get(key);
      if (tarr) tarr.push(row.total);
      else totals.set(key, [row.total]);
    }

    const times = [...buckets.keys()].sort((a, b) => a - b);
    const values = chosen.map((code) =>
      times.map((t) => {
        const arr = buckets.get(t)?.get(code);
        if (!arr || arr.length === 0) return 0;
        return Math.round(arr.reduce((x, y) => x + y, 0) / arr.length);
      }),
    );

    // "Other" is whatever is left once the top countries are stacked, so the bands
    // reach the total line instead of stopping at ~98%.
    const other = times.map((t, i) => {
      const arr = totals.get(t) ?? [];
      const total = arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : 0;
      const stacked = values.reduce((sum, row) => sum + row[i], 0);
      return Math.max(0, Math.round(total - stacked));
    });

    return { rangeHours: hours, bucketMs, mode: "all" as const, codes: chosen, t: times, v: values, other };
  }

  let chosen = (codes ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, MAX_OVERLAY);

  if (chosen.length === 0) {
    const latest = parsed.at(-1)?.map ?? {};
    chosen = Object.entries(latest)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([code]) => code);
  }

  const buckets = new Map<number, Map<string, number[]>>();
  for (const row of parsed) {
    const key = Math.floor(row.t / baseBucket) * baseBucket;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = new Map();
      buckets.set(key, bucket);
    }
    for (const code of chosen) {
      if (!(code in row.map)) continue;
      const arr = bucket.get(code) ?? [];
      arr.push(row.map[code]);
      bucket.set(code, arr);
    }
  }

  return {
    rangeHours: hours,
    bucketMs: baseBucket,
    mode: "codes" as const,
    series: chosen.map((code) => ({
      code,
      points: [...buckets.entries()]
        .sort((a, b) => a[0] - b[0])
        .flatMap(([t, bucket]) => {
          const values = bucket.get(code);
          if (!values || values.length === 0) return [];
          return [{ t, v: Math.round(values.reduce((a, b) => a + b, 0) / values.length) }];
        }),
    })),
  };
}

/**
 * Everything the dedicated country card needs: live count, share and rank, the
 * change since the previous sample, window stats and a bucketed series aligned
 * with the overview history (so both charts share an x axis).
 */
async function countryDetail(env: Env, code: string | null, range: string | null) {
  await ensureSchema(env);
  const raw = (code ?? "").trim().toUpperCase();
  // Any two-letter region code is accepted; unknown ones just chart at zero.
  const want = /^[A-Z]{2}$/.test(raw) ? raw : "AU";
  const wantsAll = range === "all";
  const hours = wantsAll ? null : Math.max(3, Number(range) || 24);

  const firstRow = await env.DB.prepare("SELECT taken_at AS t FROM snapshots ORDER BY bucket ASC LIMIT 1").first<{ t: number }>();
  const spanMs = hours === null ? Math.max(Date.now() - (firstRow?.t ?? Date.now()), 6 * HOUR) : hours * HOUR;
  const bucketMs = bucketFor(spanMs);
  const since = hours === null ? 0 : Date.now() - hours * HOUR;

  const rows = await env.DB.prepare(
    `SELECT taken_at AS t, total, countries_json AS json FROM snapshots
     WHERE countries_json IS NOT NULL AND taken_at >= ?
     ORDER BY taken_at ASC LIMIT 4000`,
  )
    .bind(since)
    .all<{ t: number; total: number; json: string }>();

  const parsed = (rows.results ?? []).map((row) => ({
    t: row.t,
    total: row.total,
    map: parseCountries(row.json),
  }));

  const latest = parsed.at(-1) ?? null;
  const latestMap = latest?.map ?? {};
  const ranked = Object.entries(latestMap).sort((a, b) => b[1] - a[1]);
  const rank = ranked.findIndex(([c]) => c === want) + 1;
  const live = latestMap[want] ?? 0;
  const countryCount = ranked.length;
  const sum = ranked.reduce((acc, [, v]) => acc + v, 0) || 1;

  // Previous sample that actually mentions the country, for a like-for-like delta.
  let previous: number | null = null;
  for (let i = parsed.length - 2; i >= 0; i -= 1) {
    if (want in parsed[i].map) {
      previous = parsed[i].map[want];
      break;
    }
  }

  // Bucketed series: average the country (and the world total) per bucket.
  const buckets = new Map<number, { v: number[]; total: number[] }>();
  for (const row of parsed) {
    if (!(want in row.map)) continue;
    const key = Math.floor(row.t / bucketMs) * bucketMs;
    const bucket = buckets.get(key) ?? { v: [], total: [] };
    bucket.v.push(row.map[want]);
    bucket.total.push(row.total);
    buckets.set(key, bucket);
  }
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const points = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, b]) => ({
      t,
      v: Math.round(avg(b.v)),
      total: Math.round(avg(b.total)),
    }));

  const values = points.map((p) => p.v);
  const peakPoint = points.reduce<{ t: number; v: number } | null>(
    (best, p) => (!best || p.v > best.v ? { t: p.t, v: p.v } : best),
    null,
  );

  return {
    code: want,
    rangeHours: hours,
    bucketMs,
    live,
    share: (live / sum) * 100,
    rank: rank > 0 ? rank : null,
    countryCount,
    previous,
    delta: previous === null ? null : live - previous,
    total: latest?.total ?? 0,
    updatedAt: latest?.t ?? null,
    stats: {
      samples: values.length,
      low: values.length ? Math.min(...values) : null,
      high: values.length ? Math.max(...values) : null,
      avg: values.length ? Math.round(avg(values)) : null,
      peak: peakPoint,
    },
    points,
  };
}

async function overview(env: Env, range: string | null) {
  await ensureSchema(env);
  const wantsAll = range === "all";
  const hours = wantsAll ? null : Math.max(3, Number(range) || 24);

  const firstRow = await env.DB.prepare("SELECT taken_at AS t FROM snapshots ORDER BY bucket ASC LIMIT 1").first<{
    t: number;
  }>();
  const spanMs = hours === null ? Math.max(Date.now() - (firstRow?.t ?? Date.now()), 6 * HOUR) : hours * HOUR;
  const bucketMs = bucketFor(spanMs);
  const since = hours === null ? 0 : Date.now() - hours * HOUR;

  const latest = await env.DB.prepare(
    "SELECT id, taken_at AS takenAt, total, countries_json AS json FROM snapshots ORDER BY bucket DESC LIMIT 1",
  ).first<{ id: number; takenAt: number; total: number; json: string | null }>();

  const [previous, historyRows, countryRows, totals, allTime] = await Promise.all([
    env.DB.prepare(
      "SELECT id, total, taken_at AS takenAt, countries_json AS json FROM snapshots ORDER BY bucket DESC LIMIT 1 OFFSET 1",
    ).first<{ id: number; total: number; takenAt: number; json: string | null }>(),
    env.DB.prepare(
      `SELECT CAST(taken_at / ? AS INTEGER) * ? AS t, ROUND(AVG(total)) AS total
       FROM snapshots WHERE taken_at >= ? GROUP BY t ORDER BY t ASC`,
    )
      .bind(bucketMs, bucketMs, since)
      .all<{ t: number; total: number }>(),
    latest && !latest.json
      ? env.DB.prepare(
          `SELECT code, count FROM country_counts WHERE snapshot_id = ? ORDER BY count DESC`,
        )
          .bind(latest.id)
          .all<{ code: string; count: number }>()
      : Promise.resolve({ results: [] as { code: string; count: number }[] }),
    env.DB.prepare(
      "SELECT COUNT(*) AS samples, MIN(total) AS low, MAX(total) AS high, ROUND(AVG(total)) AS avg, MIN(taken_at) AS firstAt FROM snapshots WHERE taken_at >= ?",
    )
      .bind(since)
      .first<{
        samples: number;
        low: number | null;
        high: number | null;
        avg: number | null;
        firstAt: number | null;
      }>(),
    env.DB.prepare("SELECT COUNT(*) AS n, MIN(taken_at) AS firstAt FROM snapshots").first<{
      n: number;
      firstAt: number | null;
    }>(),
  ]);

  const current: CountryMap = latest?.json
    ? parseCountries(latest.json)
    : Object.fromEntries(((countryRows as { results?: { code: string; count: number }[] }).results ?? []).map((r) => [r.code, r.count]));
  const countries = Object.entries(current)
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);
  const countryCount = countries.length;
  const sum = countries.reduce((acc, c) => acc + c.count, 0) || 1;
  const total = latest?.total ?? 0;

  const top = countries.slice(0, TOP);

  // Per-country change since the previous sample: the leaderboard's Δ 5m column and
  // "Risers" sort both read this, so it has to come from the last snapshot's JSON.
  const prevMap: CountryMap = previous?.json
    ? parseCountries(previous.json)
    : previous
      ? Object.fromEntries(
          (
            (
              await env.DB.prepare(
                "SELECT code, count FROM country_counts WHERE snapshot_id = ?",
              ).bind(previous.id).all<{ code: string; count: number }>()
            ).results ?? []
          ).map((r) => [r.code, r.count]),
        )
      : {};

  // Sparklines: individual samples (not hourly averages), so a young archive still
  // renders a line. Long histories are averaged down to at most SPARK_POINTS values.
  const recent = await env.DB.prepare(
    `SELECT taken_at AS t, countries_json AS json FROM snapshots
     WHERE countries_json IS NOT NULL
     ORDER BY taken_at DESC LIMIT ?`,
  )
    .bind(SPARK_SAMPLES)
    .all<{ t: number; json: string }>();

  const samples = (recent.results ?? []).slice().reverse().flatMap((row) => {
    const map = parseCountries(row.json);
    return Object.keys(map).length ? [map] : [];
  });

  const sparkMap: Record<string, number[]> = {};
  for (const c of top) {
    const series = samples.flatMap((map) => (c.code in map ? [map[c.code]] : []));
    const step = Math.max(1, Math.ceil(series.length / SPARK_POINTS));
    sparkMap[c.code] =
      step === 1
        ? series
        : Array.from({ length: Math.ceil(series.length / step) }, (_, i) => {
            const chunk = series.slice(i * step, (i + 1) * step);
            return Math.round(chunk.reduce((a, b) => a + b, 0) / chunk.length);
          });
  }

  return {
    total,
    delta: previous ? total - previous.total : null,
    deltaPct:
      previous && previous.total > 0 ? ((total - previous.total) / previous.total) * 100 : null,
    fetchedAt: latest?.takenAt ?? Date.now(),
    stale: false,
    latestSampleAt: latest?.takenAt ?? null,
    prevSampleAt: previous?.takenAt ?? null,
    history: (historyRows.results ?? []).map((r) => ({ t: r.t, total: r.total, seeded: false })),
    countries: top.map((c) => ({
      code: c.code,
      count: c.count,
      previous: prevMap[c.code] ?? null,
      share: (c.count / sum) * 100,
      spark: sparkMap[c.code] ?? [],
    })),
    stats: {
      samples: totals?.samples ?? 0,
      low: totals?.low ?? null,
      high: totals?.high ?? null,
      avg: totals?.avg ?? null,
    },
    collection: { samples: allTime?.n ?? 0, firstAt: allTime?.firstAt ?? null, seeded: 0 },
    mix: {
      countries: countryCount,
      topShare:
        (countries
          .slice(0, TOP)
          .reduce((acc, c) => acc + c.count, 0) /
          sum) *
        100,
      others: Math.max(0, countryCount - TOP),
    },
    rangeHours: hours,
  };
}

const CHUNK = 400;
/** Sample count behind each leaderboard sparkline, and the most points drawn. */
const SPARK_SAMPLES = 288;
const SPARK_POINTS = 48;

/** Everything ever stored, in compact form. Streams no data, just builds one JSON doc. */
async function exportAll(env: Env): Promise<Response> {
  await ensureSchema(env);
  const out: { t: number; total: number; c?: CountryMap }[] = [];
  let cursor = 0;

  for (;;) {
    const rows = await env.DB.prepare(
      `SELECT id, taken_at AS t, total, countries_json AS json
       FROM snapshots WHERE id > ? ORDER BY id ASC LIMIT ?`,
    )
      .bind(cursor, CHUNK)
      .all<{ id: number; t: number; total: number; json: string | null }>();
    const batch = rows.results ?? [];
    if (batch.length === 0) break;
    cursor = batch[batch.length - 1].id;

    // Older rows kept their breakdown in country_counts.
    const legacyIds = batch.filter((b) => !b.json).map((b) => b.id);
    const legacy = new Map<number, CountryMap>();
    if (legacyIds.length) {
      const placeholders = legacyIds.map(() => "?").join(",");
      const counts = await env.DB.prepare(
        `SELECT snapshot_id AS id, code, count FROM country_counts WHERE snapshot_id IN (${placeholders})`,
      )
        .bind(...legacyIds)
        .all<{ id: number; code: string; count: number }>();
      for (const c of counts.results ?? []) {
        const map = legacy.get(c.id) ?? {};
        map[c.code] = c.count;
        legacy.set(c.id, map);
      }
    }

    for (const row of batch) {
      const c = row.json ? parseCountries(row.json) : legacy.get(row.id);
      out.push(c && Object.keys(c).length > 0 ? { t: row.t, total: row.total, c } : { t: row.t, total: row.total });
    }
    if (batch.length < CHUNK) break;
  }

  const body = JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: "https://freebuff.com/api/live",
    interval: "5m",
    samples: out,
  });

  return new Response(body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="freebuff-live-export.json"',
      "cache-control": "no-store",
    },
  });
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Cloudflare's IP country for this request, or null when unknown/anonymised. */
function viewerCountry(request: Request): string | null {
  const cf = (request as Request & { cf?: { country?: string } }).cf;
  const raw = (cf?.country ?? request.headers.get("cf-ipcountry") ?? "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(raw)) return null;
  if (raw === "XX" || raw === "T1") return null;
  return raw;
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const payload = await fetchUpstream(env.UPSTREAM ?? UPSTREAM);
    if (!payload) return;
    ctx.waitUntil(sample(env, payload));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Viewer's country, from Cloudflare's edge geolocation (no cookie, no third
    // party). Used only to pick the default country for the station panel.
    if (url.pathname === "/api/me") {
      return json({ country: viewerCountry(request) });
    }

    // An assets-only deploy (no D1 bound yet) should still show the shell and a
    // readable message instead of a 500.
    if (url.pathname.startsWith("/api/") && !env.DB) {
      return json({ error: "D1 not configured — see README (wrangler d1 create freebuff-live)" }, 503);
    }

    if (url.pathname === "/api/overview") {
      // A visit between cron runs still gets a fresh headline value.
      const payload = await fetchUpstream(env.UPSTREAM ?? UPSTREAM);
      if (payload) await sample(env, payload);
      return json(await overview(env, url.searchParams.get("hours")));
    }

    // Per-country series for chart overlays: same buckets as /api/overview history.
    if (url.pathname === "/api/series") {
      return json(
        await seriesFor(
          env,
          url.searchParams.get("hours"),
          url.searchParams.get("codes"),
          url.searchParams.get("all") === "1",
          Math.min(30, Math.max(1, Number(url.searchParams.get("top")) || 20)),
        ),
      );
    }

    // Dedicated per-country card (country station).
    if (url.pathname === "/api/country") {
      return json(await countryDetail(env, url.searchParams.get("code"), url.searchParams.get("hours")));
    }

    // Full-history dump for the daily GitHub Actions backup (see .github/workflows).
    if (url.pathname === "/api/export") {
      return exportAll(env);
    }

    if (url.pathname === "/api/health") {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS n, MAX(taken_at) AS latest FROM snapshots",
      ).first<{ n: number; latest: number | null }>();
      return json({ ok: true, samples: row?.n ?? 0, latest: row?.latest ?? null });
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);

    return env.ASSETS.fetch(request);
  },
};
