import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const DB_PATH = process.env.LIVE_DB_PATH ?? join(import.meta.dir, "..", "data", "live.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH, { create: true });

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    taken_at INTEGER NOT NULL,
    total INTEGER NOT NULL,
    seeded INTEGER NOT NULL DEFAULT 0,
    countries_json TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS snapshots_taken_at ON snapshots(taken_at);

  CREATE TABLE IF NOT EXISTS country_counts (
    snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (snapshot_id, code)
  );
  CREATE INDEX IF NOT EXISTS country_counts_code ON country_counts(code);

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Databases created before the JSON column need it added once.
const snapshotCols = db.query("PRAGMA table_info(snapshots)").all() as { name: string }[];
if (!snapshotCols.some((c) => c.name === "countries_json")) {
  db.exec("ALTER TABLE snapshots ADD COLUMN countries_json TEXT");
}

export type Snapshot = { id: number; takenAt: number; total: number; seeded: number };

const insertSnapshotStmt = db.prepare(
  "INSERT OR IGNORE INTO snapshots (taken_at, total, seeded, countries_json) VALUES (?, ?, ?, ?)",
);
const snapshotByIdStmt = db.prepare(
  "SELECT id, taken_at AS takenAt, total, seeded FROM snapshots WHERE id = ?",
);

export function saveSnapshot(
  at: number,
  total: number,
  countries: { countryCode: string; count: number }[],
  seeded = false,
) {
  // The breakdown rides along as JSON: 1 row per sample instead of ~155.
  const map: Record<string, number> = {};
  for (const c of countries) map[c.countryCode] = c.count;
  insertSnapshotStmt.run(at, total, seeded ? 1 : 0, JSON.stringify(map));
  const row = db.query("SELECT id FROM snapshots WHERE taken_at = ?").get(at) as {
    id: number;
  } | null;
  if (!row) return null;
  return snapshotByIdStmt.get(row.id) as Snapshot;
}

export function latestSnapshot(includeSeeded = true): Snapshot | null {
  return db
    .query(
      `SELECT id, taken_at AS takenAt, total, seeded FROM snapshots
       ${includeSeeded ? "" : "WHERE seeded = 0"}
       ORDER BY taken_at DESC LIMIT 1`,
    )
    .get() as Snapshot | null;
}

export function recentSnapshots(limit: number, includeSeeded = false): Snapshot[] {
  return db
    .query(
      `SELECT id, taken_at AS takenAt, total, seeded FROM snapshots
       ${includeSeeded ? "" : "WHERE seeded = 0"}
       ORDER BY taken_at DESC LIMIT ?`,
    )
    .all(limit) as Snapshot[];
}

export function previousTotal(before: number): number | null {
  const row = db
    .query("SELECT total FROM snapshots WHERE taken_at < ? ORDER BY taken_at DESC LIMIT 1")
    .get(before) as { total: number } | null;
  return row?.total ?? null;
}

export type HistoryPoint = { t: number; total: number; seeded: boolean };

/**
 * Buckets across a window; `null` means everything ever stored. Resolution follows
 * the span (5 min / 1 h / 6 h) so the line never gets unwieldy.
 */
export function history(hours: number | null): HistoryPoint[] {
  const now = Date.now();
  const since = hours === null ? 0 : now - hours * 3_600_000;
  const span = hours === null ? now - (firstSampleAt() ?? now) : hours * 3_600_000;
  const bucket =
    span <= 2 * 24 * 3_600_000 ? 5 * 60_000 : span <= 14 * 24 * 3_600_000 ? 3_600_000 : 21_600_000;
  const rows = db
    .query(
      `SELECT CAST(taken_at / ? AS INTEGER) * ? AS t,
              ROUND(AVG(total)) AS total,
              MAX(seeded) AS seeded
       FROM snapshots WHERE taken_at >= ?
       GROUP BY t ORDER BY t ASC`,
    )
    .all(bucket, bucket, since) as { t: number; total: number; seeded: number }[];
  return rows.map((r) => ({ t: r.t, total: r.total, seeded: r.seeded === 1 }));
}

export type CountryRow = { code: string; count: number; previous: number | null };

function mapFor(id: number): Record<string, number> {
  const row = db.query("SELECT countries_json AS json FROM snapshots WHERE id = ?").get(id) as {
    json: string | null;
  } | null;
  if (row?.json) {
    try {
      return JSON.parse(row.json) as Record<string, number>;
    } catch {
      return {};
    }
  }
  // Legacy rows kept their breakdown in country_counts.
  const legacy = db
    .query("SELECT code, count FROM country_counts WHERE snapshot_id = ?")
    .all(id) as { code: string; count: number }[];
  return Object.fromEntries(legacy.map((r) => [r.code, r.count]));
}

export function latestCountries(snapshotId: number, previousId: number | null): CountryRow[] {
  const rows = Object.entries(mapFor(snapshotId))
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);
  if (rows.length === 0) return [];
  const prev = new Map<string, number>(Object.entries(previousId ? mapFor(previousId) : {}));
  return rows.map((r) => ({
    code: r.code,
    count: r.count,
    previous: prev.has(r.code) ? (prev.get(r.code) as number) : null,
  }));
}

/** Per-country series for the last N hours, keyed by ISO2 code. */
/**
 * Recent per-country series for sparklines. Uses individual samples, then averages
 * down to at most `maxPoints`, so a short archive still shows a shape.
 */
export function countrySeries(codes: string[], maxSamples: number, maxPoints = 48): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const c of codes) out[c] = [];
  if (codes.length === 0) return out;

  const rows = db
    .query(
      `SELECT countries_json AS json FROM snapshots
       WHERE countries_json IS NOT NULL
       ORDER BY taken_at DESC LIMIT ?`,
    )
    .all(maxSamples) as { json: string }[];

  const samples: Record<string, number>[] = [];
  for (const row of rows.reverse()) {
    try {
      const map = JSON.parse(row.json) as Record<string, number>;
      if (Object.keys(map).length) samples.push(map);
    } catch {
      /* skip malformed */
    }
  }

  for (const code of codes) {
    const series = samples.flatMap((map) => (code in map ? [map[code]] : []));
    const step = Math.max(1, Math.ceil(series.length / maxPoints));
    out[code] =
      step === 1
        ? series
        : Array.from({ length: Math.ceil(series.length / step) }, (_, i) => {
            const chunk = series.slice(i * step, (i + 1) * step);
            return Math.round(chunk.reduce((a, b) => a + b, 0) / chunk.length);
          });
  }
  return out;
}

export function windowStats(hours: number | null) {
  const since = hours === null ? 0 : Date.now() - hours * 3_600_000;
  return db
    .query(
      `SELECT COUNT(*) AS samples, MIN(total) AS low, MAX(total) AS high, ROUND(AVG(total)) AS avg
       FROM snapshots WHERE taken_at >= ?`,
    )
    .get(since) as { samples: number; low: number | null; high: number | null; avg: number | null };
}

export function seededCount(): number {
  return (db.query("SELECT COUNT(*) AS n FROM snapshots WHERE seeded = 1").get() as { n: number })
    .n;
}

/** One-off cleanup: the first release shipped a synthetic 72h backfill. */
export function purgeSeeded(): number {
  const n = seededCount();
  if (n === 0) return 0;
  db.exec(
    "DELETE FROM country_counts WHERE snapshot_id IN (SELECT id FROM snapshots WHERE seeded = 1)",
  );
  db.exec("DELETE FROM snapshots WHERE seeded = 1");
  return n;
}

export function totalSamples(): number {
  return (db.query("SELECT COUNT(*) AS n FROM snapshots").get() as { n: number }).n;
}

export function firstSampleAt(): number | null {
  const row = db.query("SELECT MIN(taken_at) AS t FROM snapshots").get() as { t: number | null };
  return row.t;
}

export type CountrySeries = { code: string; points: { t: number; v: number }[] };

export type AllSeries = {
  rangeHours: number | null;
  bucketMs: number;
  mode: "all";
  codes: string[];
  t: number[];
  v: number[][];
  other: number[];
};

export type CodesSeries = {
  rangeHours: number | null;
  bucketMs: number;
  mode: "codes";
  series: CountrySeries[];
};

const MAX_BUCKETS = 220;

/**
 * Time-aligned per-country counts for the stacked chart. `all` returns a compact
 * codes x buckets matrix for every country in the latest sample, ordered by size,
 * on the same bucket grid as the total line.
 */
export function seriesFor(
  codes: string[] | null,
  hours: number | null,
  all = false,
  top = 20,
): AllSeries | CodesSeries {
  const now = Date.now();
  const since = hours === null ? 0 : now - hours * 3_600_000;
  const span = hours === null ? now - (firstSampleAt() ?? now) : hours * 3_600_000;
  const baseBucket =
    span <= 2 * 24 * 3_600_000 ? 5 * 60_000 : span <= 14 * 24 * 3_600_000 ? 3_600_000 : 21_600_000;

  const rows = db
    .query(
      `SELECT taken_at AS t, total, countries_json AS json FROM snapshots
       WHERE countries_json IS NOT NULL AND taken_at >= ?
       ORDER BY taken_at ASC LIMIT 4000`,
    )
    .all(since) as { t: number; total: number; json: string }[];

  const parsed = rows.map((row) => {
    let map: Record<string, number> = {};
    try {
      map = JSON.parse(row.json) as Record<string, number>;
    } catch {
      map = {};
    }
    return { t: row.t, total: row.total, map };
  });

  if (all) {
    // "Top N right now": chosen by the newest sample's count, matching the live
    // leaderboard; range totals break ties, then code. Leftover slots (a sparse
    // newest sweep) go to the largest window totals.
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

    const other = times.map((t, i) => {
      const arr = totals.get(t) ?? [];
      const total = arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : 0;
      const stacked = values.reduce((sum, row) => sum + row[i], 0);
      return Math.max(0, Math.round(total - stacked));
    });

    return { rangeHours: hours, bucketMs, mode: "all", codes: chosen, t: times, v: values, other };
  }

  let chosen = codes ?? [];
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
    mode: "codes",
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

export type CountryDetail = {
  code: string;
  rangeHours: number | null;
  bucketMs: number;
  live: number;
  share: number;
  rank: number | null;
  countryCount: number;
  previous: number | null;
  delta: number | null;
  total: number;
  updatedAt: number | null;
  stats: {
    samples: number;
    low: number | null;
    high: number | null;
    avg: number | null;
    peak: { t: number; v: number } | null;
  };
  points: { t: number; v: number; total: number }[];
};

/** Dedicated per-country card data (Australia station), mirroring the Worker. */
export function countryDetail(code: string | null, hours: number | null): CountryDetail {
  const raw = (code ?? "").trim().toUpperCase();
  const want = /^[A-Z]{2}$/.test(raw) ? raw : "AU";
  const now = Date.now();
  const since = hours === null ? 0 : now - hours * 3_600_000;
  const span = hours === null ? now - (firstSampleAt() ?? now) : hours * 3_600_000;
  const bucketMs =
    span <= 2 * 24 * 3_600_000 ? 5 * 60_000 : span <= 14 * 24 * 3_600_000 ? 3_600_000 : 21_600_000;

  const rows = db
    .query(
      `SELECT taken_at AS t, total, countries_json AS json FROM snapshots
       WHERE countries_json IS NOT NULL AND taken_at >= ?
       ORDER BY taken_at ASC LIMIT 4000`,
    )
    .all(since) as { t: number; total: number; json: string }[];

  const parsed = rows.map((row) => {
    let map: Record<string, number> = {};
    try {
      map = JSON.parse(row.json) as Record<string, number>;
    } catch {
      map = {};
    }
    return { t: row.t, total: row.total, map };
  });

  const latest = parsed.at(-1) ?? null;
  const latestMap = latest?.map ?? {};
  const ranked = Object.entries(latestMap).sort((a, b) => b[1] - a[1]);
  const rank = ranked.findIndex(([c]) => c === want) + 1;
  const live = latestMap[want] ?? 0;
  const sum = ranked.reduce((acc, [, v]) => acc + v, 0) || 1;

  let previous: number | null = null;
  for (let i = parsed.length - 2; i >= 0; i -= 1) {
    if (want in parsed[i].map) {
      previous = parsed[i].map[want];
      break;
    }
  }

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
    .map(([t, b]) => ({ t, v: Math.round(avg(b.v)), total: Math.round(avg(b.total)) }));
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
    countryCount: ranked.length,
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
