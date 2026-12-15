/**
 * Render smoke check: runs the real components through react-dom/server with a
 * live overview payload, so chart/leaderboard/donut paths are exercised without
 * a browser. Run with `bun scripts/render-check.tsx`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryChart, type StackData } from "../src/components/HistoryChart";
import { Leaderboard } from "../src/components/Leaderboard";
import { MixDonut } from "../src/components/MixDonut";
import { Sparkline } from "../src/components/Sparkline";
import { Pulse } from "../src/components/Pulse";
import { CadenceStrip } from "../src/components/CadenceStrip";
import { CountryPanel } from "../src/components/CountryPanel";
import { countryFromLocale } from "../src/lib/viewer";
import type { CountryDetail, Overview } from "../src/lib/api";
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

// stacked band mode: top 20 countries plus "other", closing on the total line.
// The overview only returns a top-14 list, so pad to 20 with plausible codes.
const extraCodes = ["PK", "RU", "JP", "KR", "MX", "AU", "PL", "VN", "NG", "IR", "AR", "UA"];
const topCodes = [
  ...data.countries.map((c) => c.code),
  ...extraCodes,
].slice(0, 20);
const stackData: StackData = {
  codes: topCodes,
  t: data.history.map((h) => h.t),
  v: topCodes.map((_, i) => {
    const base = data.countries[i % data.countries.length]?.count ?? 100;
    return data.history.map((_, j) => Math.round(base * (0.9 + 0.06 * Math.sin(j + i))));
  }),
  other: data.history.map((h, j) => {
    const top = topCodes.reduce((sum, _, i) => {
      const base = data.countries[i % data.countries.length]?.count ?? 100;
      return sum + Math.round(base * (0.9 + 0.06 * Math.sin(j + i)));
    }, 0);
    return Math.max(0, h.total - top);
  }),
};
const stacked = renderToStaticMarkup(
  <HistoryChart history={data.history} range={24} stack={stackData} />,
);
checks.push([
  "bands draw one area per country plus other",
  (stacked.match(/data-band="/g) ?? []).length === 21,
]);
checks.push(["bands name the remainder", stacked.includes('data-band="__other"')]);
checks.push(["bands close their area", (stacked.match(/ Z"/g) ?? []).length >= 21]);
checks.push(["bands keep the total line on top", stacked.includes('class="total-line"')]);

// zero baseline only in stacked mode
const axisTicks = (markup: string) =>
  [...markup.matchAll(/text-anchor="end"[^>]*>([^<]+)</g)].map((m) => m[1].trim());
checks.push(["bands start the y axis at zero", axisTicks(stacked)[0] === "0"]);
checks.push(["plain line keeps a zoomed axis", axisTicks(chart)[0] !== "0"]);

// clicking a band pins its share of the live total
const focused = renderToStaticMarkup(
  <HistoryChart history={data.history} range={24} stack={stackData} focus={topCodes[0]} />,
);
checks.push(["pinned band shows a percentage", /\d+\.\d%/.test(focused)]);
checks.push(["pinned band labels the band itself", focused.includes("band-label") && focused.includes(topCodes[0])]);

// Country station panel
const auDetail: CountryDetail = {
  code: "AU",
  rangeHours: 24,
  bucketMs: 300_000,
  live: 97,
  share: 1.54,
  rank: 13,
  countryCount: 147,
  previous: 99,
  delta: -2,
  total: data.total,
  updatedAt: data.latestSampleAt,
  stats: { samples: 12, low: 97, high: 161, avg: 131, peak: { t: data.history[0]?.t ?? 0, v: 161 } },
  points: data.history.slice(-12).map((h, i) => ({
    t: h.t,
    v: 100 + Math.round(20 * Math.sin(i)),
    total: h.total,
  })),
};
const station = renderToStaticMarkup(
  <CountryPanel code="AU" auto detail={auDetail} range={24} onPick={() => {}} onRange={() => {}} />,
);
checks.push(["country station shows the live count", station.includes(">97<")]);
checks.push(["country station shows rank and share", station.includes("#13") && station.includes("1.54%")]);
checks.push(["country station draws its chart", station.includes("url(#stationFill)") && station.includes("<path")]);
checks.push(["country station has a share meter", station.includes('class="station-meter"')]);
checks.push([
  "country station lists any country to pick",
  station.includes("<select") && station.includes("United States (US)") && station.includes("Australia (AU)"),
]);
checks.push([
  "country station has its own range tabs beyond 24h",
  station.includes('aria-label="Station range"') && station.includes(">3D<") && station.includes(">7D<") && station.includes(">ALL<"),
]);
checks.push(["country station labels auto region", station.includes("auto · your region")]);
const stationPicked = renderToStaticMarkup(
  <CountryPanel
    code="BR"
    auto={false}
    detail={{ ...auDetail, code: "BR", live: 412, share: 4.2, rank: 4, points: auDetail.points.map((p) => ({ ...p, v: p.v * 3 })) }}
    range={168}
    onPick={() => {}}
    onRange={() => {}}
  />,
);
checks.push([
  "country station switches country and range",
  stationPicked.includes("Brazil") && stationPicked.includes(">412<") && stationPicked.includes("last 168h") && stationPicked.includes("selected"),
]);
const auEmpty = renderToStaticMarkup(
  <CountryPanel code="AU" auto detail={null} range={24} onPick={() => {}} onRange={() => {}} />,
);
checks.push(["country station handles no data", auEmpty.includes("Listening for Australia samples")]);
const auNoPoints = renderToStaticMarkup(
  <CountryPanel
    code="AU"
    auto
    detail={{ ...auDetail, points: [], stats: { ...auDetail.stats, samples: 0 } }}
    range={24}
    onPick={() => {}}
    onRange={() => {}}
  />,
);
checks.push(["country station handles an empty window", auNoPoints.includes("No Australia samples")]);

// viewer country fallbacks (pure helpers)
checks.push(["viewer country from language tag", countryFromLocale("en-AU", null) === "AU"]);
checks.push(["viewer country from timezone fallback", countryFromLocale("en", "Europe/Berlin") === "DE"]);
checks.push(["viewer country unknown returns null", countryFromLocale("eo", "Mars/Olympus") === null]);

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
