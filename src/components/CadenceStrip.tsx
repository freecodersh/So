import type { HistoryPoint } from "../lib/api";
import { nf } from "../lib/format";

type Props = { history: HistoryPoint[]; limit?: number };

const CELLS = 60;

/**
 * Sample cadence strip: one cell per stored sample, brightness by the size of the
 * change, hue by direction. Gives the archive a heartbeat at a glance.
 */
export function CadenceStrip({ history, limit = CELLS }: Props) {
  const points = history.slice(-limit);
  const deltas = points.map((p, i) => (i === 0 ? 0 : p.total - points[i - 1].total));
  const magnitude = Math.max(1, ...deltas.map((d) => Math.abs(d)));

  // fill to a stable grid so the strip does not jump around while it grows
  const pad = Math.max(0, limit - points.length);
  const cells = [
    ...Array.from({ length: pad }, () => null),
    ...points.map((p, i) => ({ point: p, delta: deltas[i] })),
  ];

  const time = (t: number) =>
    new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="heat">
      <div className="heat-grid">
        {cells.map((cell, i) => {
          if (!cell) {
            return <span key={`pad-${i}`} className="heat-cell" style={{ opacity: 0.25 }} />;
          }
          const weight = Math.abs(cell.delta) / magnitude;
          const up = cell.delta >= 0;
          const tint = up ? "var(--accent)" : "var(--bad)";
          return (
            <span
              key={cell.point.t}
              className="heat-cell"
              title={`${time(cell.point.t)} · ${nf.format(cell.point.total)} live · ${
                cell.delta > 0 ? "+" : ""
              }${cell.delta}`}
              style={{
                background: `color-mix(in srgb, ${tint} ${Math.round(14 + weight * 78)}%, var(--track))`,
                boxShadow: weight > 0.55 ? `0 0 7px color-mix(in srgb, ${tint} 45%, transparent)` : undefined,
              }}
            />
          );
        })}
      </div>
      <div className="heat-key">
        <span>quiet</span>
        <i style={{ background: "var(--track)" }} />
        <i style={{ background: "color-mix(in srgb, var(--accent) 45%, var(--track))" }} />
        <i style={{ background: "var(--accent)" }} />
        <span>loud</span>
        <i style={{ background: "var(--bad)", marginLeft: 6 }} />
        <span>drop</span>
      </div>
    </div>
  );
}
