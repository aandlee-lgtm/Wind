"""Open-Meteo adapters (CC BY 4.0; free tier is for non-commercial use)."""
import json
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from .. import config

RENAME = dict(wind_speed_10m="wind", wind_gusts_10m="gust", wind_direction_10m="dir", precipitation_probability="pop",
              precipitation="rain", pressure_msl="pres", temperature_2m="temp", uv_index="uv", visibility="vis")


def get(url, params=None):
    if params:
        url += "?" + urllib.parse.urlencode(params, safe=",")
    req = urllib.request.Request(url, headers={"User-Agent": config.USER_AGENT})
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read(8_000_000))


def utc(s):
    return int(datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp())


def runs(now):
    """Model initialisation times. Unknown stays None; a run still syncing to all servers is not claimed."""
    out = {}
    for key, m in config.MODELS.items():
        out[key] = None
        if m["meta"]:
            try:
                d = get(config.OM_META.format(m["meta"]))
                if now - d["last_run_availability_time"] > 600:
                    out[key] = int(d["last_run_initialisation_time"])
            except (OSError, ValueError, KeyError):
                pass
    return out


def fetch_forecast(points, cell="land"):
    data = get(config.OM_FORECAST, dict(
        latitude=",".join(str(p["lat"]) for p in points), longitude=",".join(str(p["lon"]) for p in points),
        hourly=",".join(config.FC_VARS), daily="sunrise,sunset", models=",".join(config.MODELS), wind_speed_unit="kn",
        timezone="UTC", past_hours=6, forecast_hours=168, cell_selection=cell))
    return data if isinstance(data, list) else [data]


def parse_forecast(d):
    units = d["hourly_units"]
    times = [utc(t) for t in d["hourly"]["time"]]
    out = {}
    for model in config.MODELS:
        if units.get("wind_speed_10m_" + model) not in ("kn", None):
            raise ValueError("unexpected wind unit")
        cols = {short: d["hourly"].get(var + "_" + model) or [None] * len(times) for var, short in RENAME.items()}
        rows = [dict({k: v[i] for k, v in cols.items()}, t=t) for i, t in enumerate(times)]
        rows = [r for r in rows if r["wind"] is not None]
        for r in rows:  # some models take gust and mean from different grids, which can disagree
            if r["gust"] is not None and r["gust"] < r["wind"]:
                r["gust"] = None
        if rows:
            out[model] = rows
    if not out:
        raise ValueError("no model returned wind")
    daily, first = d.get("daily") or {}, next(iter(config.MODELS))
    sun = [dict(rise=utc(a), set=utc(b)) for a, b in zip(daily.get("sunrise_" + first, []), daily.get("sunset_" + first, [])) if a and b]
    return out, sun


def fetch_past(points, cell, days):
    """Hourly wind each model gave about a day earlier (24 to 48 h ahead), at each point: [{model: [(t, wind, dir)]}]."""
    data = get(config.OM_PAST, dict(
        latitude=",".join(str(p["lat"]) for p in points), longitude=",".join(str(p["lon"]) for p in points), timezone="UTC",
        hourly="wind_speed_10m_previous_day1,wind_direction_10m_previous_day1", models=",".join(config.MODELS), wind_speed_unit="kn",
        past_days=days, forecast_days=2, cell_selection=cell))
    out = []
    for d in data if isinstance(data, list) else [data]:
        h, got = d["hourly"], {}
        for m in config.MODELS:
            key = "wind_speed_10m_previous_day1_" + m
            if d["hourly_units"].get(key) not in ("kn", None):
                raise ValueError("unexpected wind unit")
            rows = [(utc(t), w, a) for t, w, a in zip(h["time"], h.get(key) or [], h.get("wind_direction_10m_previous_day1_" + m) or []) if w is not None]
            if rows:
                got[m] = rows
        out.append(got)
    if len(out) != len(points) or not any(out):
        raise ValueError("no past forecasts returned")
    return out


def fetch_marine(point, sea_level=False):
    hourly = "wave_height,wave_period,wave_direction,swell_wave_height,swell_wave_period,swell_wave_direction,ocean_current_velocity,ocean_current_direction"
    d = get(config.OM_MARINE, dict(latitude=point["lat"], longitude=point["lon"], timezone="UTC", past_days=1, forecast_days=8, wind_speed_unit="kn",  # the unit also sets the current's
                                   hourly=hourly + (",sea_level_height_msl" if sea_level else "")))
    h = d["hourly"]
    rows = [dict(t=utc(t), hs=h["wave_height"][i], tp=h["wave_period"][i], dir=h["wave_direction"][i], swell=h["swell_wave_height"][i],
                 swell_tp=h["swell_wave_period"][i], swell_dir=h["swell_wave_direction"][i]) for i, t in enumerate(h["time"])]
    rows = [r for r in rows if r["hs"] is not None]
    sea = [[utc(t), v] for t, v in zip(h["time"], h.get("sea_level_height_msl") or []) if v is not None]
    if d["hourly_units"].get("ocean_current_velocity") not in ("kn", None):
        raise ValueError("unexpected current unit")
    cur = [[utc(t), v, a] for t, v, a in zip(h["time"], h.get("ocean_current_velocity") or [], h.get("ocean_current_direction") or []) if v is not None and a is not None]  # heading towards
    if not rows and not sea:
        raise ValueError("no wave or sea-level data here")
    return dict(point=point, grid=dict(lat=d["latitude"], lon=d["longitude"]), rows=rows, sea=sea, cur=cur)
