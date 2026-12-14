export const nf = new Intl.NumberFormat("en-US");

export function compact(n: number) {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return nf.format(n);
}

export function signed(n: number) {
  const v = Math.round(n);
  return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${nf.format(Math.abs(v))}`;
}

export function timeAgo(ts: number | null) {
  if (!ts) return "never";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return "just now";
  if (s < 90) return "1 min ago";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const h = Math.round(s / 3600);
  if (h < 36) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function clock(ts: number, withDate = false) {
  const d = new Date(ts);
  const base = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return withDate
    ? `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}, ${base}`
    : base;
}

/** Smooth SVG path through points (Catmull-Rom → cubic bezier). */
export function smoothPath(points: [number, number][]) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${points[0][0]},${points[0][1]}`;
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}
