"""Bureau of Meteorology adapters, using only the public anonymous FTP service."""
import ftplib
import io
import json
import tarfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from .. import config

MAX_BYTES = 40_000_000
RELEVANT = {"NSW_MW009": "Harbour", "NSW_MW004": "Coastal", "NSW_PW005": "Metropolitan", "NSW_FA001": "Statewide"}
IGNORED_HAZARDS = {"SHW"}  # sheep graziers
LIMITS = dict(wind=(0, 150), gust=(0, 200), dir=(0, 360), temp=(-15, 55), feels=(-30, 65), pres=(900, 1060),
              rain=(0, 1000), hum=(0, 100), vis=(0, 200))


def fetch(names, pattern=None):
    """Download approved product files in one FTP session. pattern filters the directory listing."""
    out = {}
    with ftplib.FTP(config.BOM_FTP_HOST, timeout=30) as ftp:
        ftp.login()
        ftp.cwd(config.BOM_FTP_DIR)
        names = list(names)
        if pattern:
            names += [n for n in ftp.nlst() if pattern(n)]
        for name in names:
            buf = io.BytesIO()

            def take(chunk):
                if buf.tell() + len(chunk) > MAX_BYTES:
                    raise ValueError("%s is larger than expected" % name)
                buf.write(chunk)
            ftp.retrbinary("RETR " + name, take)
            out[name] = buf.getvalue()
    return out


def iso(s):
    return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()) if s else None


def clean(key, value):
    """Number within physical limits, else None. Sentinels such as -9999 are rejected here."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    lo, hi = LIMITS[key]
    return v if lo <= v <= hi else None


def tidy(row, now):
    """Apply cross-field rules shared by both observation formats."""
    if row["t"] > now + 600:
        return None
    if row["wind"] == 0:
        row["dir"] = None  # calm has no direction
    elif row["dir"] is not None:
        row["dir"] %= 360
    if row["gust"] is not None and row["wind"] is not None and row["gust"] < row["wind"]:
        row["gust"] = None  # inconsistent pair
    return row if any(row[k] is not None for k in LIMITS) else None


XML_MAP = dict(wind="wind_spd", gust="wind_gust_spd", dir="wind_dir_deg", temp="air_temperature", feels="apparent_temp",
               pres="msl_pres", rain="rainfall", hum="rel-humidity", vis="vis_km")
JSON_MAP = dict(wind="wind_spd_kt", gust="gust_kt", dir="wind_dir_deg", temp="air_temp", feels="apparent_t",
                pres="press_msl", rain="rain_trace", hum="rel_hum", vis="vis_km")


def parse_obs(xml, now):
    root = ET.fromstring(xml)
    rows = []
    for st in root.iter("station"):
        sid = st.get("wmo-id")
        if sid not in config.STATIONS:
            continue
        for p in st.iter("period"):
            vals = {}
            for e in p.iter("element"):
                vals.setdefault(e.get("type"), e.text)
            row = {k: clean(k, vals.get(v)) for k, v in XML_MAP.items()}
            row = tidy(dict(row, station=sid, t=iso(p.get("time-utc"))), now)
            if row:
                rows.append(row)
    if not rows:
        raise ValueError("no configured stations in observations product")
    return rows, iso(root.findtext("amoc/issue-time-utc"))


def parse_history(blob, now):
    rows = []
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tar:
        for m in tar:
            sid = m.name.split(".")[-2] if m.name.endswith(".json") else None
            if sid not in config.STATIONS or not m.isfile():
                continue
            for d in json.load(tar.extractfile(m))["observations"]["data"]:
                t = int(datetime.strptime(d["aifstime_utc"], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc).timestamp())
                row = tidy(dict({k: clean(k, d.get(v)) for k, v in JSON_MAP.items()}, station=sid, t=t), now)
                if row:
                    rows.append(row)
    if not rows:
        raise ValueError("no configured stations in 72-hour archive")
    return rows


def _text(el, kind):
    t = next((x for x in el.iter("text") if x.get("type") == kind), None)
    return " ".join("".join(t.itertext()).split()) if t is not None else None


def is_warning_file(name):
    return name.startswith("IDN2") and name.endswith(".xml") and name.count(".") == 1


def parse_warning(name, xml):
    """Return hazards in one product that cover Sydney waters, the city, or the whole state."""
    root = ET.fromstring(xml)
    amoc = root.find("amoc")
    issued, expiry = iso(amoc.findtext("issue-time-utc")), iso(amoc.findtext("expiry-time"))
    title = _text(root, "warning_title") or name
    headline = _text(root, "warning_headline")
    status = amoc.findtext("status")
    if status not in (None, "O"):  # operational products only, never tests or exercises
        return []
    parents = {c: p for p in root.iter() for c in p}
    out, hazards = [], list(root.iter("hazard"))
    for h in hazards:
        if h.get("type") in IGNORED_HAZARDS or h.get("phase") == "CAN":
            continue
        areas = [a for a in h.iter("area") if a.get("phase") != "CAN" and a.get("aac") in RELEVANT]
        if not areas:
            continue
        period = h if h.get("start-time-utc") else parents.get(h)
        base = _text(h, "warning_phenomena") or title
        out.append(dict(product=name[:-4], title=base, summary=headline or title, scopes=sorted({RELEVANT[a.get("aac")] for a in areas}),
                        areas=[a.get("description") for a in areas], severity=h.get("severity"), issued=issued,
                        start=iso(period.get("start-time-utc")) if period is not None else None,
                        end=iso(period.get("end-time-utc")) if period is not None else None, expiry=expiry,
                        issuer="Bureau of Meteorology", url="https://www.bom.gov.au/nsw/warnings/"))
    if not hazards and amoc.findtext("phase") != "CAN":
        body = " ".join("".join(root.itertext()).split())
        if any(w in body for w in ("Sydney", "Metropolitan")):
            out.append(dict(product=name[:-4], title=title, summary=headline or "Mentions Sydney. Read the official text for the area affected.",
                            scopes=["Check area"], areas=[], severity=None, issued=issued, start=None, end=None, expiry=expiry,
                            issuer="Bureau of Meteorology", url="https://www.bom.gov.au/nsw/warnings/"))
    return out


def active(warnings, now):
    """Warnings neither expired nor ended. Future ones stay, flagged as upcoming."""
    out = []
    for w in warnings:
        if (w["expiry"] and w["expiry"] <= now) or (w["end"] and w["end"] <= now):
            continue
        out.append(dict(w, upcoming=bool(w["start"] and w["start"] > now)))
    rank = {"Harbour": 0, "Metropolitan": 1, "Check area": 2, "Coastal": 3, "Statewide": 4}
    return sorted(out, key=lambda w: (w["upcoming"], min(rank[s] for s in w["scopes"])))


def parse_forecast(xml, aac):
    root = ET.fromstring(xml)
    area = next((a for a in root.iter("area") if a.get("aac") == aac), None)
    if area is None:
        raise ValueError("%s missing from forecast product" % aac)
    periods = []
    for p in area.findall("forecast-period"):
        if p.get("index") is None:
            continue
        get = lambda k: _text(p, "forecast_" + k)
        periods.append(dict(start=iso(p.get("start-time-utc")), end=iso(p.get("end-time-utc")), winds=get("winds"), seas=get("seas"),
                            swell=" ".join(x for x in (get("swell1"), get("swell2")) if x) or None, weather=get("weather"), caution=get("caution")))
    return dict(area=area.get("description"), issued=iso(root.findtext("amoc/issue-time-utc")), periods=periods)
