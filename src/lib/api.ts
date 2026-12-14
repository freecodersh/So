export type HistoryPoint = { t: number; total: number; seeded: boolean };

export type CountrySlice = {
  code: string;
  count: number;
  previous: number | null;
  share: number;
  spark: number[];
};

export type Range = number | "all";

export type Overview = {
  total: number;
  delta: number | null;
  deltaPct: number | null;
  fetchedAt: number;
  stale: boolean;
  latestSampleAt: number | null;
  prevSampleAt: number | null;
  history: HistoryPoint[];
  countries: CountrySlice[];
  stats: { samples: number; low: number | null; high: number | null; avg: number | null };
  collection: { samples: number; firstAt: number | null; seeded: number };
  mix: { countries: number; topShare: number; others: number };
  rangeHours: number | null;
};

const withRange = (range: Range) => `/api/overview?hours=${range === "all" ? "all" : range}`;

export async function getOverview(range: Range, signal?: AbortSignal): Promise<Overview> {
  const res = await fetch(withRange(range), { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`overview ${res.status}`);
  return (await res.json()) as Overview;
}

export async function refreshNow(): Promise<void> {
  await fetch("/api/refresh", { method: "POST" });
}

export type CountrySeries = { code: string; points: { t: number; v: number }[] };

/** Top-N countries plus an aggregated remainder, as a compact matrix. */
export type StackSeries = {
  rangeHours: number | null;
  bucketMs: number;
  mode: "all";
  codes: string[];
  t: number[];
  v: number[][];
  other: number[];
};

/** Stacked country bands: top 20 by size over the range, then everything else as "other". */
export async function getStack(
  range: Range,
  top = 20,
  signal?: AbortSignal,
): Promise<StackSeries> {
  const q = new URLSearchParams({ hours: range === "all" ? "all" : String(range), all: "1", top: String(top) });
  const res = await fetch(`/api/series?${q}`, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`series ${res.status}`);
  return (await res.json()) as StackSeries;
}

/** Per-country series for an explicit list of codes. */
export async function getSeries(
  range: Range,
  codes?: string[],
  signal?: AbortSignal,
): Promise<{ rangeHours: number | null; bucketMs: number; series: CountrySeries[] }> {
  const q = new URLSearchParams({ hours: range === "all" ? "all" : String(range) });
  if (codes && codes.length) q.set("codes", codes.join(","));
  const res = await fetch(`/api/series?${q}`, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`series ${res.status}`);
  return (await res.json()) as { rangeHours: number | null; bucketMs: number; series: CountrySeries[] };
}

/** Dedicated per-country card data (Australia station). */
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

export async function getCountry(
  code: string,
  range: Range,
  signal?: AbortSignal,
): Promise<CountryDetail> {
  const q = new URLSearchParams({ code, hours: range === "all" ? "all" : String(range) });
  const res = await fetch(`/api/country?${q}`, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`country ${res.status}`);
  return (await res.json()) as CountryDetail;
}
