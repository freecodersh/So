import { useEffect, useRef } from "react";

type Star = {
  x: number;
  y: number;
  r: number;
  depth: number;
  phase: number;
  speed: number;
  hue: string;
};

/**
 * Fixed starfield behind the page: three parallax depths, slow twinkle,
 * and the occasional shooting star. Pauses when the tab is hidden.
 */
export function Starfield() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let stars: Star[] = [];
    let raf = 0;
    let last = 0;
    let shooting: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
    let nextShoot = 3000 + Math.random() * 6000;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const isLight = () => document.documentElement.dataset.theme === "light";

    const build = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(320, (w * h) / 6500));
      stars = Array.from({ length: count }, () => {
        const depth = Math.random();
        const tint = Math.random();
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          r: 0.35 + depth * 1.25,
          depth,
          phase: Math.random() * Math.PI * 2,
          speed: 0.0002 + Math.random() * 0.0012,
          hue: tint > 0.82 ? "244,114,182" : tint > 0.56 ? "6,182,212" : "109,94,252",
        };
      });
    };

    build();

    const draw = (time: number) => {
      const dt = last ? Math.min(64, time - last) : 16;
      last = time;
      ctx.clearRect(0, 0, w, h);

      pointer.x += (pointer.tx - pointer.x) * 0.04;
      pointer.y += (pointer.ty - pointer.y) * 0.04;

      for (const star of stars) {
        const twinkle = reduced
          ? 0.6
          : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * star.speed + star.phase));
        const px = star.x + pointer.x * (8 + star.depth * 26);
        const py = star.y + pointer.y * (6 + star.depth * 18);
        ctx.beginPath();
        ctx.arc(px, py, star.r, 0, Math.PI * 2);
        const alpha = (0.3 + star.depth * 0.55) * twinkle * (isLight() ? 0.85 : 1);
        ctx.fillStyle = `rgba(${star.hue},${alpha})`;
        ctx.fill();
        if (star.r > 1.15) {
          ctx.beginPath();
          ctx.arc(px, py, star.r * 3.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${star.hue},${(isLight() ? 0.06 : 0.08) * twinkle})`;
          ctx.fill();
        }
      }

      if (!reduced) {
        nextShoot -= dt;
        if (!shooting && nextShoot <= 0) {
          shooting = {
            x: w * (0.15 + Math.random() * 0.7),
            y: h * (0.04 + Math.random() * 0.35),
            vx: 0.42 + Math.random() * 0.25,
            vy: 0.18 + Math.random() * 0.14,
            life: 1,
          };
          nextShoot = 6000 + Math.random() * 12000;
        }
        if (shooting) {
          shooting.x += shooting.vx * dt;
          shooting.y += shooting.vy * dt;
          shooting.life -= dt / 1400;
          if (shooting.life <= 0) shooting = null;
          else {
            const tail = 150;
            const grad = ctx.createLinearGradient(
              shooting.x,
              shooting.y,
              shooting.x - tail,
              shooting.y - tail * (shooting.vy / shooting.vx),
            );
            grad.addColorStop(0, `rgba(76,63,208,${0.55 * shooting.life})`);
            grad.addColorStop(1, "rgba(6,182,212,0)");
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(shooting.x, shooting.y);
            ctx.lineTo(shooting.x - tail, shooting.y - tail * (shooting.vy / shooting.vx));
            ctx.stroke();
          }
        }
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);

    const onResize = () => build();
    const onPointer = (e: PointerEvent) => {
      pointer.tx = (e.clientX / window.innerWidth - 0.5) * -1;
      pointer.ty = (e.clientY / window.innerHeight - 0.5) * -1;
    };
    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else if (!raf) {
        last = 0;
        raf = requestAnimationFrame(draw);
      }
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="starfield" aria-hidden="true" />;
}
