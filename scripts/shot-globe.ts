import { createRequire } from "node:module";
const require = createRequire("/opt/freecode-tools/node_modules/");
const { chromium } = require("playwright");

const out = process.argv[2] ?? "artifacts/globe-fixed.png";
const width = Number(process.argv[3] ?? 1600);
const height = Number(process.argv[4] ?? 900);
const theme = process.argv[5] ?? "dark";

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium-headless-shell",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
const errors: string[] = [];
page.on("pageerror", (e: Error) => errors.push(e.message));
page.on("console", (m: { type: () => string; text: () => string }) => {
  if (m.type() === "error") errors.push(m.text());
});
await page.goto("http://127.0.0.1:3000/", { waitUntil: "networkidle" });
if (theme === "light") {
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
}
await page.waitForTimeout(4000);
const canvas = page.locator("canvas[aria-label*='globe']");
const box = await canvas.boundingBox();
await canvas.screenshot({ path: out });
const stats = await page.evaluate(() => {
  const c = document.querySelector("canvas[aria-label*='globe']") as HTMLCanvasElement;
  const ctx = c.getContext("2d")!;
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  let lit = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
    if (a > 20 && l > 40) lit++;
    sum += l;
  }
  return { w: c.width, h: c.height, litPct: ((lit / (data.length / 4)) * 100).toFixed(1), mean: (sum / (data.length / 4)).toFixed(1) };
});
console.log(JSON.stringify({ out, box, stats, errors: errors.slice(0, 5) }, null, 1));
await browser.close();
