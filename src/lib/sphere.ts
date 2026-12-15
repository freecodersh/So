/**
 * Sphere maths for the globe — one convention, shared by the canvas renderer and the
 * country-outline decoder.
 *
 * A mismatched handedness here silently mirrors the whole planet: it still looks like
 * a plausible ball, but east and west swap over, so Africa comes out fat, the Americas
 * end up on the wrong side and every coastline is back-to-front.
 *
 *   x → longitude 0°, on the equator
 *   y → north pole
 *   z → longitude 90°W, the axis the camera looks down
 *
 * The camera sits on +z with +y up, so screen right is +x and longitude increases
 * left → right, the way the real Earth reads from orbit.
 */

export type V3 = { x: number; y: number; z: number };

export const DEG = Math.PI / 180;

/** lat/lon in degrees → unit vector in the convention above. */
export function toVector(lat: number, lon: number): V3 {
  const phi = lat * DEG;
  const lam = lon * DEG;
  const cosLat = Math.cos(phi);
  return { x: cosLat * Math.cos(lam), y: Math.sin(phi), z: -cosLat * Math.sin(lam) };
}

/**
 * Spin about the polar axis by `lambda`, then lean about the screen x axis by `tilt`.
 *
 * `lambda` is the rotation; `lambdaFor` converts a view-centre longitude into it.
 */
export function rotate(v: V3, lambda: number, tilt: number): V3 {
  const cl = Math.cos(lambda);
  const sl = Math.sin(lambda);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const x1 = v.x * cl - v.z * sl;
  const z1 = v.x * sl + v.z * cl;
  return { x: x1, y: v.y * ct - z1 * st, z: v.y * st + z1 * ct };
}

/** Rotation that puts `lon` at the centre of the disc. */
export const lambdaFor = (lon: number) => (lon + 90) * DEG;

/**
 * Orthographic projection onto the square canvas: `x`/`y` are relative to the disc
 * centre with `y` pointing up, `z` is depth (positive ≈ facing the camera).
 */
export function projectGeographic(
  lat: number,
  lon: number,
  lambda: number,
  tilt: number,
): { x: number; y: number; z: number } {
  const r = rotate(toVector(lat, lon), lambda, tilt);
  return { x: r.x, y: r.y, z: r.z };
}
