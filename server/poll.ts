import { hourHasCountries, latestSnapshot, saveSnapshot } from "./db";

export const UPSTREAM = "https://freebuff.com/api/live";
const HOUR = 3_600_000;

export type LivePayload = {
  totalLiveUsers: number;
  countries: { countryCode: string; count: number }[];
  generatedAt?: string;
};

export type CurrentState = {
  total: number;
  countries: { countryCode: string; count: number }[];
  fetchedAt: number;
  stale: boolean;
};

let current: CurrentState | null = null;
let inflight: Promise<CurrentState | null> | null = null;
let lastAttempt = 0;
const MIN_GAP = 45_000; // never hammer the upstream endpoint

async function fetchUpstream(): Promise<LivePayload | null> {
  try {
    const res = await fetch(UPSTREAM, {
      headers: { "user-agent": "freebuff-live-observatory/1.0", accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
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

const SLOT = 5 * 60_000;
const slotBucket = (ms: number) => Math.floor(ms / SLOT) * SLOT;
const hourBucket = (ms: number) => Math.floor(ms / HOUR) * HOUR;

/** True when this 5-minute slot has no sample yet. */
function needsSlotSample(now: number) {
  const latest = latestSnapshot(false);
  return !latest || slotBucket(latest.takenAt) < slotBucket(now);
}

export async function poll(force = false): Promise<CurrentState | null> {
  const now = Date.now();
  if (!force && current && now - current.fetchedAt < MIN_GAP) return current;
  if (!force && now - lastAttempt < 8_000) return current;
  if (inflight) return inflight;

  lastAttempt = now;
  inflight = (async () => {
    const payload = await fetchUpstream();
    if (!payload) {
      if (current) return { ...current, stale: true };
      const fallback = latestSnapshot();
      return fallback
        ? {
            total: fallback.total,
            countries: [],
            fetchedAt: fallback.takenAt,
            stale: true,
          }
        : null;
    }

    const state: CurrentState = {
      total: Math.round(payload.totalLiveUsers),
      countries: payload.countries
        .filter((c) => c && typeof c.countryCode === "string" && Number.isFinite(c.count))
        .map((c) => ({ countryCode: c.countryCode.toUpperCase(), count: Math.round(c.count) }))
        .sort((a, b) => b.count - a.count),
      fetchedAt: Date.now(),
      stale: false,
    };
    current = state;

    if (needsSlotSample(state.fetchedAt)) {
      // Country rows only once per hour, to stay inside the free write budget.
      const withCountries = !hourHasCountries(hourBucket(state.fetchedAt));
      saveSnapshot(state.fetchedAt, state.total, withCountries ? state.countries : [], false);
      console.log(
        `[poll] sample ${state.total} users${withCountries ? ` / ${state.countries.length} countries` : ""}`,
      );
    }
    return state;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** Backfill the missing middle when the workspace was asleep: one sample now, no fake hours. */
export function ensureFresh() {
  if (needsSlotSample(Date.now())) void poll(true);
}

export function startScheduler() {
  // A tick every minute keeps the headline warm and captures each 5-minute slot.
  const tick = () => {
    void poll();
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  return timer;
}
