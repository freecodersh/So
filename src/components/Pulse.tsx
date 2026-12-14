import type { HistoryPoint } from "../lib/api";
import { compact, nf } from "../lib/format";

type Props = {
  total: number;
  low: number | null;
  high: number | null;
  avg: number | null;
  history: HistoryPoint[];
};

const SIZE = 138;
const R = 54;
const START = 135;
const SWEEP = 270;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(from: number, to: number, r = R) {
  const c = SIZE / 2;
  const a = polar(c, c, r, from);
  const b = polar(c, c, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

/** Circular range gauge: where the live count sits between the window low and high. */
export function Pulse({ total, low, high, avg, history }: Props) {
  const c = SIZE / 2;
  const span = high !== null && low !== null ? Math.max(1, high - low) : 1;
  const clamped = Math.min(1, Math.max(0, (total - (low ?? total)) / span));
  const angle = START + clamped * SWEEP;

  const ticks = Array.from({ length: 45 }, (_, i) => {
    const deg = START + (i / 44) * SWEEP;
    const lit = i / 44 <= clamped;
    const outer = polar(c, c, R + 13, deg);
    const inner = polar(c, c, R + (i % 5 === 0 ? 5 : 8), deg);
    return { inner, outer, lit, major: i % 5 === 0 };
  });

  const needleEnd = polar(c, c, R - 12, angle);
  const needleBase = polar(c, c, 12, angle + 180);

  // trend of the last few samples drives the needle colour
  const tail = history.slice(-6);
  const rising = tail.length > 1 ? tail[tail.length - 1].total >= tail[0].total : true;

  return (
    <div className="gauge-body">
      <div className="gauge-wrap">
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Load against window range">
          <path d={arcPath(START, START + SWEEP)} fill="none" stroke="var(--track)" strokeWidth={7} strokeLinecap="round" />
          <path
            d={arcPath(START, START + Math.max(SWEEP * clamped, 1))}
            fill="none"
            stroke="url(#gaugeGrad)"
            strokeWidth={7}
            strokeLinecap="round"
          />
          <defs>
            <linearGradient id="gaugeGrad" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--accent-2)" />
              <stop offset="100%" stopColor="var(--accent)" />
            </linearGradient>
          </defs>

          {ticks.map((t, i) => (
            <line
              key={i}
              x1={t.inner.x}
              y1={t.inner.y}
              x2={t.outer.x}
              y2={t.outer.y}
              stroke={t.lit ? "var(--accent)" : "var(--track)"}
              strokeOpacity={t.lit ? (t.major ? 0.85 : 0.5) : 0.7}
              strokeWidth={t.major ? 1.3 : 0.8}
            />
          ))}

          <line
            x1={needleBase.x}
            y1={needleBase.y}
            x2={needleEnd.x}
            y2={needleEnd.y}
            stroke={rising ? "var(--good)" : "var(--bad)"}
            strokeWidth={2}
            strokeLinecap="round"
            opacity={0.9}
          />
          <circle cx={c} cy={c} r={3.2} fill={rising ? "var(--good)" : "var(--bad)"} />
          <circle cx={c} cy={c} r={R} fill="none" stroke="var(--line)" strokeWidth={1} />
        </svg>
        <div className="gauge-center">
          <b>{compact(total)}</b>
          <span>live</span>
        </div>
      </div>

      <div className="gauge-read">
        <div className="readout">
          <span>floor</span>
          <b>{low !== null ? nf.format(low) : "—"}</b>
        </div>
        <div className="readout">
          <span>mean</span>
          <b>{avg !== null ? nf.format(avg) : "—"}</b>
        </div>
        <div className="readout">
          <span>ceiling</span>
          <b>{high !== null ? nf.format(high) : "—"}</b>
        </div>
      </div>
    </div>
  );
}
