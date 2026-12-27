"""Add "water" to each club in hrw/clubs.json: a point off the club to centre its map on.  python3 -I tools/add_water.py

Run after build_clubs.py. Water is the flat, lowest ground around a club, so the heights 1.2 km out (Open-Meteo, Copernicus DEM)
show which way it lies. It only chooses what the map shows first. It is not a depth, a coastline or a safe place.
"""
import json
import math
import time
import urllib.request
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "hrw" / "clubs.json"
RING = [(b, r) for r in (1.2,) for b in range(0, 360, 45)]


def offset(lat, lon, x, y):
    return lat + y / 110.57, lon + x / (111.32 * math.cos(math.radians(lat)))


def main():
    data = json.loads(PATH.read_text())
    clubs = data["clubs"]
    xy = [(r * math.sin(math.radians(b)), r * math.cos(math.radians(b))) for b, r in RING]
    pts = [offset(c["lat"], c["lon"], x, y) for c in clubs.values() for x, y in xy]
    high = []
    for i in range(0, len(pts), 100):
        q = "latitude=%s&longitude=%s" % (",".join("%.4f" % p[0] for p in pts[i:i + 100]), ",".join("%.4f" % p[1] for p in pts[i:i + 100]))
        with urllib.request.urlopen("https://api.open-meteo.com/v1/elevation?" + q, timeout=30) as r:
            high += json.load(r)["elevation"]
        time.sleep(12)  # the free tier allows about 600 places a minute
    assert len(high) == len(pts) and all(h is not None for h in high)
    for n, c in enumerate(clubs.values()):
        h = high[n * len(xy):(n + 1) * len(xy)]
        wet = [p for p, e in zip(xy, h) if e <= min(h) + 0.5]
        x, y = sum(p[0] for p in wet) / len(wet), sum(p[1] for p in wet) / len(wet)
        c["water"] = [round(v, 4) for v in offset(c["lat"], c["lon"], x, y)]
    rows = lambda d: "{\n" + ",\n".join(json.dumps(k) + ":" + json.dumps(v, ensure_ascii=False, separators=(",", ":")) for k, v in d.items()) + "\n}"
    PATH.write_text('{"source":%s,\n"clubs":%s,\n"zones":%s,\n"stations":%s}\n' % (json.dumps(data["source"], ensure_ascii=False), rows(clubs), rows(data["zones"]), rows(data["stations"])))
    print("%d clubs" % len(clubs))


if __name__ == "__main__":
    main()
