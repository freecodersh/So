import { useMemo, useState, type PointerEvent } from "react";
import type { HistoryPoint, Range } from "../lib/api";
import { clock, compact, nf, smoothPath } from "../lib/format";

const W = 900;
const H = 268;
const PAD = { top: 16, right: 46, bottom: 26, left: 48 };

export type OverlaySeries = { code: string; points: { t: number; v: number }[] };

type Props = {
  history: HistoryPoint[];
  range: Range;
  overlays?: OverlaySeries[];
  /** Show the right-hand axis for overlays. */
  dualAxis?: boolean;
};

/** Distinct line colours for country overlays, independent of the accent palette. */
export const OVERLAY_COLORS = ["#6fe3ff", "#ffc46b", "#ff8ec4", "#5ef2b0", "#bda4ff", "#ff9270"];

export function HistoryChart({ history, range, overlays = [], dualAxis = false }: Props) {
  const [hover, setHover] = useState<number | null>(null);

  const model = useMemo(() => {
    if (history.length === 0) return null;
    const t0 = history[0].t;
    const t1 = Math.max(history[history.length - 1].t, t0 + 3_600_000);
    const values = history.map((p) => p.total);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const pad = Math.max(24, (hi - lo) * 0.22);
    lo = Math.max(0, lo - pad);
    hi = hi + pad;
    const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
    const points = history.map((p) => ({ ...p, px: x(p.t), py: y(p.total) }));

    const ticksY = 4;
    const yTicks = Array.from({ length: ticksY + 1 }, (_, i) => lo + ((hi - lo) * i) / ticksY);

    const ticksX = 5;
    const xTicks = Array.from({ length: ticksX + 1 }, (_, i) => t0 + ((t1 - t0) * i) / ticksX);

    const seededPoints = points
      .filter((p) => p.seeded)
      .map((p) => [p.px, p.py] as [number, number]);
    const firstReal = points.findIndex((p) => !p.seeded);
    const realPoints =
      firstReal > 0
        ? points.slice(firstReal - 1).map((p) => [p.px, p.py] as [number, number])
        : points.map((p) => [p.px, p.py] as [number, number]);

    const area = `${smoothPath(points.map((p) => [p.px, p.py] as [number, number]))} L${points[points.length - 1].px},${H - PAD.bottom} L${points[0].px},${H - PAD.bottom} Z`;

    // Overlays share the x axis but get their own y scale (country counts are far
    // smaller than the global total), so they stay legible without lying.
    const maxOverlay = Math.max(
      1,
      ...overlays.flatMap((s) => s.points.map((p) => p.v)),
    );
    const yRight = (v: number) => PAD.top + (1 - v / (maxOverlay * 1.12)) * (H - PAD.top - PAD.bottom);
    const drawn = overlays.map((s) => ({
      code: s.code,
      pts: s.points
        .filter((p) => p.t >= t0 - 1 && p.t <= t1 + 1)
        .map((p) => ({ t: p.t, v: p.v, px: x(p.t), py: yRight(p.v) })),
    }));

    return {
      points,
      yTicks,
      xTicks,
      seededPoints,
      realPoints,
      area,
      y,
      t0,
      t1,
      lo,
      hi,
      maxOverlay,
      yRight,
      drawn,
    };
  }, [history, overlays]);

  if (!model) {
    return (
      <div className="panel-pad" style={{ color: "var(--dim)", font: "500 12px/1.6 var(--mono)" }}>
        Collecting the first samples…
      </div>
    );
  }

  const active = hover !== null ? model.points[hover] : null;

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    const relX = ((event.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestDist = Infinity;
    model.points.forEach((p, i) => {
      const dist = Math.abs(p.px - relX);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    setHover(best);
  };

  // nearest overlay sample to the hovered time
  const overlayAtHover = active
    ? model.drawn
        .map((s) => {
          let best: { v: number } | null = null;
          let dist = Infinity;
          for (const p of s.pts) {
            const d = Math.abs(p.t - active.t);
            if (d < dist) {
              dist = d;
              best = p;
            }
          }
          return { code: s.code, v: best?.v ?? null };
        })
        .filter((s) => s.v !== null)
    : [];

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Live builders over time, with per-country overlays"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="70%" stopColor="var(--accent-2)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="lineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--accent-2)" />
            <stop offset="55%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="var(--accent-3)" />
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
                x={PAD.left - 10}
                y={yy + 3.5}
                textAnchor="end"
                fill="var(--dim)"
                fontSize="10"
                fontFamily="var(--mono)"
                letterSpacing="0.04em"
              >
                {compact(Math.round(v))}
              </text>
            </g>
          );
        })}

        {model.xTicks.map((t, i) => (
          <text
            key={i}
            x={PAD.left + ((t - model.t0) / (model.t1 - model.t0)) * (W - PAD.left - PAD.right)}
            y={H - 7}
            textAnchor={i === 0 ? "start" : i === model.xTicks.length - 1 ? "end" : "middle"}
            fill="var(--dim)"
            fontSize="10"
            fontFamily="var(--mono)"
            letterSpacing="0.04em"
          >
            {range === "all" || range > 48
              ? new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
              : clock(t)}
          </text>
        ))}

        <path d={model.area} fill="url(#areaFill)" />

        {model.seededPoints.length > 1 && (
          <path
            d={smoothPath(model.seededPoints)}
            fill="none"
            stroke="var(--accent-3)"
            strokeOpacity="0.55"
            strokeWidth="1.6"
            strokeDasharray="4 5"
            vectorEffect="non-scaling-stroke"
          />
        )}

        <path
          d={smoothPath(model.realPoints)}
          fill="none"
          stroke="url(#lineGrad)"
          strokeWidth="2.4"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity={model.drawn.length ? 0.4 : 1}
        />

        {/* country overlays, right-hand scale */}
        {dualAxis &&
          model.drawn.map((s, i) => {
            const color = OVERLAY_COLORS[i % OVERLAY_COLORS.length];
            if (s.pts.length === 0) return null;
            return (
              <g key={s.code}>
                <path
                  d={smoothPath(s.pts.map((p) => [p.px, p.py] as [number, number]))}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  opacity="0.92"
                />
                <circle
                  cx={s.pts[s.pts.length - 1].px}
                  cy={s.pts[s.pts.length - 1].py}
                  r="2.6"
                  fill={color}
                />
              </g>
            );
          })}

        {/* right axis labels for the overlay scale */}
        {dualAxis &&
          model.drawn.length > 0 &&
          [0, 0.5, 1].map((f) => {
            const v = model.maxOverlay * f;
            return (
              <text
                key={f}
                x={W - PAD.right + 8}
                y={model.yRight(v) + 3.5}
                textAnchor="start"
                fill="var(--dim)"
                fontSize="9"
                fontFamily="var(--mono)"
                letterSpacing="0.04em"
                opacity="0.75"
              >
                {compact(Math.round(v))}
              </text>
            );
          })}

        {!dualAxis &&
          model.points.map((p, i) =>
            p.seeded ? null : (
              <circle
                key={p.t}
                cx={p.px}
                cy={p.py}
                r="2.4"
                fill="var(--accent)"
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
            ),
          )}

        {active && (
          <g>
            <line
              x1={active.px}
              x2={active.px}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke="var(--accent)"
              strokeOpacity="0.4"
              strokeDasharray="3 3"
            />
            {!dualAxis && (
              <circle
                cx={active.px}
                cy={active.py}
                r="5.5"
                fill="var(--panel)"
                stroke="var(--accent)"
                strokeWidth="2"
              />
            )}
          </g>
        )}
      </svg>

      {active && (
        <div
          className="chart-tip"
          style={{
            left: `${(active.px / W) * 100}%`,
            top: `${Math.max(6, (active.py / H) * 100 - 2)}%`,
          }}
        >
          {nf.format(active.total)} live
          <small>{clock(active.t, true)}</small>
          {overlayAtHover.length > 0 && (
            <span className="tip-list">
              {overlayAtHover.map((s, i) => (
                <span key={s.code}>
                  <i style={{ background: OVERLAY_COLORS[i % OVERLAY_COLORS.length] }} />
                  {s.code} {nf.format(s.v as number)}
                </span>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
