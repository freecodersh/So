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
    env.DB.prepare("SELECT id, total FROM snapshots ORDER BY bucket DESC LIMIT 1 OFFSET 1").first<{
      id: number;
      total: number;
    }>(),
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

  // Sparklines: recent samples read once, bundled into hourly points in JS.
  const recent = await env.DB.prepare(
    `SELECT taken_at AS t, countries_json AS json FROM snapshots
     WHERE countries_json IS NOT NULL AND taken_at >= ?
     ORDER BY taken_at DESC LIMIT 600`,
  )
    .bind(Date.now() - 48 * HOUR)
    .all<{ t: number; json: string }>();

  const hourly = new Map<number, Map<string, number[]>>();
  for (const row of (recent.results ?? []).slice().reverse()) {
    const hourKey = Math.floor(row.t / HOUR);
    let bucketMap = hourly.get(hourKey);
    if (!bucketMap) {
      bucketMap = new Map();
      hourly.set(hourKey, bucketMap);
    }
    for (const [code, count] of Object.entries(parseCountries(row.json))) {
      const arr = bucketMap.get(code) ?? [];
      arr.push(count);
      bucketMap.set(code, arr);
    }
  }

  const sparkMap: Record<string, number[]> = {};
  for (const c of top) {
    sparkMap[c.code] = [...hourly.values()]
      .map((bucketMap) => {
        const values = bucketMap.get(c.code);
        return values && values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
      })
      .filter((v): v is number => v !== null);
  }

  return {
    total,
    delta: previous ? total - previous.total : null,
    deltaPct:
      previous && previous.total > 0 ? ((total - previous.total) / previous.total) * 100 : null,
    fetchedAt: latest?.takenAt ?? Date.now(),
    stale: false,
    latestSampleAt: latest?.takenAt ?? null,
    prevSampleAt: null,
    history: (historyRows.results ?? []).map((r) => ({ t: r.t, total: r.total, seeded: false })),
    countries: top.map((c) => ({
      code: c.code,
      count: c.count,
      previous: null,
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

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const payload = await fetchUpstream(env.UPSTREAM ?? UPSTREAM);
    if (!payload) return;
    ctx.waitUntil(sample(env, payload));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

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
