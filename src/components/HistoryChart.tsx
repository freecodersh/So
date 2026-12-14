import { useMemo, useState, type PointerEvent } from "react";
import type { HistoryPoint, Range } from "../lib/api";
import { clock, compact, nf, smoothPath } from "../lib/format";

const W = 900;
const H = 268;
const PAD = { top: 16, right: 16, bottom: 26, left: 48 };

/** One stacked series: top countries plus the aggregated remainder. */
export type StackData = {
  codes: string[];
  t: number[];
  v: number[][];
  other: number[];
};

type Props = {
  history: HistoryPoint[];
  range: Range;
  stack?: StackData | null;
  /** Country code (or "__other") the reader is inspecting. */
  focus?: string | null;
  onFocus?: (code: string | null) => void;
};

/** Band colours, ordered to stay distinguishable from their neighbours. */
export const BAND_COLORS = [
  "#6fe3ff",
  "#ffc46b",
  "#ff8ec4",
  "#5ef2b0",
  "#bda4ff",
  "#ff9270",
  "#7fb2ff",
  "#e8d96b",
  "#c78bff",
  "#4fd6b8",
  "#ffa8e2",
  "#b3e86b",
  "#6fa0e8",
  "#ff7a5c",
  "#8ff0dc",
  "#d9b8ff",
  "#f2d16b",
  "#78c6a3",
  "#ff9f7a",
  "#9fb4c9",
];

export const OTHER_CODE = "__other";
export const OTHER_COLOR = "#6b7f96";

export const bandColor = (code: string, codes: string[]) =>
  code === OTHER_CODE
    ? OTHER_COLOR
    : BAND_COLORS[Math.max(0, codes.indexOf(code)) % BAND_COLORS.length];

export function HistoryChart({ history, range, stack = null, focus = null, onFocus }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const [hoverBand, setHoverBand] = useState<string | null>(null);

  const model = useMemo(() => {
    if (history.length === 0) return null;
    const t0 = history[0].t;
    const t1 = Math.max(history[history.length - 1].t, t0 + 3_600_000);
    const values = history.map((p) => p.total);
    const codes = stack?.codes ?? [];
    const stacking = codes.length > 0;

    // A stack needs an honest zero baseline; the plain line zooms for small swings.
    let lo = 0;
    let hi = Math.max(...values);
    if (stacking) {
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

    // Align the matrix onto the history grid: exact bucket matches are the norm,
    // with a nearest-bucket fallback for merged long ranges.
    const rows: { vals: number[]; other: number; total: number }[] = [];
    if (stacking && stack) {
      const times = stack.t;
      for (const h of history) {
        let idx = times.indexOf(h.t);
        if (idx < 0) {
          let dist = Infinity;
          times.forEach((tt, i) => {
            const d = Math.abs(tt - h.t);
            if (d < dist) {
              dist = d;
              idx = i;
            }
          });
          if (dist > 15 * 60_000) idx = -1;
        }
        const vals = idx >= 0 ? stack.v.map((row) => row[idx] ?? 0) : codes.map(() => 0);
        const other = idx >= 0 ? (stack.other[idx] ?? 0) : 0;
        rows.push({ vals, other, total: h.total });
      }
    }

    /** Straight-edged band: smoothing stacked areas lets one slip under the next. */
    const bandPath = (top: number[], bot: number[]) => {
      const up = points.map(
        (p, i) => `${i === 0 ? "M" : "L"}${p.px.toFixed(1)},${y(top[i]).toFixed(1)}`,
      );
      const down = points
        .map((p, i) => ({ p, i }))
        .reverse()
        .map(({ p, i }) => `L${p.px.toFixed(1)},${y(bot[i]).toFixed(1)}`);
      return `${up.join(" ")} ${down.join(" ")} Z`;
    };

    const cum = (rowIndex: number, upTo: number) =>
      rows[rowIndex].vals.slice(0, upTo).reduce((a, b) => a + b, 0);

    const bands = codes.map((code, k) => {
      const top = rows.map((_, i) => cum(i, k + 1));
      const bot = rows.map((_, i) => cum(i, k));
      const last = rows.length ? rows[rows.length - 1] : null;
      const value = last ? last.vals[k] : 0;
      return {
        code,
        color: BAND_COLORS[k % BAND_COLORS.length],
        d: bandPath(top, bot),
        value,
        topV: top.length ? top[top.length - 1] : 0,
        botV: bot.length ? bot[bot.length - 1] : 0,
        share: last && last.total ? value / last.total : 0,
      };
    });

    // "Other" closes the stack onto the total line.
    const otherBand = {
      code: OTHER_CODE,
      color: OTHER_COLOR,
      d: bandPath(
        rows.map((row) => row.total),
        rows.map((_, i) => cum(i, codes.length)),
      ),
      value: rows.length ? rows[rows.length - 1].other : 0,
      topV: rows.length ? rows[rows.length - 1].total : 0,
      botV: rows.length ? cum(rows.length - 1, codes.length) : 0,
      share: rows.length && rows[rows.length - 1].total
        ? rows[rows.length - 1].other / rows[rows.length - 1].total
        : 0,
    };

    /** Band under a point in chart space — thin areas are hard to hit exactly. */
    const bandAt = (px: number, py: number): string | null => {
      if (!stacking || rows.length === 0) return null;
      let idx = 0;
      let dist = Infinity;
      points.forEach((p, i) => {
        const d = Math.abs(p.px - px);
        if (d < dist) {
          dist = d;
          idx = i;
        }
      });
      const row = rows[idx];
      const value = lo + (1 - (py - PAD.top) / (H - PAD.top - PAD.bottom)) * (hi - lo);
      let bot = 0;
      for (let k = 0; k < codes.length; k += 1) {
        const top = bot + (row.vals[k] ?? 0);
        if (value >= bot && value <= top) return codes[k];
        bot = top;
      }
      if (value >= bot && value <= row.total) return OTHER_CODE;
      return null;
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
      stacking,
      rows,
      bands,
      otherBand,
      bandAt,
    };
  }, [history, stack]);

  if (!model) {
    return (
      <div className="panel-pad" style={{ color: "var(--dim)", font: "500 12px/1.6 var(--mono)" }}>
        Collecting the first samples…
      </div>
    );
  }

  const active = hover !== null ? model.points[hover] : null;
  const activeRow = hover !== null && model.stacking ? model.rows[hover] : null;
  const focusBand = focus
    ? focus === OTHER_CODE
      ? model.otherBand
      : model.bands.find((b) => b.code === focus)
    : null;

  const toChart = (event: { clientX: number; clientY: number; currentTarget: SVGSVGElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * W,
      y: ((event.clientY - rect.top) / rect.height) * H,
    };
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const { x: relX, y: relY } = toChart(event);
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
    setHoverBand(model.bandAt(relX, relY));
  };

  /** A click anywhere inside a band pins it. Clicks on empty space are ignored so a
   *  near-miss never clears the readout by accident; the × does that. */
  const onClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const { x: relX, y: relY } = toChart(event);
    const code = model.bandAt(relX, relY);
    if (!code) return;
    onFocus?.(code === focus ? null : code);
  };

  const pick = (code: string) => () => onFocus?.(focus === code ? null : code);

  const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={
          model.stacking
            ? "Live builders over time, with the top countries stacked as area bands"
            : "Live builders over time"
        }
        onPointerMove={onMove}
        onPointerLeave={() => {
          setHover(null);
          setHoverBand(null);
        }}
        onClick={onClick}
        style={{ cursor: model.stacking ? "pointer" : undefined }}
      >
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={model.stacking ? "0.1" : "0.28"} />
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

        {!model.stacking && <path d={model.area} fill="url(#areaFill)" />}

        {/* stacked bands; clicking one pins its share of the live total */}
        {model.stacking && (
          <g className="bands">
            {[...model.bands, model.otherBand].map((b) => {
              const dim = focus !== null && focus !== b.code;
              const lit = focus === b.code || hoverBand === b.code;
              return (
                <path
                  key={b.code}
                  d={b.d}
                  fill={b.color}
                  fillOpacity={dim ? 0.1 : lit ? 0.55 : 0.36}
                  stroke={b.color}
                  strokeOpacity={dim ? 0.18 : 0.9}
                  strokeWidth={lit ? 1.6 : 1}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  data-band={b.code}
                  className="band"
                  style={{ pointerEvents: "none" }}
                  role="button"
                  tabIndex={0}
                  aria-label={`${b.code === OTHER_CODE ? "Other countries" : b.code}, ${pct(b.share)} of live`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") pick(b.code)();
                  }}
                />
              );
            })}
          </g>
        )}

        {model.stacking && focusBand && (
          <text
            className="band-label"
            x={W - PAD.right - 6}
            y={(model.y(focusBand.topV) + model.y(focusBand.botV)) / 2 + 3.5}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--mono)"
            fontWeight="700"
            letterSpacing="0.06em"
            fill={focusBand.color}
            stroke="var(--panel-solid)"
            strokeWidth="3"
            paintOrder="stroke"
          >
            {focusBand.code === OTHER_CODE ? "OTHER" : focusBand.code} {pct(focusBand.share)}
          </text>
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

        {!model.stacking &&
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
          {model.stacking && activeRow && (
            <span className="tip-list">
              {model.bands.map((b, i) => (
                <span key={b.code} className={focus && focus !== b.code ? "faded" : undefined}>
                  <i style={{ background: b.color }} />
                  {b.code} {pct(activeRow.total ? (activeRow.vals[i] ?? 0) / activeRow.total : 0)}
                </span>
              ))}
              <span className={focus && focus !== OTHER_CODE ? "faded" : undefined}>
                <i style={{ background: OTHER_COLOR }} />
                other {pct(activeRow.total ? activeRow.other / activeRow.total : 0)}
              </span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
