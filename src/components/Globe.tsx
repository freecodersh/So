import { useEffect, useRef } from "react";
import type { CountrySlice } from "../lib/api";
import { COUNTRY_INFO } from "../data/countries";

type Props = { countries: CountrySlice[] };

type V3 = { x: number; y: number; z: number };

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

/** Reads the active palette from CSS so the canvas follows theme + accent changes. */
function palette() {
  const styles = getComputedStyle(document.documentElement);
  const hex = styles.getPropertyValue("--accent").trim();
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  const rgb = match
    ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)]
    : [111, 227, 255];
  return {
    rgb,
    light: document.documentElement.dataset.theme === "light",
    rgba: (a: number) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`,
  };
}

/**
 * Holographic planet: a dot lattice rather than a solid sphere, faint graticule,
 * glowing country nodes, and great-circle traffic arcs between the busiest ones.
 */
export function Globe({ countries }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(countries);
  dataRef.current = countries;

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

    const dots = fibonacciGrid(1500);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      size = Math.max(200, Math.min(rect.width || 340, 420));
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
      if (!dragging && performance.now() > resumeAt) lambda += 0.0026;
      const R = size * 0.4;
      const cx = size / 2;
      const cy = size / 2;
      ctx.clearRect(0, 0, size, size);

      // atmosphere: soft bloom behind the sphere, no solid fill
      const bloom = ctx.createRadialGradient(cx, cy, R * 0.72, cx, cy, R * 1.28);
      bloom.addColorStop(0, pal.rgba(pal.light ? 0.1 : 0.16));
      bloom.addColorStop(0.62, pal.rgba(0.05));
      bloom.addColorStop(1, pal.rgba(0));
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.28, 0, Math.PI * 2);
      ctx.fill();

      const project = (v: V3) => {
        const r = rotate(v, lambda, tilt);
        return { x: cx + r.x * R, y: cy - r.y * R, z: r.z };
      };

      // graticule
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = pal.rgba(pal.light ? 0.1 : 0.11);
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

      // dot lattice: the planet itself
      for (const dot of dots) {
        const p = project(toVector(dot.lat, dot.lon));
        if (p.z <= 0) continue;
        const depth = p.z;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 0.45 + depth * 0.75, 0, Math.PI * 2);
        ctx.fillStyle = pal.rgba((pal.light ? 0.1 : 0.06) + depth * (pal.light ? 0.26 : 0.34));
        ctx.fill();
      }

      // rim
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = pal.rgba(pal.light ? 0.22 : 0.3);
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // outer orbit ticks
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(time * 0.00006);
      ctx.strokeStyle = pal.rgba(0.16);
      ctx.lineWidth = 1;
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const long = i % 6 === 0;
        const r1 = R * 1.07;
        const r2 = R * (long ? 1.13 : 1.1);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();

      const max = Math.max(1, ...rows.map((r) => r.count));
      const plotted = rows
        .map((row) => {
          const info = COUNTRY_INFO[row.code];
          if (!info) return null;
          const p = project(toVector(info.lat, info.lon));
          return { row, p };
        })
        .filter((v): v is { row: CountrySlice; p: { x: number; y: number; z: number } } => v !== null && v.p.z > 0.02)
        .sort((a, b) => a.p.z - b.p.z);

      // traffic arcs from the busiest visible node to its runners-up
      const hub = plotted[plotted.length - 1];
      if (hub) {
        const from = toVector(
          COUNTRY_INFO[hub.row.code]?.lat ?? 0,
          COUNTRY_INFO[hub.row.code]?.lon ?? 0,
        );
        const targets = plotted.slice(-6).reverse().slice(1);
        for (let i = 0; i < targets.length; i++) {
          const info = COUNTRY_INFO[targets[i].row.code];
          if (!info) continue;
          const to = toVector(info.lat, info.lon);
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
          ctx.strokeStyle = pal.rgba(0.16 - i * 0.015);
          ctx.lineWidth = 0.8;
          ctx.stroke();

          // travelling spark
          if (!still) {
            const t = ((time * 0.00016 + i * 0.21) % 1 + 1) % 1;
            const v = slerp(from, to, t);
            const p = project(v);
            if (p.z > 0) {
              ctx.beginPath();
              ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
              ctx.fillStyle = pal.rgba(0.75 * p.z);
              ctx.fill();
            }
          }
        }
      }

      // pulse halos on the biggest nodes
      for (let i = 0; i < Math.min(5, plotted.length); i++) {
        const node = plotted[plotted.length - 1 - i];
        if (!node) continue;
        const phase = (((time * 0.00012 + i * 0.27) % 1) + 1) % 1;
        ctx.beginPath();
        ctx.arc(node.p.x, node.p.y, 2.5 + phase * (8 + Math.sqrt(node.row.count / max) * 9), 0, Math.PI * 2);
        ctx.strokeStyle = pal.rgba((1 - phase) * 0.28 * node.p.z);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // country nodes
      for (const { row, p } of plotted) {
        const r = 1.1 + Math.sqrt(row.count / max) * 4;
        const alpha = 0.32 + p.z * 0.62;
        const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.4);
        halo.addColorStop(0, pal.rgba(alpha * 0.4));
        halo.addColorStop(1, pal.rgba(0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = pal.rgba(alpha);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = pal.rgba(Math.min(0.85, alpha + 0.15));
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      // callouts for the three busiest visible nodes
      ctx.font = '600 9px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = "middle";
      let labelled = 0;
      for (let i = plotted.length - 1; i >= 0 && labelled < 3; i--) {
        const { row, p } = plotted[i];
        if (row.count / max < 0.1) break;
        const label = `${row.code} ${row.count.toLocaleString("en-US")}`;
        const w = ctx.measureText(label).width;
        const x = Math.min(p.x + 10, size - w - 8);
        const y = p.y - 9;
        ctx.strokeStyle = pal.rgba(0.3);
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(p.x + 3, p.y - 3);
        ctx.lineTo(x - 3, y + 2);
        ctx.stroke();
        ctx.fillStyle = pal.light ? "rgba(255,255,255,0.82)" : "rgba(4,7,14,0.72)";
        ctx.fillRect(x - 3, y - 6, w + 6, 12);
        ctx.fillStyle = pal.rgba(0.95);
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
