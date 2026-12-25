"""Read models behind the HTTP API. Reads storage only, except custom pins (bounded, cached)."""
import threading
import time

from . import calc, config
from .sources import bom, openmeteo, tides

HOUR = 3600


class BadRequest(ValueError):
    pass


def num(q, key, default, lo, hi, cast=float):
    raw = q.get(key)
    if raw in (None, ""):
        return default
    try:
        v = cast(raw)
    except ValueError:
        raise BadRequest("%s must be a number" % key)
    if not lo <= v <= hi:  # also rejects NaN
        raise BadRequest("%s must be between %s and %s" % (key, lo, hi))
    return v


def pick(q, key, allowed, default):
    v = q.get(key) or default
    if v not in allowed:
        raise BadRequest("unknown %s" % key)
    return v


class Service:
    def __init__(self, db, collector=None):
        self.db, self.collector = db, collector
        self.tides = tides.load()
        self.custom, self.custom_lock = {}, threading.Lock()

    # ---- sources
    def sources(self, now):
        known, out = self.db.sources(), []
        for sid, s in config.SCHEDULE.items():
            r = known.get(sid, {})
            ok = r.get("success")
            state = "waiting" if not r.get("attempt") else "unavailable" if not ok else "stale" if now - ok > s["stale"] else "ok"
            out.append(dict(id=sid, name=s["name"], url=s["url"], every_s=s["every"], state=state, last_success=ok,
                            last_attempt=r.get("attempt"), error=r.get("error"), fails=r.get("fails", 0), issued=r.get("issued")))
        ev = self.tides["events"]
        out.append(dict(id="tides", name="NSW tide tables (imported PDF)", url=config.NSW_TIDE_PAGE, every_s=None,
                        state="ok" if ev and ev[-1]["t"] > now else "unavailable", last_success=(self.tides["meta"] or {}).get("imported"),
                        last_attempt=None, error=None if ev and ev[-1]["t"] > now else "No current tide table imported. Run tools/import_tides.py.",
                        fails=0, issued=None))
        return out

    # ---- now
    def station(self, sid, now):
        meta = config.STATIONS[sid]
        rows = self.db.series(sid, now - 4 * HOUR)
        windy = [r for r in rows if r["wind"] is not None]
        last = windy[-1] if windy else None
        if last is None:
            older = [r for r in self.db.series(sid, now - 72 * HOUR) if r["wind"] is not None]
            last = older[-1] if older else None
        out = dict(meta, id=sid, type="measured", latest=None, status="unavailable", age_s=None, dynamics=[], spread=None)
        if last:
            age = now - last["t"]
            keys = ("t", "wind", "gust", "dir", "src", "fetched")
            out.update(latest=dict({k: last[k] for k in keys}, point=calc.point(last["dir"])), age_s=age,
                       status="stale" if age > config.OBS_STALE_S else "ok",
                       spread=None if last["gust"] is None else last["gust"] - last["wind"])
            if out["status"] == "ok":
                out["dynamics"] = [calc.change(windy, m) for m in (10, 30, 60)]
        return out

    def warnings(self, now):
        d, fetched = self.db.doc("warnings")
        if d is None:
            return dict(status="unavailable", checked=None, items=[], products=[])
        fresh = now - fetched <= config.SCHEDULE["bom_warnings"]["stale"]
        return dict(status="ok" if fresh else "stale", checked=fetched, items=bom.active(d["items"], now), products=d["products"])

    def tide(self, now, start=None, end=None):
        ev = self.tides["events"]
        if not ev or ev[-1]["t"] <= now:
            return dict(status="unavailable", reason="No current official tide table has been imported", url=config.NSW_TIDE_PAGE)
        a, b = start or now - 14 * HOUR, end or now + 40 * HOUR
        return dict(calc.tide_state(ev, now), status="ok", meta=self.tides["meta"], events=[e for e in ev if a <= e["t"] <= b],
                    measured=None, measured_note="No licensed gauge feed: predictions only")

    def weather(self, now):
        """Slow-changing readings from Observatory Hill."""
        rows = self.db.series("94768", now - 4 * HOUR)
        out = {}
        for k in ("temp", "feels", "pres", "rain", "hum", "vis"):
            got = [r for r in rows if r[k] is not None]
            if got and now - got[-1]["t"] <= 2 * HOUR:
                out[k] = dict(v=got[-1][k], t=got[-1]["t"])
        if "pres" in out:
            then = calc.nearest([r for r in rows if r["pres"] is not None], out["pres"]["t"] - 3 * HOUR, 900)
            out["pres"]["change3h"] = round(out["pres"]["v"] - then["pres"], 1) if then else None
        return dict(station="Observatory Hill", readings=out)

    def state(self, q):
        now = int(time.time())
        area = pick(q, "area", config.AREAS, "central")
        official, off_t = self.db.doc("official")
        stations = [self.station(s, now) for s in config.STATIONS]
        sun, _ = self.db.doc("sun")
        return dict(now=now, area=area, areas=config.AREAS, clubs=config.CLUBS, stations=stations, warnings=self.warnings(now),
                    tide=self.tide(now), weather=self.weather(now), official=dict(official or {}, fetched=off_t), sun=sun or [],
                    sources=self.sources(now), links=config.LINKS, summary=self.summary(stations, now),
                    models={k: v["name"] for k, v in config.MODELS.items()}, waves=self.waves_now(now))

    def waves_now(self, now):
        m, fetched = self.db.doc("marine")
        if not m or now - fetched > config.SCHEDULE["marine"]["stale"]:
            return None
        return dict(point=m["point"], grid=m["grid"], fetched=fetched, rows=[r for r in m["rows"] if now - HOUR < r["t"] <= now + 12 * HOUR])

    def summary(self, stations, now):
        """Short factual lines. A fact is left out when its source is missing or stale."""
        ok = {s["id"]: s for s in stations if s["status"] == "ok"}
        out = []
        a, b = ok.get("94769"), ok.get("95766")
        if a and b and abs(a["latest"]["t"] - b["latest"]["t"]) <= 600:
            d = b["latest"]["wind"] - a["latest"]["wind"]
            if abs(d) >= 2:
                out.append("Wedding Cake West %d kt %s than Fort Denison" % (abs(d), "stronger" if d > 0 else "lighter"))
        k = ok.get("95756")
        if k and a and k["latest"]["dir"] is not None and calc.in_sector(k["latest"]["dir"], 135, 225) and k["latest"]["wind"] >= 15 \
                and not calc.in_sector(a["latest"]["dir"], 135, 225):
            out.append("Southerly %d kt at Kurnell, not yet at Fort Denison" % k["latest"]["wind"])
        return out

    # ---- series and forecast
    def series(self, q):
        now = int(time.time())
        hours = num(q, "hours", 12, 0.5, 72)
        keys = ("t", "wind", "gust", "dir")
        return dict(now=now, stations={s: [{k: r[k] for k in keys} for r in self.db.series(s, now - int(hours * HOUR) - 900)
                                           if r["wind"] is not None] for s in config.STATIONS})

    def custom_forecast(self, lat, lon):
        key = (round(lat, 2), round(lon, 2))
        with self.custom_lock:
            hit = self.custom.get(key)
            if hit and time.time() - hit["fetched"] < 1800:
                return hit
            recent = [c for c in self.custom.values() if time.time() - c["fetched"] < 60]
            if len(recent) >= 5:
                raise BadRequest("too many new pins this minute, try again shortly")
            d = openmeteo.fetch_forecast([dict(lat=key[0], lon=key[1])])[0]
            parsed, _ = openmeteo.parse_forecast(d)
            self.custom[key] = dict(fetched=int(time.time()), models=parsed)
            while len(self.custom) > 50:
                self.custom.pop(min(self.custom, key=lambda k: self.custom[k]["fetched"]))
            return self.custom[key]

    def models_for(self, q):
        if q.get("lat"):
            box = config.CUSTOM_BOX
            c = self.custom_forecast(num(q, "lat", None, *box["lat"]), num(q, "lon", 151.2254, *box["lon"]))
            return {m: dict(rows=r, fetched=c["fetched"], run=None) for m, r in c["models"].items()}
        area = pick(q, "area", config.AREAS, "central")
        got = {m: self.db.latest_fc(area, m) for m in config.MODELS}
        return {m: v for m, v in got.items() if v["rows"]}

    def next_change(self, rows, now):
        ahead = [r for r in rows if now - HOUR < r["t"] <= now + 12 * HOUR]
        if not ahead:
            return None
        base = ahead[0]
        for r in ahead[1:]:
            dw = r["wind"] - base["wind"]
            turn = calc.delta(base["dir"], r["dir"]) if None not in (base["dir"], r["dir"]) and min(r["wind"], base["wind"]) >= calc.LIGHT_KT else 0
            if abs(dw) >= 5 or abs(turn) >= 30:
                return dict(t=r["t"], wind=r["wind"], dir=r["dir"], point=calc.point(r["dir"]), dwind=round(dw), turn=round(turn))
        return None

    def forecast(self, q):
        now = int(time.time())
        models = self.models_for(q)
        stale = config.SCHEDULE["models"]["stale"]
        success = (self.db.sources().get("models") or {}).get("success")
        keys = ("t", "wind", "gust", "dir", "pop", "rain", "pres", "uv", "vis", "temp")
        out = {m: dict(name=config.MODELS[m]["name"], run=v["run"], fetched=v["fetched"], next_change=self.next_change(v["rows"], now),
                       rows=[{k: r.get(k) for k in keys} for r in v["rows"]]) for m, v in models.items()}
        status = "unavailable" if not out else "ok" if q.get("lat") or (success and now - success <= stale) else "stale"
        return dict(now=now, status=status, checked=success, models=out)

    # ---- plan
    def session(self, q):
        now = int(time.time())
        date, start_s = q.get("date") or calc.local(now).strftime("%Y-%m-%d"), q.get("start") or "13:00"
        try:
            start = calc.to_utc(date, start_s)
        except ValueError as e:
            raise BadRequest(str(e))
        end = start + int(num(q, "minutes", 180, 30, 1440, int)) * 60
        area = pick(q, "area", config.AREAS, "central")
        models = self.models_for(q)
        primary = pick(q, "model", config.MODELS, "ecmwf_ifs025")
        sums = {m: calc.session(v["rows"], start, end) for m, v in models.items()}
        sums = {m: s for m, s in sums.items() if s}
        limits = dict(max_wind=num(q, "max_wind", None, 1, 100), max_gust=num(q, "max_gust", None, 1, 150),
                      min_wind=num(q, "min_wind", None, 0, 60), max_shift=num(q, "max_shift", None, 5, 180))
        flags = []
        for m, s in sums.items():
            name = config.MODELS[m]["name"]
            if limits["max_wind"] and s["wind_max"] > limits["max_wind"]:
                flags.append("%s mean wind reaches %d kt, above your %d kt" % (name, round(s["wind_max"]), limits["max_wind"]))
            if limits["max_gust"] and s["gust_max"] is not None and s["gust_max"] > limits["max_gust"]:
                flags.append("%s gusts reach %d kt, above your %d kt" % (name, round(s["gust_max"]), limits["max_gust"]))
            if limits["min_wind"] and s["wind_min"] < limits["min_wind"]:
                flags.append("%s mean wind drops to %d kt, below your %d kt" % (name, round(s["wind_min"]), limits["min_wind"]))
            if limits["max_shift"] and s["max_step"] is not None and abs(s["max_step"]) > limits["max_shift"]:
                flags.append("%s shifts %d° within an hour, above your %d°" % (name, abs(round(s["max_step"])), limits["max_shift"]))
        length, windows = end - start, []
        day0 = calc.day_start(start)
        rows = models.get(primary, {}).get("rows", [])
        for h in range(6, 20, 2):
            a = day0 + h * HOUR
            s = calc.session(rows, a, a + length) if a + length > now else None
            if s and rows[-1]["t"] >= a + length:
                windows.append(dict(s, start=a, end=a + length))
        sid = config.AREAS[area]["station"]
        obs = [dict(t=r["t"], wind=r["wind"], gust=r["gust"], dir=r["dir"]) for r in self.db.series(sid, start - 3 * HOUR, min(now, end + HOUR)) if r["wind"] is not None]
        sun = next((s for s in (self.db.doc("sun")[0] or []) if s["rise"] >= day0 and s["rise"] < day0 + 86400), None)
        marine, m_t = self.db.doc("marine")
        waves = None
        if area == "heads" and not q.get("lat") and marine:
            wr = [r for r in marine["rows"] if start - HOUR < r["t"] < end + HOUR]
            waves = dict(point=marine["point"], grid=marine["grid"], fetched=m_t, rows=wr) if wr else None
        warn = self.warnings(now)
        warn["items"] = [w for w in warn["items"] if (w["start"] or 0) < end and (w["end"] or w["expiry"] or end) > start]
        return dict(now=now, start=start, end=end, area=area, station=sid, primary=primary, summaries=sums, flags=flags, limits=limits,
                    agreement=calc.agreement({m: v["rows"] for m, v in models.items()}, start, end), windows=windows, observed=obs, sun=sun,
                    tide=self.tide(now, start - 8 * HOUR, end + 8 * HOUR), waves=waves, warnings=warn, official=self.db.doc("official")[0],
                    custom=bool(q.get("lat")))

    def briefing(self, q):
        s = self.session(q)
        now, f = s["now"], lambda t, p="%a %-d %b %H:%M": calc.local(t).strftime(p)
        L = ["HARBOUR RACE WEATHER: planning briefing", "Prepared %s Sydney time" % f(now),
             "%s, %s to %s" % ("Custom pin" if s["custom"] else config.AREAS[s["area"]]["name"], f(s["start"]), f(s["end"])), ""]
        w = s["warnings"]
        if w["status"] != "ok":
            L.append("WARNINGS: feed %s. Check bom.gov.au/nsw/warnings" % w["status"])
        elif w["items"]:
            L += ["WARNING: %s (%s) issued %s" % (x["title"], ", ".join(x["areas"]) or "see official text", f(x["issued"])) for x in w["items"]]
        else:
            L.append("Warnings: none listed by BOM for this window, checked %s. This can change." % f(w["checked"], "%H:%M"))
        st = self.station(s["station"], now)
        if st["latest"]:
            o = st["latest"]
            L.append("Observed, %s %s: %d kt%s%s%s" % (st["name"], f(o["t"], "%a %H:%M"), o["wind"],
                     " gusting %d" % o["gust"] if o["gust"] is not None else "", " from %s %03d°T" % (o["point"], o["dir"]) if o["dir"] is not None else "",
                     " (STALE)" if st["status"] == "stale" else ""))
        else:
            L.append("Observed: unavailable")
        L.append("")
        for m, x in s["summaries"].items():
            d = "" if x["dir_from"] is None else ", from %03d° to %03d°T" % (x["dir_from"] % 360, x["dir_to"] % 360)
            L.append("%s: %d-%d kt%s%s%s" % (config.MODELS[m]["name"], round(x["wind_min"]), round(x["wind_max"]),
                     ", gust %d" % round(x["gust_max"]) if x["gust_max"] is not None else "", d, ", rain chance %d%%" % x["pop_max"] if x["pop_max"] is not None else ""))
        if not s["summaries"]:
            L.append("Forecast models: unavailable for this window")
        if s["agreement"]:
            L.append("Model spread: up to %d kt and %d° across %d models" % (round(s["agreement"]["speed_spread"]), round(s["agreement"]["dir_spread"]), s["agreement"]["models"]))
        key = "coastal" if s["area"] == "heads" else "enclosed"
        p = next((p for p in ((s["official"] or {}).get(key) or {}).get("periods", []) if p["start"] < s["end"] and p["end"] > s["start"]), None)
        if p:
            L += ["", "BOM %s: %s" % (s["official"][key]["area"], p["winds"] or ""), p["weather"] or ""]
        if s["tide"]["status"] == "ok":
            inside = [e for e in s["tide"]["events"] if s["start"] - 4 * HOUR <= e["t"] <= s["end"] + 4 * HOUR]
            L.append("Tide, Fort Denison predicted: " + ", ".join("%s %.2f m %s" % (e["type"], e["h"], f(e["t"], "%H:%M")) for e in inside))
        else:
            L.append("Tide: unavailable")
        L += ["Review: " + x for x in s["flags"]]
        L += ["", "Sources: Bureau of Meteorology; Open-Meteo.com (CC BY 4.0); Transport for NSW tide tables.",
              "Independent planning aid. Not a safety clearance. Check official warnings, notices and race instructions."]
        return dict(text="\n".join(L))

    # ---- history
    def history(self, q):
        now = int(time.time())
        sid = pick(q, "station", config.STATIONS, "94769")
        days = num(q, "days", 3, 1, 30, int)
        sector = dict(lo=num(q, "lo", 20, 0, 360), hi=num(q, "hi", 80, 0, 360), min_kt=num(q, "min_kt", 8, 1, 40), persist_min=num(q, "persist", 60, 30, 240))
        t0 = calc.day_start(now)
        starts = [t0]
        while len(starts) < days:
            starts.append(calc.day_start(starts[-1] - HOUR))
        rows = [r for r in self.db.series(sid, starts[-1]) if r["wind"] is not None]
        out, keys = [], ("t", "wind", "gust", "dir")
        for a in reversed(starts):
            b = calc.next_day(a)
            mine = [r for r in rows if a <= r["t"] < b]
            on = calc.onset(mine, a, now, **sector)
            out.append(dict(day=a, end=b, rows=[{k: r[k] for k in keys} for r in mine], coverage=round(calc.day_bins(mine, a, 0, 24), 2), **{k: on[k] for k in ("status", "onset")}))
        first = self.db.c.execute("SELECT MIN(t) t FROM obs WHERE station=?", (sid,)).fetchone()["t"]
        return dict(now=now, station=sid, days=out, sector=sector, summary=calc.onset_summary(out), archive_from=first)

    MIN_SIMILAR = 10

    def similar(self, q):
        now = int(time.time())
        sid = pick(q, "station", config.STATIONS, "94769")

        def morning(a):
            rows = [r for r in self.db.series(sid, a + 7 * HOUR, a + 10 * HOUR) if r["wind"] is not None]
            if len(rows) < 4:
                return None
            pres = [r["pres"] for r in self.db.series("94768", a + 7 * HOUR, a + 10 * HOUR) if r["pres"] is not None]
            return dict(day=a, wind=sum(r["wind"] for r in rows) / len(rows), dir=calc.vector_mean([r["dir"] for r in rows], [r["wind"] for r in rows]),
                        pres=sum(pres) / len(pres) if pres else None)
        today = morning(calc.day_start(now))
        past, a = [], calc.day_start(now)
        for _ in range(180):
            a = calc.day_start(a - HOUR)
            m = morning(a)
            if m:
                past.append(m)
        out = dict(today=today, available=len(past), needed=self.MIN_SIMILAR, matches=[])
        if today and len(past) >= self.MIN_SIMILAR:
            def score(m):
                turn = 90 if None in (m["dir"], today["dir"]) else abs(calc.delta(m["dir"], today["dir"]))
                dp = 5 if None in (m["pres"], today["pres"]) else abs(m["pres"] - today["pres"])
                return turn / 30 + abs(m["wind"] - today["wind"]) / 4 + dp / 5
            for m in sorted(past, key=score)[:3]:
                pm = [r for r in self.db.series(sid, m["day"] + 12 * HOUR, m["day"] + 18 * HOUR) if r["wind"] is not None]
                g = [r["gust"] for r in pm if r["gust"] is not None]
                out["matches"].append(dict(m, pm_wind=sum(r["wind"] for r in pm) / len(pm) if pm else None, pm_gust=max(g) if g else None,
                                           pm_dir=calc.vector_mean([r["dir"] for r in pm], [r["wind"] for r in pm]) if pm else None))
        return out

    def verification(self, q):
        """Score forecasts held before the event against what was then observed."""
        now = int(time.time())
        lead = num(q, "lead", 6, 1, 24, int)
        out = []
        for area, a in config.AREAS.items():
            if not a["station_in_area"]:
                continue
            obs = [r for r in self.db.series(a["station"], now - 31 * 86400) if r["wind"] is not None]
            by_hour = {}
            for r in obs:
                by_hour.setdefault((r["t"] + HOUR - 1) // HOUR, []).append(r)
            for m in config.MODELS:
                rows = self.db.c.execute("SELECT t, wind, gust, dir, MAX(fetched) f FROM fc WHERE area=? AND model=? AND t<=? AND t>? AND t-fetched>=? "
                                         "GROUP BY t", (area, m, now, now - 30 * 86400, lead * HOUR)).fetchall()
                pairs = []
                for r in rows:
                    hour = by_hour.get(r["t"] // HOUR, [])
                    o = calc.nearest(hour + by_hour.get(r["t"] // HOUR + 1, []), r["t"], 600)
                    gs = [x["gust"] for x in hour if x["gust"] is not None]
                    pairs.append(dict(fw=r["wind"], fg=r["gust"], fd=r["dir"], ow=o and o["wind"], od=o and o["dir"], og=max(gs) if len(gs) >= 2 else None))
                out.append(dict(area=a["name"], station=config.STATIONS[a["station"]]["name"], model=config.MODELS[m]["name"], **calc.verify(pairs)))
        return dict(lead_hours=lead, days=30, rows=out)
