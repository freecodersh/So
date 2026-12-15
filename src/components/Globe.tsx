import { useEffect, useRef } from "react";
import type { CountrySlice } from "../lib/api";
import { COUNTRY_INFO } from "../data/countries";
import { BAND_COLORS } from "./HistoryChart";
import { loadOutlines, type OutlineVectors } from "../lib/geo";

type Props = { countries: CountrySlice[] };

type V3 = { x: number; y: number; z: number };
type RGB = [number, number, number];

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Even point distribution on a sphere, as lat/lon pairs. */
function fibonacciGrid(count: number): { lat: number; lon: number }[] {
  const out: { lat: number; lon: number }[] = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * GOLDEN;
    out.push({
      lat: (Math.asin(y) * 180) / Math.PI,
      lon: ((Math.atan2(Math.sin(theta) * radius, Math.cos(theta) * radius) * 180) / Math.PI),
    });
  }
  return out;
}

function toVector(lat: number, lon: number): V3 {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  return { x: Math.cos(phi) * Math.cos(lam), y: Math.sin(phi), z: Math.cos(phi) * Math.sin(lam) };
}

function rotate(v: V3, lambda: number, tilt: number): V3 {
  const cl = Math.cos(lambda);
  const sl = Math.sin(lambda);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const x1 = v.x * cl - v.z * sl;
  const z1 = v.x * sl + v.z * cl;
  const y2 = v.y * ct - z1 * st;
  const z2 = v.y * st + z1 * ct;
  return { x: x1, y: y2, z: z2 };
}

function slerp(a: V3, b: V3, t: number): V3 {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  const omega = Math.acos(dot);
  if (omega < 1e-4) return a;
  const s = Math.sin(omega);
  const k1 = Math.sin((1 - t) * omega) / s;
  const k2 = Math.sin(t * omega) / s;
  return { x: a.x * k1 + b.x * k2, y: a.y * k1 + b.y * k2, z: a.z * k1 + b.z * k2 };
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** hsl(deg, sat, light) → rgb, for the iridescent planet lattice. */
function hsl(hue: number, sat: number, light: number): RGB {
  const h = ((hue % 360) + 360) % 360 / 60;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = light - c / 2;
  const seg = Math.floor(h) % 6;
  const [r, g, b] =
    seg === 0 ? [c, x, 0] : seg === 1 ? [x, c, 0] : seg === 2 ? [0, c, x]
    : seg === 3 ? [0, x, c] : seg === 4 ? [x, 0, c] : [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}
const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const rgb = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const hexRGB = (hex: string): RGB => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [111, 227, 255];
};

/** Small deterministic PRNG so the starfield is stable across resizes. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * The planet's surface lattice, coloured once: teal at the equator sweeping through
 * cyan and violet to magenta at the poles, with a slow longitude drift so the sphere
 * looks iridescent rather than monochrome.
 */
const DOTS = fibonacciGrid(1500).map((dot) => {
  const latT = Math.abs(dot.lat) / 90;
  const hue = 138 + latT * 196 + Math.sin((dot.lon * Math.PI) / 180) * 26;
  return { lat: dot.lat, lon: dot.lon, rgb: hsl(hue, 0.88, 0.66) };
});

const STAR_TINTS: RGB[] = [
  [255, 255, 255],
  [186, 226, 255],
  [255, 214, 168],
  [206, 178, 255],
  [160, 255, 233],
];

/** Normalised star positions spread over the whole square, denser outside the limb. */
const STARS = (() => {
  const rand = rng(20261215);
  return Array.from({ length: 110 }, () => {
    const x = rand() * 2 - 1;
    const y = rand() * 2 - 1;
    return {
      x,
      y,
      r: 0.35 + rand() * 1.15,
      tint: STAR_TINTS[Math.floor(rand() * STAR_TINTS.length)],
      phase: rand() * Math.PI * 2,
      speed: 0.6 + rand() * 1.6,
      star: Math.hypot(x, y) > 0.72,
    };
  });
})();

/** Nebula pockets that drift inside the sphere. */
const CLOUDS: { x: number; y: number; r: number; c: RGB; a: number; spin: number }[] = [
  { x: -0.3, y: -0.16, r: 0.82, c: [255, 94, 168], a: 0.24, spin: 0.000021 },
  { x: 0.24, y: 0.2, r: 0.78, c: [122, 92, 255], a: 0.24, spin: -0.000017 },
  { x: 0.1, y: -0.34, r: 0.6, c: [47, 216, 255], a: 0.18, spin: 0.000026 },
  { x: -0.14, y: 0.36, r: 0.56, c: [255, 186, 94], a: 0.2, spin: -0.000023 },
];

/** Reads the active palette from CSS so the canvas follows theme + accent changes. */
function palette() {
  const styles = getComputedStyle(document.documentElement);
  const accent = hexRGB(styles.getPropertyValue("--accent") || "#6fe3ff");
  return {
    accent,
    light: document.documentElement.dataset.theme === "light",
  };
}

/**
 * Holographic planet: a dot lattice rather than a solid sphere, a nebula-lit body,
 * a tilted ring, orbiting satellites, glowing country nodes in the same colours as
 * the stacked chart bands, and great-circle traffic arcs between the busiest ones.
 */
export function Globe({ countries }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(countries);
  dataRef.current = countries;
  const outlinesRef = useRef<OutlineVectors | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let size = 340;
    let lambda = -1.1;
    let tilt = 0.36;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let resumeAt = 0;
    let raf = 0;
    let pal = palette();

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Country outlines arrive as one small JSON file; every later frame is vector maths.
    let alive = true;
    void loadOutlines().then((outlines) => {
      if (alive) outlinesRef.current = outlines;
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      // The drawing is square, so the box must be square too: take the smaller side.
      size = Math.max(200, Math.min(rect.width || 340, rect.height || rect.width || 340, 420));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    // repaint when the theme or accent palette changes
    const mo = new MutationObserver(() => {
      pal = palette();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent"],
    });

    const draw = (time: number) => {
      const rows = dataRef.current;
      const light = pal.light;
      if (!dragging && performance.now() > resumeAt) lambda += 0.0026;
      const R = size * 0.325;
      const cx = size / 2;
      const cy = size / 2;
      const boom = 0.72 + Math.sin(time * 0.0004) * 0.02;
      ctx.clearRect(0, 0, size, size);

      // ── starfield: sparse, coloured, twinkling ─────────────────────────────
      for (const s of STARS) {
        const tw = still ? 0.7 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 0.001 * s.speed + s.phase));
        const x = cx + s.x * R * 1.42;
        const y = cy + s.y * R * 1.42;
        if (Math.hypot(s.x, s.y) * R * 1.42 < R * 0.99) continue;
        ctx.beginPath();
        ctx.arc(x, y, s.r * (s.star ? 1.15 : 0.85), 0, Math.PI * 2);
        ctx.fillStyle = rgb(s.tint, (light ? 0.34 : 0.72) * tw);
        ctx.fill();
        if (s.star) {
          ctx.beginPath();
          ctx.moveTo(x - s.r * 3.2, y);
          ctx.lineTo(x + s.r * 3.2, y);
          ctx.moveTo(x, y - s.r * 3.2);
          ctx.lineTo(x, y + s.r * 3.2);
          ctx.strokeStyle = rgb(s.tint, (light ? 0.13 : 0.26) * tw);
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
      }

      // ── atmosphere: layered multi-hue bloom ────────────────────────────────
      const bloom = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 1.34 * boom);
      bloom.addColorStop(0, rgb(pal.accent, light ? 0.12 : 0.2));
      bloom.addColorStop(0.32, "rgba(140,96,255,0.1)");
      bloom.addColorStop(0.62, "rgba(255,94,168,0.05)");
      bloom.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.34 * boom, 0, Math.PI * 2);
      ctx.fill();

      // ── tilted ring, back half ─────────────────────────────────────────────
      const ringTilt = -0.34;
      // Kept inside the square once the outer bands (×1.1) and glow are added.
      const Rx = R * 1.34;
      const Ry = R * 0.34;
      const ringPoint = (a: number) => {
        const ex = Math.cos(a) * Rx;
        const ey = Math.sin(a) * Ry;
        return {
          x: cx + ex * Math.cos(ringTilt) - ey * Math.sin(ringTilt),
          y: cy + ex * Math.sin(ringTilt) + ey * Math.cos(ringTilt),
          front: Math.sin(a) > 0,
        };
      };

      const drawRing = (front: boolean) => {
        const grad = ctx.createLinearGradient(cx - Rx, cy - Ry, cx + Rx, cy + Ry);
        grad.addColorStop(0, "rgba(95,232,255,0.95)");
        grad.addColorStop(0.28, "rgba(140,150,255,0.9)");
        grad.addColorStop(0.52, "rgba(190,120,255,0.85)");
        grad.addColorStop(0.74, "rgba(255,110,190,0.8)");
        grad.addColorStop(1, "rgba(255,206,120,0.8)");
        for (const [rMul, width, alpha] of [
          [1, front ? 7 : 5, front ? 0.16 : 0.07],
          [1, front ? 1.9 : 1.1, front ? 1 : 0.42],
          [1.1, front ? 1 : 0.7, front ? 0.6 : 0.26],
          [0.9, front ? 0.8 : 0.55, front ? 0.5 : 0.2],
        ] as const) {
          ctx.beginPath();
          let pen = false;
          for (let i = 0; i <= 120; i++) {
            const a = (i / 120) * Math.PI * 2;
            const p = ringPoint(a);
            if (p.front !== front) {
              pen = false;
              continue;
            }
            const x = cx + (p.x - cx) * rMul;
            const y = cy + (p.y - cy) * rMul;
            if (!pen) {
              ctx.moveTo(x, y);
              pen = true;
            } else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = grad;
          ctx.globalAlpha = alpha * (light ? 0.62 : 1);
          ctx.lineWidth = width;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      };
      drawRing(false);

      // ── the planet ─────────────────────────────────────────────────────────
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      const body = ctx.createRadialGradient(
        cx - R * 0.26,
        cy - R * 0.3,
        R * 0.1,
        cx,
        cy,
        R * 1.06,
      );
      body.addColorStop(0, light ? "rgba(240,243,255,0.96)" : "rgba(20,16,46,0.96)");
      body.addColorStop(0.55, light ? "rgba(222,228,252,0.96)" : "rgba(10,11,30,0.97)");
      body.addColorStop(1, light ? "rgba(198,206,242,0.96)" : "rgba(4,6,18,0.98)");
      ctx.fillStyle = body;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      // drifting nebula pockets inside the body
      for (const c of CLOUDS) {
        const drift = still ? 0 : Math.sin(time * c.spin * 1000) * R * 0.08;
        const bx = cx + c.x * R + drift;
        const by = cy + c.y * R - drift * 0.6;
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, c.r * R);
        g.addColorStop(0, rgb(c.c, c.a * (light ? 0.42 : 1)));
        g.addColorStop(0.55, rgb(c.c, c.a * 0.32 * (light ? 0.42 : 1)));
        g.addColorStop(1, rgb(c.c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      }

      const project = (v: V3) => {
        const r = rotate(v, lambda, tilt);
        return { x: cx + r.x * R, y: cy - r.y * R, z: r.z };
      };

      // graticule
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = rgb(mix(pal.accent, [120, 96, 220], light ? 0.62 : 0.5), light ? 0.16 : 0.09);
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let pen = false;
        for (let lon = -180; lon <= 180; lon += 4) {
          const p = project(toVector(lat, lon));
          if (p.z <= 0) {
            pen = false;
            continue;
          }
          if (!pen) {
            ctx.moveTo(p.x, p.y);
            pen = true;
          } else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      for (let lon = -180; lon < 180; lon += 30) {
        ctx.beginPath();
        let pen = false;
        for (let lat = -88; lat <= 88; lat += 4) {
          const p = project(toVector(lat, lon));
          if (p.z <= 0) {
            pen = false;
            continue;
          }
          if (!pen) {
            ctx.moveTo(p.x, p.y);
            pen = true;
          } else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }

      // dot lattice: cyan at the equator through violet at the poles
      for (const dot of DOTS) {
        const p = project(toVector(dot.lat, dot.lon));
        if (p.z <= 0) continue;
        const depth = p.z;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 0.45 + depth * 0.8, 0, Math.PI * 2);
        ctx.fillStyle = rgb(
          light ? mix(dot.rgb, [38, 30, 96], 0.52) : dot.rgb,
          (light ? 0.2 : 0.1) + depth * (light ? 0.36 : 0.4),
        );
        ctx.fill();
      }

      // ── country outlines ────────────────────────────────────────────────────
      // Coastlines and land borders are drawn as real geography on the sphere:
      // every country faintly, and the live top countries in their band colours
      // (the same palette as the stacked chart, so the globe and chips agree).
      // The rotation is inlined here because this is the hottest loop on the page.
      const outlines = outlinesRef.current;
      if (outlines) {
        const cl = Math.cos(lambda);
        const sl = Math.sin(lambda);
        const ct = Math.cos(tilt);
        const st = Math.sin(tilt);

        /** Traces one ring onto the visible hemisphere; true when all of it is visible. */
        const trace = (vec: Float32Array) => {
          let visible = true;
          let pen = false;
          const n = vec.length / 3;
          for (let i = 0; i < n; i++) {
            const vx = vec[i * 3];
            const vy = vec[i * 3 + 1];
            const vz = vec[i * 3 + 2];
            const x1 = vx * cl - vz * sl;
            const z1 = vx * sl + vz * cl;
            const y2 = vy * ct - z1 * st;
            const z2 = vy * st + z1 * ct;
            if (z2 <= 0.02) {
              visible = false;
              pen = false;
              continue;
            }
            const sx = cx + x1 * R;
            const sy = cy - y2 * R;
            if (!pen) {
              ctx.moveTo(sx, sy);
              pen = true;
            } else ctx.lineTo(sx, sy);
          }
          return visible;
        };

        ctx.lineJoin = "round";
        ctx.lineCap = "round";

        const top = new Map<string, number>();
        rows.forEach((row, i) => top.set(row.code, i));

        // every other country in a single faint pass
        ctx.beginPath();
        for (const [code, rings] of Object.entries(outlines)) {
          if (top.has(code)) continue;
          for (const vec of rings) trace(vec);
        }
        ctx.strokeStyle = light ? "rgba(52,44,120,0.42)" : "rgba(146,196,255,0.32)";
        ctx.lineWidth = 0.55;
        ctx.stroke();

        // the busiest countries, in their chart colours. Strokes only: filling a
        // ring that runs over the limb would close it with a chart across the disc.
        for (let i = 0; i < rows.length; i++) {
          const rings = outlines[rows[i].code];
          if (!rings) continue;
          const col = hexRGB(BAND_COLORS[i % BAND_COLORS.length]);
          ctx.beginPath();
          for (const vec of rings) trace(vec);
          ctx.strokeStyle = rgb(col, light ? 0.95 : 0.9);
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.strokeStyle = rgb(col, 0.16);
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
        ctx.lineCap = "butt";
      }

      // warm light side: gold through rose, so the planet is not all cool blues
      const warm = ctx.createRadialGradient(
        cx + R * 0.42,
        cy + R * 0.36,
        R * 0.05,
        cx + R * 0.42,
        cy + R * 0.36,
        R * 1.15,
      );
      warm.addColorStop(0, `rgba(255,188,120,${light ? 0.2 : 0.26})`);
      warm.addColorStop(0.4, `rgba(255,120,170,${light ? 0.1 : 0.14})`);
      warm.addColorStop(1, "rgba(255,90,160,0)");
      ctx.fillStyle = warm;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      // limb shading: darker away from the light, glowing at the edge
      const limb = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.34, R * 0.35, cx, cy, R);
      limb.addColorStop(0, "rgba(255,255,255,0)");
      if (light) {
        limb.addColorStop(0.72, "rgba(96,104,180,0.1)");
        limb.addColorStop(1, "rgba(74,82,158,0.34)");
      } else {
        limb.addColorStop(0.72, "rgba(6,4,16,0.18)");
        limb.addColorStop(1, "rgba(4,3,14,0.62)");
      }
      ctx.fillStyle = limb;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.restore();

      // rainbow-ish rim: cool on one side, warm on the other
      const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
      rim.addColorStop(0, rgb(mix(pal.accent, [0, 60, 120], light ? 0.3 : 0), light ? 0.9 : 0.85));
      rim.addColorStop(0.35, light ? "rgba(104,84,220,0.82)" : "rgba(140,120,255,0.7)");
      rim.addColorStop(0.66, light ? "rgba(214,64,150,0.75)" : "rgba(255,110,190,0.62)");
      rim.addColorStop(1, light ? "rgba(196,132,40,0.7)" : "rgba(255,198,120,0.55)");
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // specular sliver on the sunlit edge
      ctx.beginPath();
      ctx.arc(cx, cy, R - 0.6, Math.PI * 1.06, Math.PI * 1.52);
      ctx.strokeStyle = light ? "rgba(120,190,255,0.65)" : "rgba(180,246,255,0.5)";
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.lineCap = "butt";

      // ── ring, front half + orbiting satellites ─────────────────────────────
      drawRing(true);

      for (let s = 0; s < 3; s++) {
        const a = (still ? 1.2 : time * 0.00022) + (s * Math.PI * 2) / 3;
        const trail = s === 0 ? 16 : 10;
        for (let k = trail; k >= 0; k--) {
          const p = ringPoint(a - k * 0.02);
          const fade = (1 - k / (trail + 1)) * (p.front ? 0.75 : 0.22);
          const col = mix(hexRGB("#5fe8ff"), hexRGB("#ff6ebe"), clamp01(k / trail));
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.front ? 1.9 - k * 0.07 : 1.2 - k * 0.05, 0, Math.PI * 2);
          ctx.fillStyle = rgb(col, fade * (light ? 0.7 : 1));
          ctx.fill();
        }
      }

      // ── country nodes: same colours as the stacked chart bands ─────────────
      const max = Math.max(1, ...rows.map((r) => r.count));
      const plotted = rows
        .map((row, rank) => {
          const info = COUNTRY_INFO[row.code];
          if (!info) return null;
          const p = project(toVector(info.lat, info.lon));
          return { row, rank, p };
        })
        .filter(
          (v): v is { row: CountrySlice; rank: number; p: { x: number; y: number; z: number } } =>
            v !== null && v.p.z > 0.02,
        )
        .sort((a, b) => a.p.z - b.p.z);

      const nodeColor = (rank: number) => hexRGB(BAND_COLORS[rank % BAND_COLORS.length]);

      // traffic arcs from the busiest visible node to its runners-up
      const hub = plotted[plotted.length - 1];
      if (hub) {
        const from = toVector(
          COUNTRY_INFO[hub.row.code]?.lat ?? 0,
          COUNTRY_INFO[hub.row.code]?.lon ?? 0,
        );
        const targets = plotted.slice(-6).reverse().slice(1);
        for (let i = 0; i < targets.length; i++) {
          const target = targets[i];
          const info = COUNTRY_INFO[target.row.code];
          if (!info) continue;
          const to = toVector(info.lat, info.lon);
          const col = nodeColor(target.rank);
          const steps = 34;
          ctx.beginPath();
          let pen = false;
          for (let s = 0; s <= steps; s++) {
            const v = slerp(from, to, s / steps);
            const p = project(v);
            if (p.z <= 0) {
              pen = false;
              continue;
            }
            if (!pen) {
              ctx.moveTo(p.x, p.y);
              pen = true;
            } else ctx.lineTo(p.x, p.y);
          }
          ctx.strokeStyle = rgb(col, (light ? 0.2 : 0.3) - i * 0.025);
          ctx.lineWidth = 0.9;
          ctx.stroke();

          // travelling spark
          if (!still) {
            const t = (((time * 0.00016 + i * 0.21) % 1) + 1) % 1;
            const v = slerp(from, to, t);
            const p = project(v);
            if (p.z > 0) {
              ctx.beginPath();
              ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
              ctx.fillStyle = rgb(col, 0.9 * p.z);
              ctx.fill();
            }
          }
        }
      }

      // pulse halos on the biggest nodes
      for (let i = 0; i < Math.min(5, plotted.length); i++) {
        const node = plotted[plotted.length - 1 - i];
        if (!node) continue;
        const col = nodeColor(node.rank);
        const phase = (((time * 0.00012 + i * 0.27) % 1) + 1) % 1;
        ctx.beginPath();
        ctx.arc(
          node.p.x,
          node.p.y,
          2.5 + phase * (8 + Math.sqrt(node.row.count / max) * 9),
          0,
          Math.PI * 2,
        );
        ctx.strokeStyle = rgb(col, (1 - phase) * (light ? 0.22 : 0.4) * node.p.z);
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // country nodes
      for (const { row, rank, p } of plotted) {
        const col = nodeColor(rank);
        const r = 1.4 + Math.sqrt(row.count / max) * 4.6;
        const alpha = 0.32 + p.z * 0.62;
        const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.6);
        halo.addColorStop(0, rgb(col, alpha * 0.75));
        halo.addColorStop(0.4, rgb(col, alpha * 0.28));
        halo.addColorStop(1, rgb(col, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.6, 0, Math.PI * 2);
        ctx.fill();

        // bright core with a coloured ring, so nodes read as separate lights
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = rgb(mix(col, [255, 255, 255], 0.45), Math.min(1, alpha + 0.18));
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 1.1, 0, Math.PI * 2);
        ctx.strokeStyle = rgb(col, Math.min(0.9, alpha + 0.1));
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // callouts for the three busiest visible nodes
      ctx.font = '600 9px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = "middle";
      let labelled = 0;
      for (let i = plotted.length - 1; i >= 0 && labelled < 3; i--) {
        const { row, rank, p } = plotted[i];
        if (row.count / max < 0.1) break;
        const col = nodeColor(rank);
        const label = `${row.code} ${row.count.toLocaleString("en-US")}`;
        const w = ctx.measureText(label).width;
        const x = Math.min(p.x + 10, size - w - 8);
        const y = p.y - 9;
        ctx.strokeStyle = rgb(col, 0.7);
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(p.x + 3, p.y - 3);
        ctx.lineTo(x - 3, y + 2);
        ctx.stroke();
        ctx.fillStyle = light ? "rgba(255,255,255,0.92)" : "rgba(4,7,14,0.78)";
        ctx.fillRect(x - 3, y - 6, w + 6, 12);
        ctx.strokeStyle = rgb(col, 0.5);
        ctx.strokeRect(x - 3, y - 6, w + 6, 12);
        ctx.fillStyle = light
          ? rgb(mix(col, [20, 16, 44], 0.55), 0.98)
          : rgb(mix(col, [255, 255, 255], 0.55), 0.98);
        ctx.fillText(label, x, y);
        labelled++;
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      lambda -= (e.clientX - lastX) * 0.007;
      tilt = Math.max(-1.1, Math.min(1.1, tilt + (e.clientY - lastY) * 0.006));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
      resumeAt = performance.now() + 2000;
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      mo.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return <canvas ref={canvasRef} aria-label="Holographic globe of live builders by country" />;
}
