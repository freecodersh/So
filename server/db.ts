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
    seeded INTEGER NOT NULL DEFAULT 0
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

export type Snapshot = { id: number; takenAt: number; total: number; seeded: number };

const insertSnapshotStmt = db.prepare(
  "INSERT OR IGNORE INTO snapshots (taken_at, total, seeded) VALUES (?, ?, ?)",
);
const hasCountriesInHourStmt = db.query(
  `SELECT s.id FROM snapshots s JOIN country_counts cc ON cc.snapshot_id = s.id
   WHERE s.taken_at >= ? AND s.taken_at < ? LIMIT 1`,
);
const insertCountryStmt = db.prepare(
  "INSERT OR REPLACE INTO country_counts (snapshot_id, code, count) VALUES (?, ?, ?)",
);
const snapshotByIdStmt = db.prepare(
  "SELECT id, taken_at AS takenAt, total, seeded FROM snapshots WHERE id = ?",
);

export function hourHasCountries(hourStart: number): boolean {
  return Boolean(hasCountriesInHourStmt.get(hourStart, hourStart + 3_600_000));
}

export function saveSnapshot(
  at: number,
  total: number,
  countries: { countryCode: string; count: number }[],
  seeded = false,
) {
  insertSnapshotStmt.run(at, total, seeded ? 1 : 0);
  const row = db.query("SELECT id FROM snapshots WHERE taken_at = ?").get(at) as {
    id: number;
  } | null;
  if (!row) return null;
  const snapshot = snapshotByIdStmt.get(row.id) as Snapshot;
  const tx = db.transaction(() => {
    for (const c of countries) insertCountryStmt.run(snapshot.id, c.countryCode, c.count);
  });
  tx();
  return snapshot;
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

export function latestCountries(snapshotId: number, previousId: number | null): CountryRow[] {
  const rows = db
    .query("SELECT code, count FROM country_counts WHERE snapshot_id = ? ORDER BY count DESC")
    .all(snapshotId) as { code: string; count: number }[];
  if (rows.length === 0) return [];
  const prev = new Map<string, number>();
  if (previousId) {
    const prevRows = db
      .query("SELECT code, count FROM country_counts WHERE snapshot_id = ?")
      .all(previousId) as { code: string; count: number }[];
    for (const p of prevRows) prev.set(p.code, p.count);
  }
  return rows.map((r) => ({
    code: r.code,
    count: r.count,
    previous: prev.has(r.code) ? (prev.get(r.code) as number) : null,
  }));
}

/** Hourly per-country series for the last N hours, keyed by ISO2 code. */
export function countrySeries(codes: string[], hours: number): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const c of codes) out[c] = [];
  if (codes.length === 0) return out;
  const since = Date.now() - hours * 3_600_000;
  const placeholders = codes.map(() => "?").join(",");
  const rows = db
    .query(
      `SELECT cc.code AS code,
              CAST(s.taken_at / 3600000 AS INTEGER) * 3600000 AS t,
              ROUND(AVG(cc.count)) AS c
       FROM country_counts cc
       JOIN snapshots s ON s.id = cc.snapshot_id
       WHERE s.taken_at >= ? AND cc.code IN (${placeholders})
       GROUP BY code, t ORDER BY t ASC`,
    )
    .all(since, ...codes) as { code: string; t: number; c: number }[];
  for (const r of rows) out[r.code]?.push(r.c);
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
