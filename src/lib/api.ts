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
