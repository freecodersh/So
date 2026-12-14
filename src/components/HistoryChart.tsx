import { useMemo, useRef, useState, type PointerEvent } from "react";
import type { HistoryPoint, Range } from "../lib/api";
import { clock, compact, nf, smoothPath } from "../lib/format";

const W = 900;
const H = 268;
const PAD = { top: 16, right: 16, bottom: 26, left: 48 };

type Props = { history: HistoryPoint[]; range: Range };

export function HistoryChart({ history, range }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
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

    return { points, yTicks, xTicks, seededPoints, realPoints, area, y, t0, t1, lo, hi };
  }, [history]);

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

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Live builders over time"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="70%" stopColor="var(--accent-2)" stopOpacity="0.07" />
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
        />

        {model.points.map((p, i) =>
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
              stroke="var(--accent)" strokeOpacity="0.45"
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
          <small>
            {clock(active.t, true)} · {active.seeded ? "estimated" : "sampled"}
          </small>
        </div>
      )}
    </div>
  );
}
