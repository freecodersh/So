import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import {
  countryDetail,
  countrySeries,
  firstSampleAt,
  history,
  latestCountries,
  purgeSeeded,
  recentSnapshots,
  seededCount,
  seriesFor,
  totalSamples,
  windowStats,
} from "./db";
import { ensureFresh, poll, startScheduler } from "./poll";

const PORT = Number(process.env.API_PORT ?? process.env.PORT ?? 8787);
const DIST = join(import.meta.dir, "..", "dist");
const TOP = 14;

export type Overview = {
  total: number;
  delta: number | null;
  deltaPct: number | null;
  fetchedAt: number;
  stale: boolean;
  latestSampleAt: number | null;
  prevSampleAt: number | null;
  history: { t: number; total: number; seeded: boolean }[];
  countries: {
    code: string;
    count: number;
    previous: number | null;
    share: number;
    spark: number[];
  }[];
  stats: { samples: number; low: number | null; high: number | null; avg: number | null };
  collection: { samples: number; firstAt: number | null; seeded: number };
  mix: { countries: number; topShare: number; others: number };
  rangeHours: number | null;
};

async function buildOverview(rangeHours: number | null): Promise<Overview> {
  const state = await poll();
  ensureFresh();

  const real = recentSnapshots(2, false);
  const latestReal = real[0] ?? null;
  const prevReal = real[1] ?? null;
  const latestAny = recentSnapshots(1, true)[0] ?? null;

  const counts =
    state && state.countries.length > 0
      ? state.countries
      : latestAny
        ? latestCountries(latestAny.id, null).map((c) => ({ countryCode: c.code, count: c.count }))
        : [];
  const total = state?.total ?? latestAny?.total ?? 0;
  const previousRows = prevReal ? latestCountries(prevReal.id, null) : [];
  const previousMap = new Map(previousRows.map((r) => [r.code, r.count]));
  const sum = counts.reduce((acc, c) => acc + c.count, 0) || 1;

  const top = counts.slice(0, TOP);
  const spark = countrySeries(
    top.map((c) => c.countryCode),
    288,
  );

  const delta = prevReal ? total - prevReal.total : null;

  return {
    total,
    delta,
    deltaPct:
      delta !== null && prevReal && prevReal.total > 0 ? (delta / prevReal.total) * 100 : null,
    fetchedAt: state?.fetchedAt ?? latestAny?.takenAt ?? Date.now(),
    stale: state?.stale ?? false,
    latestSampleAt: latestReal?.takenAt ?? null,
    prevSampleAt: prevReal?.takenAt ?? null,
    history: history(rangeHours),
    countries: top.map((c) => ({
      code: c.countryCode,
      count: c.count,
      previous: previousMap.get(c.countryCode) ?? null,
      share: (c.count / sum) * 100,
      spark: spark[c.countryCode] ?? [],
    })),
    mix: {
      countries: counts.length,
      topShare:
        ([...counts]
          .sort((a, b) => b.count - a.count)
          .slice(0, TOP)
          .reduce((acc, c) => acc + c.count, 0) /
          sum) *
        100,
      others: Math.max(0, counts.length - TOP),
    },
    stats: windowStats(rangeHours),
    collection: {
      samples: totalSamples(),
      firstAt: firstSampleAt(),
      seeded: seededCount(),
    },
    rangeHours,
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const contentType = (path: string) => {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".json")) return "application/json; charset=utf-8";
  if (path.endsWith(".woff2")) return "font/woff2";
  if (path.endsWith(".png")) return "image/png";
  return "application/octet-stream";
};

async function serveStatic(pathname: string) {
  if (!existsSync(DIST)) return json({ error: "not built" }, 404);
  const cleaned = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, cleaned);
  if (!existsSync(file) || file.endsWith("/")) file = join(DIST, "index.html");
  if (!existsSync(file)) file = join(DIST, "index.html");
  const body = Bun.file(file);
  return new Response(body, { headers: { "content-type": contentType(file) } });
}

const boot = async () => {
  await poll(true);
  const purged = purgeSeeded();
  if (purged > 0)
    console.log(`[db] removed ${purged} synthetic backfill points (history is now real only)`);

  startScheduler();
  console.log(
    `[server] live observatory api on :${PORT} (dist ${existsSync(DIST) ? "found" : "missing"})`,
  );
};

await boot();

Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  idleTimeout: 60,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    // Local dev has no edge geolocation; the browser falls back to locale/timezone.
    if (pathname === "/api/me") {
      const raw = (process.env.VIEWER_COUNTRY ?? "").toUpperCase();
      return json({ country: /^[A-Z]{2}$/.test(raw) && raw !== "XX" ? raw : null });
    }

    if (pathname === "/api/overview") {
      const raw = url.searchParams.get("hours");
      const hours = raw === "all" ? null : Math.max(3, Number(raw) || 24);
      try {
        return json(await buildOverview(hours));
      } catch (err) {
        console.error("[api] overview failed", err);
        return json({ error: "overview failed" }, 500);
      }
    }

    if (pathname === "/api/country") {
      const raw = url.searchParams.get("hours");
      const hours = raw === "all" ? null : Math.max(3, Number(raw) || 24);
      try {
        return json(countryDetail(url.searchParams.get("code"), hours));
      } catch (err) {
        console.error("[api] country failed", err);
        return json({ error: "country failed" }, 500);
      }
    }

    if (pathname === "/api/series") {
      const raw = url.searchParams.get("hours");
      const hours = raw === "all" ? null : Math.max(3, Number(raw) || 24);
      const codes = (url.searchParams.get("codes") ?? "")
        .split(",")
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 8);
      try {
        return json(
          seriesFor(
            codes.length ? codes : null,
            hours,
            url.searchParams.get("all") === "1",
            Math.min(30, Math.max(1, Number(url.searchParams.get("top")) || 20)),
          ),
        );
      } catch (err) {
        console.error("[api] series failed", err);
        return json({ error: "series failed" }, 500);
      }
    }

    if (pathname === "/api/refresh" && req.method === "POST") {
      const state = await poll(true);
      return json({
        ok: Boolean(state),
        total: state?.total ?? null,
        fetchedAt: state?.fetchedAt ?? Date.now(),
      });
    }

    if (pathname === "/api/health") {
      return json({ ok: true, samples: totalSamples() });
    }

    if (pathname.startsWith("/api/")) return json({ error: "not found" }, 404);

    return serveStatic(pathname === "/" ? "/index.html" : pathname);
  },
});
