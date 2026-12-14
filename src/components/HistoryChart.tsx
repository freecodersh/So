import { useMemo, useState, type PointerEvent } from "react";
import type { HistoryPoint, Range } from "../lib/api";
import { clock, compact, nf, smoothPath } from "../lib/format";

const W = 900;
const H = 268;
const PAD = { top: 16, right: 16, bottom: 26, left: 48 };

export type OverlaySeries = { code: string; points: { t: number; v: number }[] };

type Props = {
  history: HistoryPoint[];
  range: Range;
  overlays?: OverlaySeries[];
  /** Stack country series as area bands under the total line, zero-based axis. */
  bands?: boolean;
};

/** Distinct band colours for country overlays, independent of the accent palette. */
export const OVERLAY_COLORS = ["#6fe3ff", "#ffc46b", "#ff8ec4", "#5ef2b0", "#bda4ff", "#ff9270"];

const OTHER_COLOR = "#7c8ea6";

export const colorForIndex = (i: number) => OVERLAY_COLORS[i % OVERLAY_COLORS.length];

export function HistoryChart({ history, range, overlays = [], bands = false }: Props) {
  const [hover, setHover] = useState<number | null>(null);

  const model = useMemo(() => {
    if (history.length === 0) return null;
    const t0 = history[0].t;
    const t1 = Math.max(history[history.length - 1].t, t0 + 3_600_000);
    const values = history.map((p) => p.total);

    // Bands need a shared, honest zero baseline so areas are comparable; the plain
    // line keeps its zoomed scale for reading small swings.
    let lo = 0;
    let hi = Math.max(...values);
    if (bands) {
      hi = Math.max(1, hi) * 1.06;
    } else {
      const min = Math.min(...values);
      const pad = Math.max(24, (hi - min) * 0.22);
      lo = Math.max(0, min - pad);
      hi = hi + pad;
    }

    const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
    const points = history.map((p) => ({ ...p, px: x(p.t), py: y(p.total) }));

    const ticksY = 4;
    const yTicks = Array.from({ length: ticksY + 1 }, (_, i) => lo + ((hi - lo) * i) / ticksY);

    const ticksX = 5;
    const xTicks = Array.from({ length: ticksX + 1 }, (_, i) => t0 + ((t1 - t0) * i) / ticksX);

    const seededPoints = points.filter((p) => p.seeded).map((p) => [p.px, p.py] as [number, number]);
    const firstReal = points.findIndex((p) => !p.seeded);
    const realPoints =
      firstReal > 0
        ? points.slice(firstReal - 1).map((p) => [p.px, p.py] as [number, number])
        : points.map((p) => [p.px, p.py] as [number, number]);

    const area = `${smoothPath(points.map((p) => [p.px, p.py] as [number, number]))} L${
      points[points.length - 1].px
    },${H - PAD.bottom} L${points[0].px},${H - PAD.bottom} Z`;

    // Per-country values aligned to each history point. Series share the same
    // five-minute buckets as the total, so an exact timestamp match is normal.
    const lookups = overlays.map((s) => {
      const map = new Map<number, number>();
      for (const p of s.points) map.set(p.t, p.v);
      return { code: s.code, map, pts: s.points };
    });

    const valueAt = (map: Map<number, number>, t: number) => {
      const exact = map.get(t);
      if (exact !== undefined) return exact;
      let best = 0;
      let dist = Infinity;
      for (const [pt, v] of map) {
        const d = Math.abs(pt - t);
        if (d < dist) {
          dist = d;
          best = v;
        }
      }
      return dist <= 15 * 60_000 ? best : 0;
    };

    // Cumulative stack per point, plus the remainder band so the stack meets the
    // total line instead of stopping short.
    const stack = history.map((h) => {
      const vals = lookups.map((l) => valueAt(l.map, h.t));
      const sum = vals.reduce((a, b) => a + b, 0);
      const rest = Math.max(0, h.total - sum);
      return { t: h.t, vals, rest, sum, total: h.total };
    });

    const bandGeom = lookups.map((l, k) => {
      const cum = (i: number) =>
        stack[i].vals.slice(0, k).reduce((a, b) => a + b, 0);
      const top = stack.map((_, i) => cum(i) + stack[i].vals[k]);
      const bot = stack.map((_, i) => cum(i));
      return { code: l.code, top, bot };
    });

    const restGeom = {
      top: stack.map((s) => s.sum + s.rest),
      bot: stack.map((s) => s.sum),
    };

    /** Straight-edged band: smoothing stacked areas can push one under the next. */
    const bandPath = (top: number[], bot: number[]) => {
      const up = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.px.toFixed(1)},${y(top[i]).toFixed(1)}`);
      const down = points
        .map((p, i) => ({ p, i }))
        .reverse()
        .map(({ p, i }) => `L${p.px.toFixed(1)},${y(bot[i]).toFixed(1)}`);
      return `${up.join(" ")} ${down.join(" ")} Z`;
    };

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
      stack,
      bands: bandGeom.map((b, k) => ({
        code: b.code,
        color: colorForIndex(k),
        d: bandPath(b.top, b.bot),
        last: b.top[b.top.length - 1] - b.bot[b.bot.length - 1],
      })),
      other: { d: bandPath(restGeom.top, restGeom.bot), last: restGeom.top[restGeom.top.length - 1] - restGeom.bot[restGeom.bot.length - 1] },
    };
  }, [history, overlays, bands]);

  if (!model) {
    return (
      <div className="panel-pad" style={{ color: "var(--dim)", font: "500 12px/1.6 var(--mono)" }}>
        Collecting the first samples…
      </div>
    );
  }

  const active = hover !== null ? model.points[hover] : null;
  const activeStack = hover !== null ? model.stack[hover] : null;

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

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={
          bands
            ? "Live builders over time with countries stacked as area bands"
            : "Live builders over time"
        }
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={bands ? "0.1" : "0.28"} />
            <stop offset="70%" stopColor="var(--accent-2)" stopOpacity="0.05" />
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

        {!bands && <path d={model.area} fill="url(#areaFill)" />}

        {/* stacked country bands, drawn bottom-up so each sits on the previous */}
        {bands && (
          <g className="bands">
            {model.bands.map((b) => (
              <path
                key={b.code}
                d={b.d}
                fill={b.color}
                fillOpacity="0.34"
                stroke={b.color}
                strokeOpacity="0.85"
                strokeWidth="1.1"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                data-band={b.code}
              />
            ))}
            {model.other.last > 0.5 && (
              <path
                d={model.other.d}
                fill={OTHER_COLOR}
                fillOpacity="0.16"
                stroke={OTHER_COLOR}
                strokeOpacity="0.42"
                strokeWidth="1"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                data-band="__rest"
              />
            )}
          </g>
        )}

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
          className="total-line"
        />

        {!bands &&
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
              strokeOpacity="0.45"
              strokeDasharray="3 3"
            />
            <circle
              cx={active.px}
              cy={active.py}
              r="5.5"
              fill="var(--panel)"
              stroke="var(--accent)"
              strokeWidth="2"
            />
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
          {bands && activeStack && (
            <span className="tip-list">
              {model.bands.map((b, i) => (
                <span key={b.code}>
                  <i style={{ background: b.color }} />
                  {b.code} {nf.format(activeStack.vals[i] ?? 0)}
                </span>
              ))}
              {activeStack.rest > 0.5 && (
                <span>
                  <i style={{ background: OTHER_COLOR }} />
                  rest {nf.format(activeStack.rest)}
                </span>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
