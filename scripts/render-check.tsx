/**
 * Render smoke check: runs the real components through react-dom/server with a
 * live overview payload, so chart/leaderboard/donut paths are exercised without
 * a browser. Run with `bun scripts/render-check.tsx`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryChart } from "../src/components/HistoryChart";
import { Leaderboard } from "../src/components/Leaderboard";
import { MixDonut } from "../src/components/MixDonut";
import { Sparkline } from "../src/components/Sparkline";
import { Pulse } from "../src/components/Pulse";
import { CadenceStrip } from "../src/components/CadenceStrip";
import type { Overview } from "../src/lib/api";
import { compact } from "../src/lib/format";

/** Uses the running API when available, otherwise a fixture, so the check never needs a server. */
async function load(): Promise<{ data: Overview; source: string }> {
  try {
    const res = await fetch(
      `http://127.0.0.1:${process.env.API_PORT ?? 8787}/api/overview?hours=all`,
    );
    if (!res.ok) throw new Error(`overview ${res.status}`);
    return { data: (await res.json()) as Overview, source: "live API" };
  } catch {
    const now = Date.now();
    const codes = [
      "IN",
      "US",
      "DE",
      "ID",
      "FR",
      "IT",
      "GB",
      "NL",
      "PH",
      "IR",
      "ES",
      "BD",
      "NG",
      "PK",
    ];
    const history = Array.from({ length: 24 }, (_, i) => ({
      t: now - (23 - i) * 3_600_000,
      total: 7000 + Math.round(Math.sin(i / 3) * 320) + i * 4,
      seeded: false,
    }));
    const data: Overview = {
      total: history[history.length - 1].total,
      delta: history[history.length - 1].total - history[history.length - 2].total,
      deltaPct: 0.4,
      fetchedAt: now,
      stale: false,
      latestSampleAt: now,
      prevSampleAt: now - 3_600_000,
      history,
      countries: codes.map((code, i) => ({
        code,
        count: 1200 / (i + 1),
        previous: 1180 / (i + 1),
        share: 100 / codes.length,
        spark: history.slice(-6).map((h) => Math.round(h.total / (i + 4))),
      })),
      stats: { samples: 24, low: 6700, high: 7400, avg: 7100 },
      collection: { samples: 24, firstAt: now - 23 * 3_600_000, seeded: 0 },
      mix: { countries: 151, topShare: 63, others: 137 },
      rangeHours: null,
    };
    return { data, source: "fixture" };
  }
}

const { data, source } = await load();

const checks: [string, boolean][] = [];
const chart = renderToStaticMarkup(<HistoryChart history={data.history} range="all" />);
checks.push(["chart draws a path", chart.includes("<path")]);
checks.push(["chart has measured line", chart.includes("url(#lineGrad)")]);
checks.push(["chart has estimate line", chart.includes("stroke-dasharray")]);
checks.push(["chart has axis labels", chart.includes("<text")]);

// stacked band mode: one area per country, plus the remainder band, on a zero axis
const overlaySeries = data.countries.slice(0, 3).map((c, i) => ({
  code: c.code,
  points: data.history.map((h, j) => ({ t: h.t, v: Math.round(c.count * (0.9 + 0.05 * Math.sin(j + i))) })),
}));
const overlayChart = renderToStaticMarkup(
  <HistoryChart history={data.history} range={24} overlays={overlaySeries} bands />,
);
checks.push([
  "bands draw one area per country",
  (overlayChart.match(/data-band="(?!__rest)[A-Z]{2}"/g) ?? []).length === 3,
]);
checks.push(["bands fill with country colours", /fill="#6fe3ff"/.test(overlayChart)]);
checks.push(["bands close their area", (overlayChart.match(/ Z"/g) ?? []).length >= 3]);
checks.push(["bands keep the total line on top", overlayChart.includes('class="total-line"')]);
checks.push(["bands do not add a second axis", !overlayChart.includes('x="892"')]);

// zero baseline only when bands are on
const axisTicks = (markup: string) =>
  [...markup.matchAll(/text-anchor="end"[^>]*>([^<]+)</g)].map((m) => m[1].trim());
checks.push(["bands start the y axis at zero", axisTicks(overlayChart)[0].startsWith("0")]);
checks.push([
  "plain line keeps a zoomed axis",
  !axisTicks(chart)[0].startsWith("0") || axisTicks(chart)[0] !== axisTicks(overlayChart)[0],
]);

const board = renderToStaticMarkup(
  <Leaderboard countries={data.countries} countryCount={data.mix.countries} />,
);
checks.push(["leaderboard rows", (board.match(/class="lb-row"/g) ?? []).length >= 5]);
checks.push(["leaderboard names countries", /India|United States|Germany/.test(board)]);
checks.push(["leaderboard has sparklines", board.includes("lb-spark")]);
checks.push([
  "sparklines use theme colours",
  board.includes('stroke="var(--good)"') || board.includes('stroke="var(--bad)"'),
]);
checks.push(["no undefined colour vars", !/var\(--(lime|rose)\)/.test(board)]);
checks.push(["sparkline draws a line", /d="M0\.0,/.test(board)]);

const gauge = renderToStaticMarkup(
  <Pulse
    total={data.total}
    low={data.stats.low}
    high={data.stats.high}
    avg={data.stats.avg}
    history={data.history}
  />,
);
checks.push(["gauge draws ticks", (gauge.match(/<line/g) ?? []).length > 30]);
checks.push(["gauge shows live count", gauge.includes(compact(data.total))]);

const cadence = renderToStaticMarkup(<CadenceStrip history={data.history} />);
checks.push(["cadence strip cells", (cadence.match(/heat-cell/g) ?? []).length >= 20]);
checks.push(["cadence strip keys cells", cadence.includes("title=")]);

const onePoint = renderToStaticMarkup(<Sparkline values={[1205]} />);
checks.push(["single-sample spark shows a dot", onePoint.includes("<circle")]);
const noPoints = renderToStaticMarkup(<Sparkline values={[]} />);
checks.push(["empty spark renders nothing", !noPoints.includes("<path")]);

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
  `\n${checks.length - failed}/${checks.length} checks passed · ${data.total} live · ${data.history.length} points · ${source}`,
);
if (failed) process.exit(1);
