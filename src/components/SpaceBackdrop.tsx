import { useEffect, useState } from "react";

export type Backdrop = "off" | "cliffs" | "helix" | "jet" | "tidal";

export const BACKDROPS: {
  id: Backdrop;
  label: string;
  title: string;
  credit: string;
  webp: string;
  jpg: string;
}[] = [
  { id: "off", label: "None", title: "No backdrop", credit: "", webp: "", jpg: "" },
  {
    id: "cliffs",
    label: "Cliffs",
    title: "Cosmic Cliffs, Carina Nebula",
    credit: "NASA / ESA / CSA / STScI (Webb)",
    webp: "/space/cosmic-cliffs.webp",
    jpg: "/space/cosmic-cliffs.jpg",
  },
  {
    id: "helix",
    label: "Helix",
    title: "Helix Nebula, NGC 7293",
    credit: "NASA / JPL-Caltech (GALEX)",
    webp: "/space/helix.webp",
    jpg: "/space/helix.jpg",
  },
  {
    id: "jet",
    label: "Jet",
    title: "Black hole with relativistic jet",
    credit: "NASA / JPL-Caltech",
    webp: "/space/black-hole-jet.webp",
    jpg: "/space/black-hole-jet.jpg",
  },
  {
    id: "tidal",
    label: "Tidal",
    title: "Black hole tidal disruption event",
    credit: "NRAO / AUI / NSF / NASA",
    webp: "/space/tidal-event.webp",
    jpg: "/space/tidal-event.jpg",
  },
];

const KEY = "freebuff-backdrop";

function read(): Backdrop {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw && BACKDROPS.some((b) => b.id === raw)) return raw as Backdrop;
  } catch {
    /* private mode */
  }
  return "cliffs";
}

/**
 * Deep-space backdrop from real telescope imagery. Sits under a heavy dark wash so
 * the console stays readable; hidden entirely when `off`.
 */
export function SpaceBackdrop() {
  const [id, setId] = useState<Backdrop>(read);

  useEffect(() => {
    const onPick = (e: Event) => setId((e as CustomEvent<Backdrop>).detail);
    window.addEventListener("freebuff:backdrop", onPick);
    return () => window.removeEventListener("freebuff:backdrop", onPick);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.backdrop = id;
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* private mode */
    }
  }, [id]);

  const image = BACKDROPS.find((b) => b.id === id);
  if (!image || id === "off") return null;

  return (
    <div className="backdrop" aria-hidden="true">
      <picture>
        <source srcSet={image.webp} type="image/webp" />
        <img src={image.jpg} alt="" decoding="async" fetchPriority="low" />
      </picture>
      <span className="backdrop-credit">
        {image.title} · {image.credit}
      </span>
    </div>
  );
}

export const setBackdrop = (id: Backdrop) =>
  window.dispatchEvent(new CustomEvent<Backdrop>("freebuff:backdrop", { detail: id }));
