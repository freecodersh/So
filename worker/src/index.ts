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
     seeded INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS snapshots_bucket ON snapshots(bucket)`,
  `CREATE TABLE IF NOT EXISTS country_counts (
     snapshot_id INTEGER NOT NULL,
     code TEXT NOT NULL,
     count INTEGER NOT NULL,
     PRIMARY KEY (snapshot_id, code)
   )`,
  `CREATE INDEX IF NOT EXISTS country_counts_code ON country_counts(code)`,
];

let schemaReady: Promise<void> | null = null;

/** Idempotent DDL, run once per isolate so a fresh D1 needs no manual SQL step. */
export function ensureSchema(env: Env): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const statement of SCHEMA) await env.DB.prepare(statement).run();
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

/** Stores one row per 5-minute slot, including the full country breakdown. */
export async function sample(env: Env, payload: LivePayload, now = Date.now()) {
  await ensureSchema(env);
  const bucket = slotBucket(now);
  const existing = await env.DB.prepare("SELECT id FROM snapshots WHERE bucket = ?")
    .bind(bucket)
    .first<{ id: number }>();
  if (existing) return null;

  const total = Math.round(payload.totalLiveUsers);
  await env.DB.prepare("INSERT OR IGNORE INTO snapshots (bucket, taken_at, total, seeded) VALUES (?, ?, ?, 0)")
    .bind(bucket, now, total)
    .run();

  const id = await env.DB.prepare("SELECT id FROM snapshots WHERE bucket = ?")
    .bind(bucket)
    .first<{ id: number }>();
  if (!id) return null;

  const countries = payload.countries
    .filter((c) => c && typeof c.countryCode === "string" && Number.isFinite(c.count))
    .map((c) => ({ code: c.countryCode.toUpperCase(), count: Math.round(c.count) }));

  const statements = countries.map((c) =>
    env.DB.prepare("INSERT OR REPLACE INTO country_counts (snapshot_id, code, count) VALUES (?, ?, ?)").bind(
      id.id,
      c.code,
      c.count,
    ),
  );
  for (let i = 0; i < statements.length; i += 40) {
    await env.DB.batch(statements.slice(i, i + 40));
  }

  console.log(`[poll] saved total ${total} + ${countries.length} countries (slot ${bucket})`);
  return total;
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
    "SELECT id, taken_at AS takenAt, total FROM snapshots ORDER BY bucket DESC LIMIT 1",
  ).first<{ id: number; takenAt: number; total: number }>();

  const [previous, historyRows, countryRows, realCountries, totals, allTime] = await Promise.all([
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
    env.DB.prepare(
      `SELECT code, count FROM country_counts
       WHERE snapshot_id = (SELECT MAX(snapshot_id) FROM country_counts)
       ORDER BY count DESC LIMIT ?`,
    )
      .bind(TOP + 2)
      .all<{ code: string; count: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS n, SUM(count) AS sum FROM country_counts
       WHERE snapshot_id = (SELECT MAX(snapshot_id) FROM country_counts)`,
    ).first<{ n: number; sum: number }>(),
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

  const countries = countryRows.results ?? [];
  const sparkBucket = hours === null ? 6 * HOUR : HOUR;
  const countryCount = realCountries?.n ?? countries.length;
  const sum = realCountries?.sum ?? (countries.reduce((acc, c) => acc + c.count, 0) || 1);
  const total = latest?.total ?? 0;

  const top = countries.slice(0, TOP);
  const sparks = await Promise.all(
    top.map(async (c) => {
      const rows = await env.DB.prepare(
        `SELECT CAST(s.taken_at / ? AS INTEGER) * ? AS t, ROUND(AVG(cc.count)) AS c
         FROM country_counts cc JOIN snapshots s ON s.id = cc.snapshot_id
         WHERE s.taken_at >= ? AND cc.code = ? GROUP BY t ORDER BY t ASC LIMIT 48`,
      )
        .bind(
          sparkBucket,
          sparkBucket,
          hours === null ? Date.now() - 48 * HOUR : Math.max(since, Date.now() - 48 * HOUR),
          c.code,
        )
        .all<{ t: number; c: number }>();
      return [c.code, (rows.results ?? []).map((r) => r.c)] as const;
    }),
  );
  const sparkMap = Object.fromEntries(sparks);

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
        ([...countries]
          .sort((a, b) => b.count - a.count)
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
  const out: { t: number; total: number; c?: Record<string, number> }[] = [];
  let cursor = 0;

  for (;;) {
    const rows = await env.DB.prepare(
      `SELECT id, taken_at AS t, total FROM snapshots WHERE id > ? ORDER BY id ASC LIMIT ?`,
    )
      .bind(cursor, CHUNK)
      .all<{ id: number; t: number; total: number }>();
    const batch = rows.results ?? [];
    if (batch.length === 0) break;
    cursor = batch[batch.length - 1].id;

    const ids = batch.map((b) => b.id);
    const placeholders = ids.map(() => "?").join(",");
    const counts = await env.DB.prepare(
      `SELECT snapshot_id AS id, code, count FROM country_counts WHERE snapshot_id IN (${placeholders})`,
    )
      .bind(...ids)
      .all<{ id: number; code: string; count: number }>();

    const byId = new Map<number, Record<string, number>>();
    for (const c of counts.results ?? []) {
      const map = byId.get(c.id) ?? {};
      map[c.code] = c.count;
      byId.set(c.id, map);
    }

    for (const row of batch) {
      const countries = byId.get(row.id);
      out.push(countries ? { t: row.t, total: row.total, c: countries } : { t: row.t, total: row.total });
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
