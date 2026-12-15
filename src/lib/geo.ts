/**
 * Country outlines for the globe.
 *
 * `public/geo/countries.json` is generated from Natural Earth 1:110m admin-0
 * boundaries (public domain) by `scripts/build-borders.py`: each country maps to a
 * list of rings, each ring a flat `[lon, lat, lon, lat, …]` list, rounded to 0.1°
 * and simplified to ~0.22° so the whole world is ~64 kB.
 *
 * Here we convert those rings to unit vectors once, so the render loop only has to
 * rotate and project — no per-frame trigonometry for ~5,900 points. The projection
 * convention lives in `sphere.ts` and is shared with the globe, so outlines line up
 * with the nodes (and are not mirrored).
 */

import { toVector } from "./sphere";

export type OutlineVectors = Record<string, Float32Array[]>;

/** flat lon/lat rings → xyz unit vectors (3 floats per point). */
export function decodeOutlines(raw: Record<string, number[][]>): OutlineVectors {
  const out: OutlineVectors = {};
  for (const [code, rings] of Object.entries(raw)) {
    if (!Array.isArray(rings)) continue;
    const decoded: Float32Array[] = [];
    for (const flat of rings) {
      if (!Array.isArray(flat) || flat.length < 6) continue;
      const n = Math.floor(flat.length / 2);
      const vec = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = toVector(flat[i * 2 + 1], flat[i * 2]);
        vec[i * 3] = v.x;
        vec[i * 3 + 1] = v.y;
        vec[i * 3 + 2] = v.z;
      }
      decoded.push(vec);
    }
    if (decoded.length) out[code.toUpperCase()] = decoded;
  }
  return out;
}

let pending: Promise<OutlineVectors> | null = null;

/** Fetches and decodes the outline asset once per page load. */
export function loadOutlines(): Promise<OutlineVectors> {
  if (pending) return pending;
  pending = fetch("/geo/countries.json", { headers: { accept: "application/json" } })
    .then((res) => (res.ok ? (res.json() as Promise<Record<string, number[][]>>) : {}))
    .then((raw) => decodeOutlines(raw))
    .catch(() => ({}));
  return pending;
}
