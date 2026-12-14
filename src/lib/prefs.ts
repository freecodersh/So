import { useCallback, useEffect, useState } from "react";

export type Accent = "nebula" | "aurora" | "ember" | "violet";
export type Stars = "off" | "calm" | "dense";

export type Prefs = {
  accent: Accent;
  stars: Stars;
  motion: boolean;
};

const KEY = "freebuff-prefs";

export const ACCENTS: { id: Accent; label: string; swatch: string }[] = [
  { id: "nebula", label: "Nebula", swatch: "#6fe3ff" },
  { id: "aurora", label: "Aurora", swatch: "#5eead4" },
  { id: "ember", label: "Ember", swatch: "#fcd34d" },
  { id: "violet", label: "Violet", swatch: "#c4b5fd" },
];

const DEFAULTS: Prefs = { accent: "nebula", stars: "calm", motion: true };

function read(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return {
      accent: ACCENTS.some((a) => a.id === parsed.accent) ? (parsed.accent as Accent) : DEFAULTS.accent,
      stars: parsed.stars === "off" || parsed.stars === "dense" ? parsed.stars : DEFAULTS.stars,
      motion: typeof parsed.motion === "boolean" ? parsed.motion : DEFAULTS.motion,
    };
  } catch {
    return DEFAULTS;
  }
}

/** Small persisted preferences: accent palette, star density, motion. */
export function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(read);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = prefs.accent;
    root.dataset.stars = prefs.stars;
    root.dataset.motion = prefs.motion ? "on" : "off";
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* private mode */
    }
  }, [prefs]);

  const update = useCallback(
    <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs((p) => ({ ...p, [key]: value })),
    [],
  );

  return { prefs, update };
}
