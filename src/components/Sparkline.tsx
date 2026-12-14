type Props = { values: number[]; width?: number; height?: number };

/**
 * Tiny trend line for a leaderboard row. One sample renders as a dot instead of
 * nothing, because a fresh archive has only a handful of points.
 */
export function Sparkline({ values, width = 46, height = 20 }: Props) {
  if (!values || values.length === 0) {
    return <svg className="lb-spark" width={width} height={height} aria-hidden="true" />;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const rising = values[values.length - 1] >= values[0];
  const color = rising ? "var(--good)" : "var(--bad)";
  const yFor = (v: number) => height - 2 - ((v - min) / span) * (height - 4);

  if (values.length === 1) {
    return (
      <svg className="lb-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <circle cx={width - 2} cy={yFor(values[0])} r="1.7" fill={color} />
      </svg>
    );
  }

  const stepX = width / (values.length - 1);
  const pts = values.map((v, i) => [i * stepX, yFor(v)] as const);
  const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];

  return (
    <svg
      className="lb-spark"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity="0.85"
      />
      <circle cx={last[0]} cy={last[1]} r="1.6" fill={color} />
    </svg>
  );
}
