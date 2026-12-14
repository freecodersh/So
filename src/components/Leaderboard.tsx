import { useState } from "react";
import type { CountrySlice } from "../lib/api";
import { countryName, flagEmoji } from "../data/countries";
import { nf, signed } from "../lib/format";
import { Sparkline } from "./Sparkline";

type Props = { countries: CountrySlice[]; countryCount: number };

export function Leaderboard({ countries, countryCount }: Props) {
  const [sort, setSort] = useState<"size" | "momentum">("size");

  const rows = [...countries]
    .sort((a, b) =>
      sort === "size"
        ? b.count - a.count
        : b.count - (b.previous ?? b.count) - (a.count - (a.previous ?? a.count)),
    )
    .slice(0, 12);
  const max = Math.max(1, ...rows.map((r) => r.count));

  return (
    <section className="card fade" style={{ animationDelay: "120ms" }}>
      <div className="card-head">
        <span className="label">Country leaderboard</span>
        <div className="range-tabs" style={{ marginLeft: "auto" }}>
          <button aria-pressed={sort === "size"} onClick={() => setSort("size")}>
            Largest
          </button>
          <button aria-pressed={sort === "momentum"} onClick={() => setSort("momentum")}>
            Risers
          </button>
        </div>
        <span className="card-note">{countryCount} countries</span>
      </div>

      <div className="lb">
        <div className="lb-head">
          <span>#</span>
          <span />
          <span>Country</span>
          <span>Share of live</span>
          <span>Live</span>
          <span>Δ 5m</span>
          <span>48h</span>
        </div>
        {rows.map((row, i) => {
          const delta = row.previous === null ? null : row.count - row.previous;
          const cls = delta === null ? "flat" : delta > 0 ? "up" : delta < 0 ? "down" : "flat";
          return (
            <div className="lb-row" key={row.code}>
              <span className="lb-rank">{String(i + 1).padStart(2, "0")}</span>
              <span className="lb-flag" aria-hidden="true">
                {flagEmoji(row.code)}
              </span>
              <span className="lb-name" title={countryName(row.code)}>
                {countryName(row.code)}
                <small>{row.code}</small>
              </span>
              <div className="lb-track">
                <div className="lb-fill" style={{ width: `${(row.count / max) * 100}%` }} />
              </div>
              <span className="lb-count">{nf.format(row.count)}</span>
              <span className={`lb-delta ${cls}`}>{delta === null ? "—" : signed(delta)}</span>
              <Sparkline values={row.spark} />
            </div>
          );
        })}
        {rows.length === 0 && (
          <div
            style={{ color: "var(--dim)", font: "500 12px/1.6 var(--mono)", padding: "12px 8px" }}
          >
            Waiting for the first country sample…
          </div>
        )}
      </div>
    </section>
  );
}
