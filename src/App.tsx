import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getCountry,
  getOverview,
  getStack,
  refreshNow,
  type CountryDetail,
  type Overview,
  type Range,
  type StackSeries,
} from "./lib/api";
import { HistoryChart, OTHER_CODE, bandColor } from "./components/HistoryChart";
import { Globe } from "./components/Globe";
import { Leaderboard } from "./components/Leaderboard";
import { MixDonut } from "./components/MixDonut";
import { Starfield } from "./components/Starfield";
import { SpaceBackdrop } from "./components/SpaceBackdrop";
import { Pulse } from "./components/Pulse";
import { CadenceStrip } from "./components/CadenceStrip";
import { ControlDeck } from "./components/ControlDeck";
import { CountryPanel } from "./components/CountryPanel";
import { detectViewerCountry, readStoredCountry, storeCountry } from "./lib/viewer";
import { useTheme } from "./lib/theme";
import { usePrefs } from "./lib/prefs";
import { countryName, flagEmoji } from "./data/countries";
import { clock, compact, nf, signed, timeAgo } from "./lib/format";

const RANGES: { label: string; range: Range }[] = [
  { label: "24H", range: 24 },
  { label: "3D", range: 72 },
  { label: "7D", range: 168 },
  { label: "ALL", range: "all" },
];

const Arrow = ({ dir }: { dir: "up" | "down" }) => (
  <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d={dir === "up" ? "M6 10V2M6 2 2.5 5.5M6 2l3.5 3.5" : "M6 2v8M6 10 2.5 6.5M6 10l3.5-3.5"}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export default function App() {
  const [range, setRange] = useState<Range>(24);
  const { theme, toggle } = useTheme();
  const { prefs, update } = usePrefs();
  const [data, setData] = useState<Overview | null>(null);
  // The chart opens on the plain total line; countries are opt-in.
  const [overlayOn, setOverlayOn] = useState(false);
  const [stack, setStack] = useState<StackSeries | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  // Country station: opens on the viewer's own region (edge geo → locale → AU),
  // remembers a manual pick, and has its own range tabs independent of the main chart.
  const [country, setCountry] = useState<string | null>(() => readStoredCountry());
  const [autoCountry, setAutoCountry] = useState(() => readStoredCountry() === null);
  const [stationRange, setStationRange] = useState<Range>(24);
  const [station, setStation] = useState<CountryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getOverview(range, signal);
        setData(next);
        setError(null);
      } catch (err) {
        if ((err as Error).name !== "AbortError") setError((err as Error).message);
      }
    },
    [range],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => void load(), 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [load]);

  // Stacked country bands: top 20 plus an "other" remainder for the current range.
  useEffect(() => {
    if (!overlayOn) {
      setStack(null);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        setStack(await getStack(range, 20, controller.signal));
      } catch (err) {
        if ((err as Error).name !== "AbortError") setStack(null);
      }
    })();
    return () => controller.abort();
  }, [overlayOn, range]);

  // No remembered pick yet: ask the edge where this visitor is.
  useEffect(() => {
    if (country) return;
    const controller = new AbortController();
    detectViewerCountry(controller.signal)
      .then((code) => setCountry(code))
      .catch(() => {});
    return () => controller.abort();
  }, [country]);

  // Station samples follow its own range tabs, the chosen country and every
  // overview refresh (60s poll, refresh button).
  const fetchedAt = data?.fetchedAt ?? null;
  useEffect(() => {
    if (!country) return;
    const controller = new AbortController();
    void (async () => {
      try {
        setStation(await getCountry(country, stationRange, controller.signal));
      } catch (err) {
        if ((err as Error).name !== "AbortError") setStation(null);
      }
    })();
    return () => controller.abort();
  }, [country, stationRange, fetchedAt]);

  const onPickCountry = (code: string) => {
    if (code === country) return;
    storeCountry(code);
    setAutoCountry(false);
    setStation(null);
    setCountry(code);
  };

  /** Share of the live total for a band at the latest sample. */
  const shareOf = (code: string) => {
    if (!stack || !data) return 0;
    const last = stack.v.map((row) => row[row.length - 1] ?? 0);
    const others = stack.other[stack.other.length - 1] ?? 0;
    const sum = last.reduce((a, b) => a + b, 0) + others || data.total;
    const value = code === OTHER_CODE ? others : last[stack.codes.indexOf(code)] ?? 0;
    return sum ? value / sum : 0;
  };

  const onRefresh = async () => {
    setBusy(true);
    try {
      await refreshNow();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const topShare = useMemo(() => {
    if (!data) return 0;
    const top = [...data.countries].sort((a, b) => b.count - a.count).slice(0, 3);
    return top.reduce((acc, c) => acc + c.share, 0);
  }, [data]);

  const dir =
    data?.delta === null || data?.delta === undefined
      ? null
      : data.delta > 0
        ? "up"
        : data.delta < 0
          ? "down"
          : null;
  const peak = data?.stats.high ?? null;
  const avg = data?.stats.avg ?? null;

  return (
    <>
      <SpaceBackdrop />
      <Starfield />
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              ◍
            </span>
            Freebuff <span className="brand-sub">/ orbital command</span>
          </div>
          <span className="live-pill">
            <span className={`dot ${data?.stale ? "stale" : ""}`} />
            {data?.stale ? "upstream lag" : "live feed"}
          </span>
          <div className="topbar-right">
            <span className="stamp">
              5-min sweep · {data ? compact(data.collection.samples) : "—"} samples
            </span>
            <ControlDeck prefs={prefs} onChange={update} />
            <button
              className="btn icon-btn"
              onClick={toggle}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
            >
              {theme === "dark" ? (
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M8 1v1.8M8 13.2V15M1 8h1.8M13.2 8H15M3 3l1.3 1.3M11.7 11.7 13 13M13 3l-1.3 1.3M4.3 11.7 3 13"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M13.2 10.2A5.6 5.6 0 0 1 5.8 2.8 5.6 5.6 0 1 0 13.2 10.2Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
            <button className="btn" onClick={onRefresh} disabled={busy}>
              <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path
                  d="M10 6a4 4 0 1 1-1.2-2.8M10 1.6V4.4H7.2"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {busy ? "syncing" : "refresh"}
            </button>
          </div>
        </header>

        {error && (
          <div className="err">
            Could not reach the collector — {error}. Serving the last saved state.
          </div>
        )}

        <section className="hero">
          <div className="card hero-main fade">
            <p className="kicker">
              In orbit right now: <em>{data ? nf.format(data.total) : "—"}</em> builders typing at
              the same time, across <em>{data?.mix.countries ?? "—"}</em> countries.
            </p>
            <div>
              <div className="label" style={{ marginBottom: 12 }}>
                Live builders · long-range scan
              </div>
              <div className="bignum">
                {data ? (
                  nf.format(data.total)
                ) : (
                  <span
                    className="skel"
                    style={{ display: "inline-block", width: "5.2ch", height: "0.8em" }}
                  />
                )}
                <span className={`delta ${dir ?? ""}`}>
                  {dir && <Arrow dir={dir} />}
                  {data?.delta !== null && data?.delta !== undefined
                    ? `${signed(data.delta)} vs last sample`
                    : "awaiting next sample"}
                </span>
              </div>
            </div>
            <div className="hero-foot">
              <span>
                Uplink <b>{data ? clock(data.fetchedAt) : "—"}</b>
              </span>
              <span>
                Last sample <b>{data ? timeAgo(data.latestSampleAt) : "—"}</b>
              </span>
              <span>
                Window peak <b>{peak !== null ? nf.format(peak) : "—"}</b>
              </span>
            </div>
          </div>

          <div className="tiles fade" style={{ animationDelay: "60ms" }}>
            <div className="tile">
              <span className="label">Top 3 share</span>
              <span className="tile-value">{topShare.toFixed(1)}%</span>
              <span className="tile-foot">of everyone online</span>
            </div>
            <div className="tile">
              <span className="label">Window mean</span>
              <span className="tile-value">{avg !== null ? nf.format(avg) : "—"}</span>
              <span className="tile-foot">
                <span>{range === "all" ? "all time" : `last ${range}h`}</span>
              </span>
            </div>
            <div className="tile">
              <span className="label">Sectors</span>
              <span className="tile-value">{data?.mix.countries ?? "—"}</span>
              <span className="tile-foot">
                long tail <span>{data ? `${(100 - topShare).toFixed(1)}%` : "—"}</span>
              </span>
            </div>
            <div className="tile">
              <span className="label">Samples stored</span>
              <span className="tile-value">{data ? compact(data.collection.samples) : "—"}</span>
              <span className="tile-foot">
                since{" "}
                <span>
                  {data?.collection.firstAt
                    ? new Date(data.collection.firstAt).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                      })
                    : "—"}
                </span>
              </span>
            </div>
          </div>
        </section>

        <div className="grid-main">
          <section className="card fade" style={{ animationDelay: "80ms" }}>
            <div className="card-head">
              <span className="label">Signal over time</span>
              <button
                className="btn"
                onClick={() => setOverlayOn((v) => !v)}
                aria-pressed={overlayOn}
                title="Stack the top countries as area bands"
              >
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M2 11.5 6 7l3 2.5L14 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M2 14h12" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.5" />
                </svg>
                {overlayOn ? "countries on" : "countries"}
              </button>
              <div className="legend">
                <span>
                  <i /> total
                </span>
                {overlayOn && (
                  <span>
                    <i style={{ background: "#6b7f96" }} /> top 20 + other · click a band for its share
                  </span>
                )}
              </div>
              <div className="range-tabs" style={{ marginLeft: 8 }}>
                {RANGES.map((r) => (
                  <button
                    key={String(r.range)}
                    aria-pressed={range === r.range}
                    onClick={() => setRange(r.range)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            {overlayOn && stack && (
              <div className="overlay-chips">
                {[...stack.codes, OTHER_CODE].map((code) => {
                  const color = bandColor(code, stack.codes);
                  const share = shareOf(code);
                  return (
                    <button
                      key={code}
                      className="chip"
                      aria-pressed={focus === code}
                      onClick={() => setFocus(focus === code ? null : code)}
                      style={{ color }}
                      title={
                        code === OTHER_CODE
                          ? `All remaining countries — ${(share * 100).toFixed(1)}% of live`
                          : `${countryName(code)} — ${(share * 100).toFixed(1)}% of live`
                      }
                    >
                      <i style={{ background: color }} />
                      {code === OTHER_CODE ? "other" : code}
                      <small>{(share * 100).toFixed(1)}%</small>
                    </button>
                  );
                })}
              </div>
            )}
            {overlayOn && stack && (
              <div className={`band-focus${focus ? "" : " idle"}`}>
                {focus ? (
                  <>
                    <span
                      className="band-dot"
                      style={{ background: bandColor(focus, stack.codes) }}
                    />
                    <b>{focus === OTHER_CODE ? "other countries" : countryName(focus)}</b>
                    <em>{(shareOf(focus) * 100).toFixed(1)}% of live</em>
                    <small>
                      {nf.format(
                        focus === OTHER_CODE
                          ? stack.other[stack.other.length - 1] ?? 0
                          : stack.v[stack.codes.indexOf(focus)]?.at(-1) ?? 0,
                      )}{" "}
                      builders now
                    </small>
                    <button type="button" onClick={() => setFocus(null)} aria-label="Clear selection">
                      ×
                    </button>
                  </>
                ) : (
                  <>
                    <span className="band-hint">select a band or chip for its share</span>
                    <small>other = everyone outside the top {stack.codes.length}</small>
                  </>
                )}
              </div>
            )}
            <HistoryChart
              history={data?.history ?? []}
              range={range}
              stack={stack}
              focus={focus}
              onFocus={setFocus}
            />
          </section>

          <section className="card globe-card fade" style={{ animationDelay: "100ms" }}>
            <div className="card-head">
              <span className="label">Planet scan</span>
              <span className="card-note">drag to orbit</span>
            </div>
            <div className="globe-stage">
              <Globe countries={data?.countries ?? []} />
              <div className="globe-caption">
                <span>● node = live builders</span>
                <span>— arc = traffic</span>
              </div>
            </div>
            <div className="globe-list">
              {(data?.countries ?? []).slice(0, 4).map((c) => (
                <div className="globe-row" key={c.code}>
                  <span className="flag" aria-hidden="true">
                    {flagEmoji(c.code)}
                  </span>
                  <span className="nm">{countryName(c.code)}</span>
                  <span className="ct">{nf.format(c.count)}</span>
                  <span className="pc">{c.share.toFixed(1)}%</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="grid-trio">
          <section className="card fade" style={{ animationDelay: "120ms" }}>
            <div className="card-head">
              <span className="label">Load gauge</span>
              <span className="card-note">window range</span>
            </div>
            <Pulse
              total={data?.total ?? 0}
              low={data?.stats.low ?? null}
              high={data?.stats.high ?? null}
              avg={data?.stats.avg ?? null}
              history={data?.history ?? []}
            />
          </section>

          <section className="card fade" style={{ animationDelay: "140ms" }}>
            <div className="card-head">
              <span className="label">Sample cadence</span>
              <span className="card-note">last {Math.min(60, data?.history.length ?? 0)}</span>
            </div>
            <CadenceStrip history={data?.history ?? []} />
          </section>

          <MixDonut countries={data?.countries ?? []} countryCount={data?.mix.countries ?? 0} />
        </div>

        <CountryPanel
          code={country ?? "AU"}
          auto={autoCountry}
          detail={station}
          range={stationRange}
          onPick={onPickCountry}
          onRange={setStationRange}
        />

        <Leaderboard countries={data?.countries ?? []} countryCount={data?.mix.countries ?? 0} />

        <footer className="foot">
          <span>source · freebuff.com/api/live</span>
          <span>5-minute sweeps · full history kept</span>
          <span>all points measured</span>
          <a href="https://freebuff.com/live" target="_blank" rel="noreferrer">
            original page ↗
          </a>
        </footer>
      </div>
    </>
  );
}
