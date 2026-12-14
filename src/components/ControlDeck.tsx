import { useEffect, useRef, useState } from "react";
import { ACCENTS, type Accent, type Prefs, type Stars } from "../lib/prefs";
import { BACKDROPS, setBackdrop, type Backdrop } from "./SpaceBackdrop";

type Props = {
  prefs: Prefs;
  onChange: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
};

const STAR_OPTIONS: { id: Stars; label: string }[] = [
  { id: "off", label: "off" },
  { id: "calm", label: "calm" },
  { id: "dense", label: "dense" },
];

/** Customisation popover: accent palette, star density and motion. */
export function ControlDeck({ prefs, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [backdrop, pick] = useState<Backdrop>(
    () => (document.documentElement.dataset.backdrop as Backdrop) || "cliffs",
  );
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="deck-wrap" ref={wrap}>
      <button
        className="btn"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Customise the console"
      >
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2 5h8M12 5h2M2 11h3M7 11h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="11" cy="5" r="1.7" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="5.5" cy="11" r="1.7" stroke="currentColor" strokeWidth="1.3" />
        </svg>
        deck
      </button>

      {open && (
        <div className="deck" role="dialog" aria-label="Console customisation">
          <div className="deck-row">
            <h4>Palette</h4>
            <div className="swatches">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  className="swatch"
                  aria-pressed={prefs.accent === a.id}
                  aria-label={`${a.label} palette`}
                  title={a.label}
                  onClick={() => onChange("accent", a.id as Accent)}
                >
                  <i style={{ background: a.swatch, color: a.swatch }} />
                </button>
              ))}
            </div>
          </div>

          <div className="deck-row">
            <h4>Starfield</h4>
            <div className="seg">
              {STAR_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  aria-pressed={prefs.stars === o.id}
                  onClick={() => onChange("stars", o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="deck-row">
            <h4>Deep field</h4>
            <div className="seg">
              {BACKDROPS.map((b) => (
                <button
                  key={b.id}
                  aria-pressed={backdrop === b.id}
                  title={b.title ? `${b.title} · ${b.credit}` : "No backdrop"}
                  onClick={() => {
                    pick(b.id);
                    setBackdrop(b.id);
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="deck-row">
            <h4>Motion</h4>
            <div className="seg">
              <button aria-pressed={prefs.motion} onClick={() => onChange("motion", true)}>
                on
              </button>
              <button aria-pressed={!prefs.motion} onClick={() => onChange("motion", false)}>
                reduced
              </button>
            </div>
          </div>

          <p className="deck-note">Saved in this browser. The globe stays draggable either way.</p>
        </div>
      )}
    </div>
  );
}
