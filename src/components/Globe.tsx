import { useEffect, useRef } from "react";
import type { CountrySlice } from "../lib/api";
import { COUNTRY_INFO } from "../data/countries";

type Props = { countries: CountrySlice[] };

type Projected = { x: number; y: number; z: number };

const project = (lat: number, lon: number, lambda: number, tilt: number): Projected => {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180 - lambda;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const sl = Math.sin(lam);
  const cl = Math.cos(lam);
  const st = Math.sin(tilt);
  const ct = Math.cos(tilt);
  return {
    x: cp * sl,
    y: -(ct * sp - st * cp * cl),
    z: st * sp + ct * cp * cl,
  };
};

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
    let lambda = -0.7;
    let tilt = 0.34;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let resumeAt = 0;
    let raf = 0;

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

    const draw = (time: number) => {
      const rows = dataRef.current;
      if (!dragging && performance.now() > resumeAt) lambda += 0.0032;
      const R = size * 0.39;
      const cx = size / 2;
      const cy = size / 2;
      ctx.clearRect(0, 0, size, size);

      // atmosphere
      const atmo = ctx.createRadialGradient(cx, cy, R * 0.82, cx, cy, R * 1.16);
      atmo.addColorStop(0, "rgba(111,227,255,0.16)");
      atmo.addColorStop(1, "rgba(111,227,255,0)");
      ctx.fillStyle = atmo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2);
      ctx.fill();

      // sphere body
      const body = ctx.createRadialGradient(
        cx - R * 0.35,
        cy - R * 0.4,
        R * 0.15,
        cx,
        cy,
        R * 1.05,
      );
      body.addColorStop(0, "#182635");
      body.addColorStop(0.55, "#0b1219");
      body.addColorStop(1, "#05070a");
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(127,240,255,0.22)";
      ctx.lineWidth = 1;
      ctx.stroke();

      const toScreen = (p: Projected) => ({ x: cx + p.x * R, y: cy + p.y * R });

      // graticule
      ctx.lineWidth = 0.7;
      ctx.strokeStyle = "rgba(150,190,220,0.13)";
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let pen = false;
        for (let lon = -180; lon <= 180; lon += 3) {
          const p = project(lat, lon, lambda, tilt);
          if (p.z <= 0) {
            pen = false;
            continue;
          }
          const s = toScreen(p);
          if (!pen) {
            ctx.moveTo(s.x, s.y);
            pen = true;
          } else ctx.lineTo(s.x, s.y);
        }
        ctx.stroke();
      }
      for (let lon = -180; lon < 180; lon += 30) {
        ctx.beginPath();
        let pen = false;
        for (let lat = -88; lat <= 88; lat += 3) {
          const p = project(lat, lon, lambda, tilt);
          if (p.z <= 0) {
            pen = false;
            continue;
          }
          const s = toScreen(p);
          if (!pen) {
            ctx.moveTo(s.x, s.y);
            pen = true;
          } else ctx.lineTo(s.x, s.y);
        }
        ctx.stroke();
      }

      const max = Math.max(1, ...rows.map((r) => r.count));
      const plotted = rows
        .map((row) => {
          const info = COUNTRY_INFO[row.code];
          if (!info) return null;
          const p = project(info.lat, info.lon, lambda, tilt);
          return { row, p };
        })
        .filter((v): v is { row: CountrySlice; p: Projected } => v !== null && v.p.z > 0.02)
        .sort((a, b) => a.p.z - b.p.z);

      // pulse rings on the biggest nodes
      for (let i = 0; i < Math.min(6, plotted.length); i++) {
        const node = plotted[plotted.length - 1 - i];
        if (!node) continue;
        const { row, p } = node;
        const s = toScreen(p);
        const phase = (((time * 0.00013 + i * 0.23) % 1) + 1) % 1;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3 + phase * (10 + Math.sqrt(row.count / max) * 9), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(127,240,255,${(1 - phase) * 0.35 * p.z})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // country nodes
      for (const { row, p } of plotted) {
        const s = toScreen(p);
        const r = 1.5 + Math.sqrt(row.count / max) * 4.6;
        const alpha = 0.3 + p.z * 0.65;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(127,240,255,${alpha})`;
        ctx.fill();
        if (r > 4) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, r + 2.2, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(127,240,255,${alpha * 0.35})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // labels for the three largest visible nodes
      ctx.font = '600 9.5px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = "middle";
      let labelled = 0;
      for (let i = plotted.length - 1; i >= 0 && labelled < 3; i--) {
        const { row, p } = plotted[i];
        if (row.count / max < 0.12) break;
        const s = toScreen(p);
        const label = `${row.code} ${row.count.toLocaleString("en-US")}`;
        const x = s.x + 9;
        const y = s.y - 8;
        if (x + ctx.measureText(label).width > size - 4) continue;
        ctx.strokeStyle = "rgba(127,240,255,0.4)";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(s.x + 4, s.y - 4);
        ctx.lineTo(x - 2, y + 2);
        ctx.stroke();
        ctx.fillStyle = "rgba(238,246,232,0.82)";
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
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return <canvas ref={canvasRef} aria-label="Rotating globe of live builders by country" />;
}
