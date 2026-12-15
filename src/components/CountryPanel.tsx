import { useMemo, useState, type PointerEvent } from "react";
import type { CountryDetail, Range } from "../lib/api";
import { clock, nf, signed, smoothPath } from "../lib/format";
import { COUNTRY_INFO, countryName, flagEmoji } from "../data/countries";

type Props = {
  code: string;
  /** True while the panel is showing the auto-detected viewer country. */
  auto: boolean;
  detail: CountryDetail | null;
  range: Range;
  onPick: (code: string) => void;
  onRange: (range: Range) => void;
};

type Mode = "count" | "share";

const W = 460;
const H = 148;
const PAD = { top: 12, right: 12, bottom: 20, left: 40 };

const STATION_RANGES: { label: string; range: Range }[] = [
  { label: "24H", range: 24 },
  { label: "3D", range: 72 },
  { label: "7D", range: 168 },
  { label: "ALL", range: "all" },
];

/** Every country we know a name for, alphabetical, for the station picker. */
const OPTIONS = Object.keys(COUNTRY_INFO)
  .map((code) => ({ code, name: COUNTRY_INFO[code].name }))
  .sort((a, b) => a.name.localeCompare(b.name));

/**
 * Dedicated station panel for one country. Opens on the viewer's own region and
 * can be switched to any country; has its own range tabs so you can look past the
 * last 24 hours independently of the main chart, and switches between raw builder
 * counts and percent share of the global total.
 */
export function CountryPanel({ code, auto, detail, range, onPick, onRange }: Props) {
  const [mode, setMode] = useState<Mode>("count");
  const [hover, setHover] = useState<number | null>(null);

  const data = detail && detail.code === code ? detail : null;
  const name = countryName(code);

  const model = useMemo(() => {
    if (!data || data.points.length === 0) return null;
    const pts = data.points;
    const values = pts.map((p) => (mode === "share" ? (p.total > 0 ? (p.v / p.total) * 100 : 0) : p.v));
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    // Share moves in tiny fractions of a percent; keep a small floor on the span so
    // the line does not look like a mountain range.
    const minSpan = mode === "share" ? 0.4 : 8;
    let lo = rawMin - Math.max(minSpan, (rawMax - rawMin) * 0.2);
    let hi = rawMax + Math.max(minSpan, (rawMax - rawMin) * 0.2);
    lo = Math.max(0, lo);
    if (hi - lo < 1e-6) hi = lo + 1;

    const t0 = pts[0].t;
    const t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
    const x = (t: number) => PAD.left + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);

    const drawn = pts.map((p, i) => ({
      t: p.t,
      v: values[i],
      raw: p.v,
      share: p.total > 0 ? (p.v / p.total) * 100 : 0,
      px: x(p.t),
      py: y(values[i]),
    }));

    const line = smoothPath(drawn.map((p) => [p.px, p.py] as [number, number]));
    const area = `${line} L${drawn[drawn.length - 1].px.toFixed(1)},${H - PAD.bottom} L${drawn[0].px.toFixed(1)},${
      H - PAD.bottom
    } Z`;

    const fmt = (v: number) => (mode === "share" ? `${v.toFixed(2)}%` : nf.format(Math.round(v)));
    const ticksY = 3;
    const yTicks = Array.from({ length: ticksY + 1 }, (_, i) => lo + ((hi - lo) * i) / ticksY);

    return { drawn, line, area, fmt, yTicks, y, lo, hi, t0: pts[0].t, t1: pts[pts.length - 1].t };
  }, [data, mode]);

  const active = model && hover !== null ? model.drawn[hover] : null;
  const delta = data?.delta ?? null;
  const dir = delta === null || delta === 0 ? null : delta > 0 ? "up" : "down";
  const isLong = range === "all" || range > 48;

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!model) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = ((event.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let dist = Infinity;
    model.drawn.forEach((p, i) => {
      const d = Math.abs(p.px - relX);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    setHover(best);
  };

  return (
    <section className="card station-card fade" style={{ animationDelay: "150ms" }}>
      <div className="card-head">
        <span className="label">Country station</span>
        <span className="card-note">
          {auto ? "auto · your region" : "selected"} · {range === "all" ? "all time" : `last ${range}h`}
        </span>
        <div className="seg station-seg station-range" role="group" aria-label="Station range">
          {STATION_RANGES.map((r) => (
            <button
              key={String(r.range)}
              type="button"
              aria-pressed={range === r.range}
              onClick={() => onRange(r.range)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="station-body">
        <div className="station-main">
          <div className="station-id">
            <span className="flag station-flag" aria-hidden="true">
              {flagEmoji(code)}
            </span>
            <div className="station-id-text">
              <select
                className="station-select"
                value={code}
                onChange={(event) => onPick(event.target.value)}
                aria-label="Choose a country"
                title="Choose any country"
              >
                {OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.name} ({o.code})
                  </option>
                ))}
                {!COUNTRY_INFO[code] && <option value={code}>{name} ({code})</option>}
              </select>
              <small>
                {data
                  ? data.rank
                    ? `#${data.rank} of ${data.countryCount} countries · ${data.updatedAt ? clock(data.updatedAt) : "—"}`
                    : `outside the latest sweep · ${data.countryCount} countries reporting`
                  : "loading samples…"}
              </small>
            </div>
          </div>

          <div className="station-live">
            <span className="station-num">{data ? nf.format(data.live) : "—"}</span>
            <span className={`delta ${dir ?? ""}`}>
              {!data ? "syncing" : delta === null ? "awaiting next sample" : `${signed(delta)} vs last sample`}
            </span>
          </div>

          <div className="station-share">
            <div className="station-share-head">
              <span className="label">Share of everyone online</span>
              <b>{data ? `${data.share.toFixed(2)}%` : "—"}</b>
            </div>
            <div
              className="station-meter"
              role="img"
              aria-label={data ? `${data.share.toFixed(2)} percent of live builders` : "share loading"}
            >
              <i style={{ width: `${Math.max(1.5, Math.min(100, data?.share ?? 0))}%` }} />
            </div>
          </div>

          <div className="station-stats">
            <div>
              <span>window low</span>
              <b>{data?.stats.low !== null && data?.stats.low !== undefined ? nf.format(data.stats.low) : "—"}</b>
            </div>
            <div>
              <span>window mean</span>
              <b>{data?.stats.avg !== null && data?.stats.avg !== undefined ? nf.format(data.stats.avg) : "—"}</b>
            </div>
            <div>
              <span>window peak</span>
              <b>{data?.stats.high !== null && data?.stats.high !== undefined ? nf.format(data.stats.high) : "—"}</b>
            </div>
            <div>
              <span>sampled</span>
              <b>{data ? data.stats.samples : "—"}</b>
            </div>
          </div>
        </div>

        <div className="station-chart">
          <div className="station-chart-bar">
            <span className="label">
              {mode === "share" ? `Share of live · ${name}` : `Builders in ${name}`}
            </span>
            <div className="seg station-seg" role="group" aria-label="Chart measure">
              <button type="button" aria-pressed={mode === "count"} onClick={() => setMode("count")}>
                builders
              </button>
              <button type="button" aria-pressed={mode === "share"} onClick={() => setMode("share")}>
                share %
              </button>
            </div>
          </div>

          {model ? (
            <>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                role="img"
                aria-label={
                  mode === "share"
                    ? `${name}'s share of live builders over time`
                    : `Live builders in ${name} over time`
                }
                onPointerMove={onMove}
                onPointerLeave={() => setHover(null)}
              >
                <defs>
                  <linearGradient id="stationFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {model.yTicks.map((v, i) => {
                  const yy = model.y(v);
                  return (
                    <g key={i}>
                      <line
                        x1={PAD.left}
                        x2={W - PAD.right}
                        y1={yy}
                        y2={yy}
                        stroke="var(--line)"
                        strokeDasharray={i === 0 ? "0" : "3 5"}
                      />
                      <text
                        x={PAD.left - 8}
                        y={yy + 3.5}
                        textAnchor="end"
                        fill="var(--dim)"
                        fontSize="9.5"
                        fontFamily="var(--mono)"
                        letterSpacing="0.04em"
                      >
                        {mode === "share" ? `${v.toFixed(1)}%` : nf.format(Math.round(v))}
                      </text>
                    </g>
                  );
                })}

                {model.drawn.length > 1 ? (
                  <>
                    <path d={model.area} fill="url(#stationFill)" />
                    <path
                      className="station-line"
                      d={model.line}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </>
                ) : null}

                {model.drawn.map((p, i) =>
                  model.drawn.length === 1 || i === model.drawn.length - 1 ? (
                    <circle
                      key={p.t}
                      cx={p.px}
                      cy={p.py}
                      r={model.drawn.length === 1 ? 3.2 : 2.6}
                      fill="var(--accent)"
                    />
                  ) : null,
                )}

                <text
                  x={PAD.left}
                  y={H - 6}
                  fill="var(--dim)"
                  fontSize="9.5"
                  fontFamily="var(--mono)"
                  letterSpacing="0.04em"
                  textAnchor="start"
                >
                  {isLong
                    ? new Date(model.t0).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
                    : clock(model.t0)}
                </text>
                <text
                  x={W - PAD.right}
                  y={H - 6}
                  fill="var(--dim)"
                  fontSize="9.5"
                  fontFamily="var(--mono)"
                  letterSpacing="0.04em"
                  textAnchor="end"
                >
                  {isLong
                    ? new Date(model.t1).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
                    : clock(model.t1)}
                </text>

                {active && (
                  <g>
                    <line
                      x1={active.px}
                      x2={active.px}
                      y1={PAD.top}
                      y2={H - PAD.bottom}
                      stroke="var(--accent)"
                      strokeOpacity="0.45"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={active.px}
                      cy={active.py}
                      r="4.6"
                      fill="var(--panel)"
                      stroke="var(--accent)"
                      strokeWidth="2"
                    />
                  </g>
                )}
              </svg>

              {active && (
                <div
                  className="chart-tip station-tip"
                  style={{
                    left: `${(active.px / W) * 100}%`,
                    top: `${Math.max(4, (active.py / H) * 100)}%`,
                  }}
                >
                  {mode === "share" ? `${active.share.toFixed(2)}% of live` : `${nf.format(active.raw)} builders`}
                  <small>{clock(active.t, true)}</small>
                </div>
              )}
            </>
          ) : (
            <div className="station-empty">
              {data
                ? `No ${name} samples in this window yet.`
                : `Listening for ${name} samples…`}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
