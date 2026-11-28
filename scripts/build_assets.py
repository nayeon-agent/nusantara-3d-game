#!/usr/bin/env python3
"""
Build game assets for Nusantara 3D.

Sources (open data, no Google Maps content):
  - Province boundaries: ardian28/GeoJson-Indonesia-38-Provinsi (MIT)
  - Elevation: AWS Open Data Terrain Tiles, Mapzen Terrarium encoding (SRTM et al.)
Outputs:
  assets/heightmap.png  Terrarium-encoded elevation, Web Mercator crop of Indonesia
  assets/provmap.png    province ID in red channel (1..38)
  assets/landmask.png   land = 255, sea = 0
  assets/provinces.json province metadata + simplified border rings
"""
from __future__ import annotations

import concurrent.futures
import io
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
BBOX = {"lon_min": 95.0, "lon_max": 141.5, "lat_max": 6.5, "lat_min": -11.5}
ZOOM = 7
TARGET_W = 2048
ELEV_SCALE_LABEL = "Terrarium: elevation_m = R*256 + G + B/256 - 32768"
GEOJSON_API = (
    "https://api.github.com/repos/ardian28/GeoJson-Indonesia-38-Provinsi/"
    "contents/Provinsi/38%20Provinsi%20Indonesia%20-%20Provinsi.json"
)
TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def http_get(url: str, timeout: int = 30, tries: int = 4) -> bytes:
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "nusantara-3d-builder/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as exc:  # noqa: BLE001 - network retry
            last = exc
            time.sleep(1.0 + attempt)
    raise RuntimeError(f"GET failed: {url}: {last}")


def lon2x(lon: float, z: int) -> float:
    return (lon + 180.0) / 360.0 * (2 ** z)


def lat2y(lat: float, z: int) -> float:
    return (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * (2 ** z)


def merc_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4.0 + math.radians(lat) / 2.0))


def fetch_tile(job):
    z, x, y = job
    url = TILE_URL.format(z=z, x=x, y=y)
    data = http_get(url, timeout=35, tries=5)
    return x, y, Image.open(io.BytesIO(data)).convert("RGB")


def build_heightmap() -> tuple[Image.Image, Image.Image]:
    x0 = math.floor(lon2x(BBOX["lon_min"], ZOOM))
    x1 = math.floor(lon2x(BBOX["lon_max"], ZOOM))
    y0 = math.floor(lat2y(BBOX["lat_max"], ZOOM))
    y1 = math.floor(lat2y(BBOX["lat_min"], ZOOM))
    jobs = [(ZOOM, x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    print(f"[dem] zoom={ZOOM} tiles={len(jobs)} grid={x1-x0+1}x{y1-y0+1}")

    tiles = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for done, result in enumerate(pool.map(fetch_tile, jobs), 1):
            tiles[(result[0], result[1])] = result[2]
            if done % 24 == 0 or done == len(jobs):
                print(f"[dem] downloaded {done}/{len(jobs)}")

    mosaic = Image.new("RGB", ((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
    for (x, y), tile in tiles.items():
        mosaic.paste(tile, ((x - x0) * 256, (y - y0) * 256))

    left = lon2x(BBOX["lon_min"], ZOOM) * 256 - x0 * 256
    right = lon2x(BBOX["lon_max"], ZOOM) * 256 - x0 * 256
    top = lat2y(BBOX["lat_max"], ZOOM) * 256 - y0 * 256
    bottom = lat2y(BBOX["lat_min"], ZOOM) * 256 - y0 * 256
    crop_box = (round(left), round(top), round(right), round(bottom))
    crop = mosaic.crop(crop_box)
    target_h = round(TARGET_W * crop.height / crop.width)
    print(f"[dem] crop={crop.size} -> {(TARGET_W, target_h)}")

    pixels = list(crop.getdata())
    elevations = [r * 256 + g + b / 256.0 - 32768.0 for r, g, b in pixels]
    grid = Image.new("F", crop.size)
    grid.putdata(elevations)
    grid = grid.resize((TARGET_W, target_h), Image.Resampling.BILINEAR)

    encoded = bytearray()
    for elev in grid.getdata():
        q = int(round((max(-11000.0, min(8850.0, elev)) + 32768.0) * 256.0))
        q = max(0, min(0xFFFFFF, q))
        encoded.extend((q >> 16, (q >> 8) & 0xFF, q & 0xFF))
    heightmap = Image.frombytes("RGB", grid.size, bytes(encoded))
    return heightmap, grid


def load_geojson() -> dict:
    meta = json.loads(http_get(GEOJSON_API, timeout=30).decode("utf-8"))
    raw = http_get(meta["download_url"], timeout=60).decode("utf-8")
    return json.loads(raw)


def rdp(points, eps=0.02):
    if len(points) <= 2:
        return points
    x1, y1 = points[0]
    x2, y2 = points[-1]
    dx, dy = x2 - x1, y2 - y1
    den = math.hypot(dx, dy)
    best_i, best_d = 0, -1.0
    for i in range(1, len(points) - 1):
        px, py = points[i]
        if den == 0:
            d = math.hypot(px - x1, py - y1)
        else:
            d = abs(dy * px - dx * py + x2 * y1 - y2 * x1) / den
        if d > best_d:
            best_i, best_d = i, d
    if best_d > eps:
        return rdp(points[: best_i + 1], eps)[:-1] + rdp(points[best_i:], eps)
    return [points[0], points[-1]]


def limit_points(ring, max_points=400):
    if len(ring) <= max_points:
        return ring
    step = len(ring) / max_points
    return [ring[int(i * step)] for i in range(max_points)]


def ring_area(ring):
    total = 0.0
    for (lon1, lat1), (lon2, lat2) in zip(ring, ring[1:] + ring[:1]):
        total += math.radians(lon2 - lon1) * (
            2.0 + math.sin(math.radians(lat1)) + math.sin(math.radians(lat2))
        )
    return abs(total * 6371.0088 ** 2 / 2.0)


def build_province_assets(features, size):
    w, h = size
    provmap = Image.new("RGB", size, (0, 0, 0))
    landmask = Image.new("L", size, 0)
    dp = ImageDraw.Draw(provmap)
    dm = ImageDraw.Draw(landmask)
    y_top, y_bottom = merc_y(BBOX["lat_max"]), merc_y(BBOX["lat_min"])

    def project(lon, lat):
        u = (lon - BBOX["lon_min"]) / (BBOX["lon_max"] - BBOX["lon_min"])
        v = (y_top - merc_y(lat)) / (y_top - y_bottom)
        return u * (w - 1), v * (h - 1)

    meta = []
    for idx, feature in enumerate(features, 1):
        pid = idx
        props = feature["properties"]
        name = str(props.get("PROVINSI") or props.get("name") or f"Provinsi {pid}")
        geom = feature["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        rings_out = []
        area = 0.0
        for poly in polys:
            outer = poly[0]
            dp.polygon([project(*p) for p in outer], fill=(pid, 0, 0))
            dm.polygon([project(*p) for p in outer], fill=255)
            for hole in poly[1:]:
                dp.polygon([project(*p) for p in hole], fill=(0, 0, 0))
                dm.polygon([project(*p) for p in hole], fill=0)
            area += ring_area(outer) - sum(ring_area(hole) for hole in poly[1:])
            rings_out.append(limit_points(rdp([[round(p[0], 5), round(p[1], 5)] for p in outer])))
        meta.append(
            {
                "id": pid,
                "code": str(props.get("KODE_PROV", pid)).zfill(2),
                "name": name,
                "areaKm2": round(area),
                "rings": rings_out,
            }
        )
    return provmap, landmask, meta


def add_stats(meta, provmap, grid, size):
    w, h = size
    y_top, y_bottom = merc_y(BBOX["lat_max"]), merc_y(BBOX["lat_min"])
    stats = {}
    pmap = list(provmap.getdata())
    hmap = list(grid.getdata())
    for i, px in enumerate(pmap):
        pid = px[0]
        if not pid:
            continue
        st = stats.setdefault(pid, {"n": 0, "sx": 0.0, "sy": 0.0, "max": -9999.0, "sum": 0.0})
        st["n"] += 1
        st["sx"] += i % w
        st["sy"] += i // w
        elev = hmap[i]
        st["sum"] += elev
        if elev > st["max"]:
            st["max"] = elev
    for entry in meta:
        st = stats.get(entry["id"])
        if not st:
            entry.update(peakM=0, centroid=[0, 0], population=0, meanElevationM=0)
            continue
        cx, cy = st["sx"] / st["n"], st["sy"] / st["n"]
        lon = BBOX["lon_min"] + cx / (w - 1) * (BBOX["lon_max"] - BBOX["lon_min"])
        merc = y_top - cy / (h - 1) * (y_top - y_bottom)
        lat = math.degrees(math.atan(math.sinh(merc)))
        population = int(entry["areaKm2"] * 88 + (entry["id"] * 7919) % 820000 + 180000)
        entry.update(
            peakM=round(st["max"]),
            centroid=[round(lon, 4), round(lat, 4)],
            population=population,
            meanElevationM=round(st["sum"] / st["n"]),
        )


def main():
    os.makedirs(ASSETS, exist_ok=True)
    heightmap, grid = build_heightmap()
    heightmap.save(os.path.join(ASSETS, "heightmap.png"), optimize=True)
    print(f"[out] heightmap.png {heightmap.size}")

    geo = load_geojson()
    features = geo["features"]
    print(f"[geo] provinces={len(features)}")
    provmap, landmask, meta = build_province_assets(features, grid.size)
    add_stats(meta, provmap, grid, grid.size)
    provmap.save(os.path.join(ASSETS, "provmap.png"), optimize=True)
    landmask.save(os.path.join(ASSETS, "landmask.png"), optimize=True)
    with open(os.path.join(ASSETS, "provinces.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {
                "bbox": BBOX,
                "zoom": ZOOM,
                "size": list(grid.size),
                "encoding": ELEV_SCALE_LABEL,
                "note": "Population figures are deterministic simulation values, not census data.",
                "provinces": meta,
            },
            fh,
            ensure_ascii=False,
            separators=(",", ":"),
        )
    print(f"[out] provmap.png {provmap.size} landmask.png {landmask.size}")
    print(f"[out] provinces.json {len(meta)} provinces, {os.path.getsize(os.path.join(ASSETS,'provinces.json'))} bytes")
    print("[done] peak sample:", [(m["name"], m["peakM"]) for m in meta[:3]])


if __name__ == "__main__":
    main()
