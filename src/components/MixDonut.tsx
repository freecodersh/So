import type { CountrySlice } from "../lib/api";
import { countryName, flagEmoji } from "../data/countries";

const COLORS = [
  "var(--accent)",
  "var(--accent-2)",
  "#5b8cff",
  "var(--accent-3)",
  "var(--warn)",
  "var(--good)",
];

type Props = { countries: CountrySlice[]; countryCount: number };

export function MixDonut({ countries, countryCount }: Props) {
  const top = countries.slice(0, 6);
  const used = top.reduce((acc, c) => acc + c.share, 0);
  const rest = Math.max(0, 100 - used);
  const slices = [
    ...top.map((c, i) => ({ key: c.code, share: c.share, color: COLORS[i % COLORS.length] })),
  ];
  if (rest > 0.6) slices.push({ key: "OTHER", share: rest, color: "var(--track)" });

  const R = 52;
  const C = 2 * Math.PI * R;
  const gap = 2.4;
  let offset = 0;

  return (
    <section className="card fade" style={{ animationDelay: "180ms" }}>
      <div className="card-head">
        <span className="label">Where builders are</span>
        <span className="card-note">live mix</span>
      </div>
      <div className="mix-body">
        <div className="donut-wrap">
          <svg
            width="168"
            height="168"
            viewBox="0 0 168 168"
            role="img"
            aria-label="Country mix of live builders"
          >
            <circle
              cx="84"
              cy="84"
              r={R}
              fill="none"
              stroke="var(--donut-track)"
              strokeWidth="15"
            />
            {slices.map((s) => {
              const len = Math.max(0, (s.share / 100) * C - gap);
              const dash = `${len} ${C - len}`;
              const dashOffset = -offset;
              offset += (s.share / 100) * C;
              return (
                <circle
                  key={s.key}
                  cx="84"
                  cy="84"
                  r={R}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="15"
                  strokeDasharray={dash}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="butt"
                  transform="rotate(-90 84 84)"
                />
              );
            })}
          </svg>
          <div className="donut-center">
            <b>{countryCount}</b>
            <span>countries</span>
          </div>
        </div>

        <div className="mix-legend">
          {top.map((c, i) => (
            <div className="mix-item" key={c.code}>
              <span className="sw" style={{ background: COLORS[i % COLORS.length] }} />
              <span aria-hidden="true">{flagEmoji(c.code)}</span>
              <span>{countryName(c.code)}</span>
              <span className="val">{c.share.toFixed(1)}%</span>
            </div>
          ))}
          {rest > 0.6 && (
            <div className="mix-item">
              <span className="sw" style={{ background: "var(--track)" }} />
              <span style={{ color: "var(--muted)" }}>
                {Math.max(0, countryCount - top.length)} others
              </span>
              <span className="val">{rest.toFixed(1)}%</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
