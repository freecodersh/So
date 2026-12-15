import json, math, os, sys

src = os.path.expanduser("~/.cache/freecode-deps/geo/ne110.geojson")  # Natural Earth 1:110m admin-0 (public domain), pinned v5.1.2
gj = json.load(open(src))

def dp(points, tol):
    """Douglas-Peucker on [[lon,lat],...]."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]; bx, by = points[b]
        dx, dy = bx - ax, by - ay
        seg = dx * dx + dy * dy
        best, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = points[i]
            if seg == 0:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg))
                qx, qy = ax + t * dx, ay + t * dy
                d2 = (px - qx) ** 2 + (py - qy) ** 2
            if d2 > best:
                best, idx = d2, i
        if best > t2 and idx > 0:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(points, keep) if k]

def polygons(geom):
    t = geom["type"]
    if t == "Polygon":
        return [geom["coordinates"]]
    if t == "MultiPolygon":
        return geom["coordinates"]
    return []

out = {}
kept = 0
for f in gj["features"]:
    p = f["properties"]
    code = (p.get("ISO_A2") or "")
    if code in ("", "-99"):
        code = (p.get("ISO_A2_EH") or "")
    if code in ("", "-99"):
        continue
    code = code.upper()
    rings = []
    for poly in polygons(f["geometry"]):
        for ring in poly:
            # unwrap longitudes that cross the antimeridian
            un = [ring[0][:]]
            for lon, lat in ring[1:]:
                prev = un[-1][0]
                while lon - prev > 180:
                    lon -= 360
                while lon - prev < -180:
                    lon += 360
                un.append([lon, lat])
            simp = dp(un, 0.22)
            if len(simp) < 4:
                continue
            lons = [c[0] for c in simp]; lats = [c[1] for c in simp]
            if (max(lons) - min(lons)) < 0.35 and (max(lats) - min(lats)) < 0.35:
                continue
            rings.append(simp)
    if rings:
        out[code] = rings
        kept += 1

# round to 1 decimal, keeping geographic sanity
payload = {}
for code, rings in out.items():
    payload[code] = [
        [round(lon, 1) + 0.0 for pair in ring for lon, lat in [pair]][0:] for ring in []
    ]
payload = {}
total = 0
for code, rings in out.items():
    rr = []
    for ring in rings:
        flat = []
        for lon, lat in ring:
            flat.append(round(lon, 1) + 0.0)
            flat.append(round(lat, 1) + 0.0)
        rr.append(flat)
        total += len(ring)
    payload[code] = rr

os.makedirs("public/geo", exist_ok=True)
txt = json.dumps(payload, separators=(",", ":"))
open("public/geo/countries.json", "w").write(txt)
print("countries", kept, "points", total, "bytes", len(txt))
