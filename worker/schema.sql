-- D1 schema for the Freebuff live observatory.
-- Apply with: wrangler d1 execute freebuff-live --remote --file=worker/schema.sql
--
-- One row per clock hour (bucket), so a cron run and a page visit in the same
-- hour collapse into a single sample. Nothing is ever pruned: full history.

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bucket INTEGER NOT NULL UNIQUE,
  taken_at INTEGER NOT NULL,
  total INTEGER NOT NULL,
  seeded INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS snapshots_bucket ON snapshots(bucket);

CREATE TABLE IF NOT EXISTS country_counts (
  snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (snapshot_id, code)
);

CREATE INDEX IF NOT EXISTS country_counts_code ON country_counts(code);
