import { useEffect, useRef } from "react";

type Star = {
  x: number;
  y: number;
  r: number;
  depth: number;
  phase: number;
  speed: number;
  tint: number; // 0 accent, 1 white, 2 warm
};

/** Reads the live palette so stars recolour with the accent theme. */
function palette() {
  const styles = getComputedStyle(document.documentElement);
  const raw = styles.getPropertyValue("--accent").trim();
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(raw);
  const accent = m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [111, 227, 255];
  return {
    accent,
    tint: document.documentElement.dataset.theme === "light",
  };
}

const DENSITY: Record<string, number> = { off: 0, calm: 1, dense: 2.1 };

/**
 * Deep-field backdrop: layered parallax stars, slow twinkle and rare meteors.
 * Density and palette follow the preference deck (data-stars / data-accent).
 */
export function Starfield() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let stars: Star[] = [];
    let raf = 0;
    let last = 0;
    let shooting: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
    let nextShoot = 4000 + Math.random() * 7000;
    let pal = palette();
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

    const build = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const scale = DENSITY[document.documentElement.dataset.stars ?? "calm"] ?? 1;
      const count = Math.round(Math.min(420, (w * h) / 5200) * scale);
      stars = Array.from({ length: count }, () => {
        const depth = Math.random();
        const roll = Math.random();
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          r: 0.3 + depth * 1.15,
          depth,
          phase: Math.random() * Math.PI * 2,
          speed: 0.00018 + Math.random() * 0.0011,
          tint: roll > 0.86 ? 2 : roll > 0.62 ? 1 : 0,
        };
      });
    };

    const draw = (time: number) => {
      const dt = last ? Math.min(64, time - last) : 16;
      last = time;
      ctx.clearRect(0, 0, w, h);

      pointer.x += (pointer.tx - pointer.x) * 0.035;
      pointer.y += (pointer.ty - pointer.y) * 0.035;

      for (const star of stars) {
        const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(time * star.speed + star.phase));
        const px = star.x + pointer.x * (6 + star.depth * 22);
        const py = star.y + pointer.y * (5 + star.depth * 15);
        const rgb =
          star.tint === 0 ? pal.accent : star.tint === 1 ? [235, 244, 255] : [255, 214, 168];
        const alpha = (0.18 + star.depth * 0.62) * twinkle * (pal.tint ? 0.8 : 1);

        ctx.beginPath();
        ctx.arc(px, py, star.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
        ctx.fill();

        // bright stars get a soft halo
        if (star.r > 1.05) {
          ctx.beginPath();
          ctx.arc(px, py, star.r * 3.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * 0.12})`;
          ctx.fill();
        }
      }

      const motion = document.documentElement.dataset.motion !== "off";
      if (motion) {
        nextShoot -= dt;
        if (!shooting && nextShoot <= 0) {
          shooting = {
            x: w * (0.12 + Math.random() * 0.5),
            y: h * (0.05 + Math.random() * 0.3),
            vx: 0.5 + Math.random() * 0.3,
            vy: 0.2 + Math.random() * 0.16,
            life: 1,
          };
          nextShoot = 9000 + Math.random() * 14000;
        }
        if (shooting) {
          shooting.x += shooting.vx * dt;
          shooting.y += shooting.vy * dt;
          shooting.life -= dt / 1500;
          if (shooting.life <= 0) {
            shooting = null;
          } else {
            const tail = 170;
            const tx = shooting.x - tail;
            const ty = shooting.y - tail * (shooting.vy / shooting.vx);
            const grad = ctx.createLinearGradient(shooting.x, shooting.y, tx, ty);
            grad.addColorStop(0, `rgba(${pal.accent[0]},${pal.accent[1]},${pal.accent[2]},${0.7 * shooting.life})`);
            grad.addColorStop(1, `rgba(${pal.accent[0]},${pal.accent[1]},${pal.accent[2]},0)`);
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(shooting.x, shooting.y);
            ctx.lineTo(tx, ty);
            ctx.stroke();
          }
        }
      }

      raf = requestAnimationFrame(draw);
    };

    build();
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
    const mo = new MutationObserver(() => {
      pal = palette();
      build();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "data-stars"],
    });

    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="starfield" aria-hidden="true" />;
}
