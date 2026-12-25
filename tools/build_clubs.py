"""Build hrw/clubs.json, the reviewed club directory.  python3 -I tools/build_clubs.py FOLDER

FOLDER holds files fetched beforehand:
  osm.json                    Overpass result: Australian sailing and yacht clubs (© OpenStreetMap contributors, ODbL)
  IDM00001.shp/.dbf           BOM public weather districts, ftp.bom.gov.au/anon/home/adfd/spatial
  IDM00003.shp/.dbf           BOM marine zones, same folder
  products/ID?1*.xml          BOM forecast products, ftp.bom.gov.au/anon/gen/fwo
  products/ID?60920.xml       BOM state observations, same folder
Each club is matched to BOM stations and zones here, once, so the running app never guesses.
"""
import json
import math
import re
import struct
import sys
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

STATES = {"N": "NSW", "V": "VIC", "Q": "QLD", "S": "SA", "W": "WA", "T": "TAS", "D": "NT"}
KEEP = {"RSYS": ("Royal Sydney Yacht Squadron", "Kirribilli", -33.8523, 151.2203), "CYCA": ("Cruising Yacht Club of Australia", "Rushcutters Bay", -33.8737, 151.2326)}
NAME = re.compile(r"\b(sailing|yacht|sail)\b.*\b(club|squadron|association|centre|center)\b|\byacht squadron\b|\bsailing squadron\b|\b\d+ ?(ft|foot|footer)s?\b.*\b(club|squadron)\b", re.I)


def dbf(path):
    b = path.read_bytes()
    n, head, size = struct.unpack("<IHH", b[4:12])
    fields, o = [], 32
    while b[o] != 13:
        fields.append((b[o:o + 11].split(b"\0")[0].decode(), b[o + 16]))
        o += 32
    out = []
    for i in range(n):
        q, row = head + i * size + 1, {}
        for k, w in fields:
            row[k] = b[q:q + w].decode("latin1").strip()
            q += w
        out.append(row)
    return out


def shapes(path):
    """Polygon rings per record, in file order."""
    b, o, out = path.read_bytes(), 100, []
    while o < len(b):
        size = struct.unpack(">i", b[o + 4:o + 8])[0] * 2
        r = b[o + 8:o + 8 + size]
        o += 8 + size
        if struct.unpack("<i", r[:4])[0] != 5:
            out.append(None)
            continue
        box = struct.unpack("<4d", r[4:36])
        parts, points = struct.unpack("<2i", r[36:44])
        starts = list(struct.unpack("<%di" % parts, r[44:44 + 4 * parts])) + [points]
        flat = struct.unpack("<%dd" % (2 * points), r[44 + 4 * parts:44 + 4 * parts + 16 * points])
        pts = list(zip(flat[::2], flat[1::2]))
        out.append(dict(box=box, rings=[pts[a:z] for a, z in zip(starts, starts[1:])]))
    return out


def inside(shape, lat, lon):
    hit = False
    for ring in shape["rings"]:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
                hit = not hit
    return hit


def km_to(shape, lat, lon, limit):
    """0 inside, else km to the nearest edge; None when further than limit."""
    kx, ky, pad = 111.32 * math.cos(math.radians(lat)), 110.57, limit / 90
    x0, y0, x1, y1 = shape["box"]
    if not (x0 - pad <= lon <= x1 + pad and y0 - pad <= lat <= y1 + pad):
        return None
    if inside(shape, lat, lon):
        return 0.0
    best = 1e9
    for ring in shape["rings"]:
        for (ax, ay), (bx, by) in zip(ring, ring[1:]):
            ax, ay, bx, by = (ax - lon) * kx, (ay - lat) * ky, (bx - lon) * kx, (by - lat) * ky
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) if dx or dy else 0
            best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best if best <= limit else None


def km(a, b, c, d):
    return math.hypot((d - b) * 111.32 * math.cos(math.radians((a + c) / 2)), (c - a) * 110.57)


def minutes(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() / 60


def text(period, kind):
    return any(t.get("type") == kind and "".join(t.itertext()).strip() for t in period.iter("text"))


def main(folder):
    marine = [dict(r, shape=s) for r, s in zip(dbf(folder / "IDM00003.dbf"), shapes(folder / "IDM00003.shp")) if s]
    districts = [dict(r, shape=s) for r, s in zip(dbf(folder / "IDM00001.dbf"), shapes(folder / "IDM00001.shp")) if s]
    # The smallest product that carries a written wind forecast for the zone.
    product = {}
    for f in sorted((folder / "products").glob("ID?1*.xml")):
        try:
            root = ET.parse(f).getroot()
        except ET.ParseError:
            continue
        zones = [a for a in root.iter("area") if "_MW" in a.get("aac", "")]
        for a in zones:
            if any(p.get("index") and text(p, "forecast_winds") for p in a.findall("forecast-period")):
                best = product.get(a.get("aac"))
                if not best or len(zones) < best[1]:
                    product[a.get("aac")] = (f.stem, len(zones), a.get("description"))
    stations = []
    for f in sorted((folder / "products").glob("ID?60920.xml")):
        root = ET.parse(f).getroot()
        latest = max(p.get("time-utc") for p in root.iter("period"))
        for s in root.iter("station"):
            got = {e.get("type") for e in s.iter("element") if (e.text or "").strip()}
            p = s.find("period")
            if p is None or "wind_spd" not in got or not s.get("wmo-id") or re.search(r"\bPCS\d|portable|\bdefence\b", (s.get("description") or "") + s.get("stn-name"), re.I):
                continue
            if minutes(latest) - minutes(p.get("time-utc")) > 60:  # daily or idle stations
                continue
            lat, lon = float(s.get("lat")), float(s.get("lon"))
            sea = [d for d in (km_to(z["shape"], lat, lon, 40) for z in marine) if d is not None]
            stations.append(dict(id=s.get("wmo-id"), state=f.stem[2], name=" ".join((s.get("description") or s.get("stn-name").title()).split()), lat=lat, lon=lon,
                                 height_m=round(float(s.get("stn-height") or 0)), bom_id=s.get("bom-id"), tz=s.get("tz"),
                                 pres="msl_pres" in got or "pres" in got, sea=min(sea, default=40)))

    found = [(k,) + v for k, v in KEEP.items()]
    for e in json.loads((folder / "osm.json").read_text())["elements"]:
        t = e["tags"]
        name = " ".join((t.get("name") or "").split())
        if not NAME.search(name) or len(name.split()) < 3 or re.search(r"\b(marina|canoe|rowing|bistro|restaurant|car ?park|jetty|shed|storage|start(ing|ers)?|tower|slip|ramp|road|street|picnic|shelter|platform)\b", name, re.I) or t.get("disused:club"):
            continue
        at = e if "lat" in e else e["center"]
        place = t.get("addr:suburb") or t.get("addr:city") or ""
        same = lambda f: re.sub(r"\W|and|inc\b|the ", "", f[1].lower()) == re.sub(r"\W|and|inc\b|the ", "", name.lower()) and km(f[3], f[4], at["lat"], at["lon"]) < 5
        if not any(same(f) for f in found):
            found.append((None, name, place, round(at["lat"], 4), round(at["lon"], 4)))

    clubs, used, skipped = {}, {}, []
    for cid, name, place, lat, lon in found:
        near = sorted(((km_to(d["shape"], lat, lon, 30), i) for i, d in enumerate(districts) if km_to(d["shape"], lat, lon, 30) is not None))
        local = sorted((d, z["AAC"]) for z in marine if z["TYPE"] != "Coastal" for d in [km_to(z["shape"], lat, lon, 3)] if d is not None and z["AAC"] in product)
        coast = sorted((d, z["AAC"]) for z in marine if z["TYPE"] == "Coastal" for d in [km_to(z["shape"], lat, lon, 25)] if d is not None and z["AAC"] in product)
        rank = []
        for s in stations:
            d = km(lat, lon, s["lat"], s["lon"])
            if d <= 60 and (s["height_m"] <= 150 or not (local or coast)):
                # Stations by the water say more about the course than equally near inland ones.
                rank.append((d + (min(s["sea"], 15) if (local or coast) else 0), d, s["id"]))
        seen, best = set(), []
        for r in sorted(rank):
            label = next(s["name"] for s in stations if s["id"] == r[2])
            if label not in seen:
                seen.add(label)
                best.append(r)
        rank = best[:5]
        if not rank or not near:
            skipped.append(name)
            continue
        first = next(s for s in stations if s["id"] == rank[0][2])
        district = districts[near[0][1]]
        slug = cid or re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        if slug in clubs:
            slug += "-" + first["state"].lower() + str(len(clubs))
        ids = [r[2] for r in rank]
        used.update({i: next(s for s in stations if s["id"] == i) for i in ids})
        clubs[slug] = dict(name=name, place=place or district["DIST_NAME"], state=first["state"], tz=first["tz"], lat=lat, lon=lon, stations=ids, near_km=round(rank[0][1], 1),
                           local=local[0][1] if local else None, coast=coast[0][1] if coast else None, district=district["AAC"], district_name=district["DIST_NAME"],
                           weather=next((i for i in ids if used[i]["pres"]), ids[0]))
    zones = {a: dict(product=product[a][0], name=product[a][2]) for a in sorted({c[k] for c in clubs.values() for k in ("local", "coast") if c[k]})}
    keep = ("name", "state", "lat", "lon", "height_m", "bom_id")
    out = dict(source="Club names and positions © OpenStreetMap contributors (ODbL). Stations and zones: Bureau of Meteorology.",
               clubs=clubs, zones=zones, stations={i: {k: s[k] for k in keep} for i, s in sorted(used.items())})
    path = Path(__file__).resolve().parent.parent / "hrw" / "clubs.json"
    rows = lambda d: "{\n" + ",\n".join(json.dumps(k) + ":" + json.dumps(v, ensure_ascii=False, separators=(",", ":")) for k, v in d.items()) + "\n}"
    path.write_text('{"source":%s,\n"clubs":%s,\n"zones":%s,\n"stations":%s}\n' % (json.dumps(out["source"], ensure_ascii=False), rows(clubs), rows(zones), rows(out["stations"])))
    print("%d clubs, %d zones, %d stations. No nearby station: %s" % (len(clubs), len(zones), len(used), ", ".join(skipped) or "none"))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
