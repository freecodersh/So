/**
 * Render smoke check: runs the real components through react-dom/server with a
 * live overview payload, so chart/leaderboard/donut paths are exercised without
 * a browser. Run with `bun scripts/render-check.tsx`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryChart } from "../src/components/HistoryChart";
import { Leaderboard } from "../src/components/Leaderboard";
import { MixDonut } from "../src/components/MixDonut";
import type { Overview } from "../src/lib/api";

const res = await fetch(`http://127.0.0.1:${process.env.API_PORT ?? 8787}/api/overview?hours=72`);
if (!res.ok) throw new Error(`overview ${res.status}`);
const data = (await res.json()) as Overview;

const checks: [string, boolean][] = [];
const chart = renderToStaticMarkup(<HistoryChart history={data.history} range="all" />);
checks.push(["chart draws a path", chart.includes("<path")]);
checks.push(["chart has measured line", chart.includes("url(#lineGrad)")]);
checks.push(["chart has estimate line", chart.includes("stroke-dasharray")]);
checks.push(["chart has axis labels", chart.includes("<text")]);

const board = renderToStaticMarkup(
  <Leaderboard countries={data.countries} countryCount={data.mix.countries} />,
);
checks.push(["leaderboard rows", (board.match(/class="lb-row"/g) ?? []).length >= 5]);
checks.push(["leaderboard names countries", /India|United States|Germany/.test(board)]);
checks.push(["leaderboard has sparklines", board.includes("lb-spark")]);

const mix = renderToStaticMarkup(
  <MixDonut countries={data.countries} countryCount={data.mix.countries} />,
);
checks.push(["donut slices", (mix.match(/stroke-dasharray/g) ?? []).length >= 3]);
checks.push(["donut total", mix.includes(String(data.mix.countries))]);

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed++;
}
console.log(
  `\n${checks.length - failed}/${checks.length} checks passed · ${data.total} live · ${data.history.length} points`,
);
if (failed) process.exit(1);
