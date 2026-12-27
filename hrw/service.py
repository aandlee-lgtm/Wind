"""Read models behind the HTTP API. Reads storage only, except custom pins (bounded, cached)."""
import threading
import time

from . import calc, config, strategy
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
        self.skills = {}

    def venue(self, q):
        """The place for this request. Opening one starts its collection."""
        v = config.venue(config.venue_id(pick(q, "club", config.CLUBS, config.DEFAULT_CLUB)))
        if self.collector:
            self.collector.open(v["id"])
        return v

    def clubs(self, q):
        return dict(source=config.CLUB_SOURCE, clubs=[dict(id=k, name=c["name"], place=c["place"], state=config.BOM_STATES[c["state"]].upper(), short=config.short(k))
                                                      for k, c in config.CLUBS.items()])

    def job(self, sid, v):
        return sid + ":" + (v["state"] if config.SCHEDULE[sid]["scope"] == "state" else v["id"])

    def official(self, v):
        got = {k: self.db.doc("official:" + v[k]) if v[k] else (None, None) for k in ("enclosed", "coastal")}
        return dict({k: d for k, (d, _) in got.items()}, fetched=max((t for _, t in got.values() if t), default=None))

    # ---- sources
    def sources(self, v, now):
        known, out = self.db.sources(), []
        urls = dict(bom_obs=v["obs_url"], bom_history=v["obs_url"], bom_warnings=v["warn_url"], bom_forecast=v["marine_url"],
                    models="https://open-meteo.com/en/docs", skill="https://open-meteo.com/en/docs/previous-runs-api", marine="https://open-meteo.com/en/docs/marine-weather-api")
        for sid, s in config.SCHEDULE.items():
            if sid == "marine" and not v["marine"] or sid == "bom_forecast" and not (v["enclosed"] or v["coastal"]):
                continue
            r = known.get(self.job(sid, v), {})
            ok = r.get("success")
            state = "waiting" if not r.get("attempt") else "unavailable" if not ok else "stale" if now - ok > s["stale"] else "ok"
            out.append(dict(id=sid, name=s["name"] + (", " + config.BOM_STATES[v["state"]].upper() if s["scope"] == "state" else ""), url=urls[sid], every_s=s["every"],
                            state=state, last_success=ok, last_attempt=r.get("attempt"), error=r.get("error"), fails=r.get("fails", 0), issued=r.get("issued")))
        if v["tides"]:
            ev = self.tides["events"]
            good = ev and ev[-1]["t"] > now
            out.append(dict(id="tides", name="NSW tide tables (imported PDF)", url=config.NSW_TIDE_PAGE, every_s=None,
                            state="ok" if good else "unavailable", last_success=(self.tides["meta"] or {}).get("imported"),
                            last_attempt=None, error=None if good else "No current tide table imported. Run tools/import_tides.py.", fails=0, issued=None))
        return out

    # ---- now
    def station(self, v, sid, now):
        meta = v["stations"][sid]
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

    def warnings(self, v, now):
        d, fetched = self.db.doc("warnings:" + v["state"])
        if d is None:
            return dict(status="unavailable", checked=None, items=[], products=[])
        fresh = now - fetched <= config.SCHEDULE["bom_warnings"]["stale"]
        return dict(status="ok" if fresh else "stale", checked=fetched, items=bom.active(bom.relevant(d["items"], v), now), products=d["products"])

    def tide(self, v, now, start=None, end=None):
        a, b = start or now - 14 * HOUR, end or now + 40 * HOUR
        if not v["tides"]:
            return self.modelled_tide(v, now, a, b)
        ev = self.tides["events"]
        if not ev or ev[-1]["t"] <= now:
            return dict(status="unavailable", reason="No current official tide table has been imported", url=config.NSW_TIDE_PAGE)
        return dict(calc.tide_state(ev, now), status="ok", kind="official", place="Fort Denison", meta=self.tides["meta"], events=[e for e in ev if a <= e["t"] <= b],
                    measured=None, measured_note="No licensed gauge feed: predictions only")

    def modelled_tide(self, v, now, a, b):
        """Sea level from an ocean model. Approximate, relative to mean sea level, and never called official."""
        m, fetched = self.db.doc("marine:" + v["id"])
        curve = (m or {}).get("sea") or []
        sea = [p for p in curve if p[0] % HOUR == 0]  # turning times come from the model's own hourly steps; half-hours are only drawn
        if not sea or now - fetched > 86400 or sea[-1][0] <= now + HOUR:
            return dict(status="unavailable", reason="No tide data for this club" if m or not v["marine"] else "Tide model not loaded", url=config.TIDE_PAGE)
        ev = calc.extrema(sea)
        ahead = [e for e in ev if e["t"] > now]
        before = [h for t, h in sea if t <= now]
        after = [h for t, h in sea if t > now]
        step = after[0] - before[-1] if before else 0
        return dict(status="ok", kind="modelled", place="Near the club", url=config.TIDE_PAGE, fetched=fetched, events=[e for e in ev if a <= e["t"] <= b],
                    curve=[p for p in curve if a <= p[0] <= b], prev=None, next_high=next((e for e in ahead if e["type"] == "high"), None),
                    next_low=next((e for e in ahead if e["type"] == "low"), None), phase=None if abs(step) < 0.03 else "rising" if step > 0 else "falling",
                    measured=None, measured_note="Ocean model, not a gauge")

    def weather(self, v, now):
        """Slow-changing readings from the venue's main weather station."""
        rows = self.db.series(v["weather"], now - 4 * HOUR)
        out = {}
        for k in ("temp", "feels", "pres", "rain", "hum", "vis"):
            got = [r for r in rows if r[k] is not None]
            if got and now - got[-1]["t"] <= 2 * HOUR:
                out[k] = dict(v=got[-1][k], t=got[-1]["t"])
        if "pres" in out:
            then = calc.nearest([r for r in rows if r["pres"] is not None], out["pres"]["t"] - 3 * HOUR, 900)
            out["pres"]["change3h"] = round(out["pres"]["v"] - then["pres"], 1) if then else None
        return dict(station=v["stations"][v["weather"]]["short"], readings=out)

    def state(self, q):
        now, v = int(time.time()), self.venue(q)
        cid = q.get("club") or config.DEFAULT_CLUB
        area = pick(q, "area", v["areas"], v["area"])
        me = config.CLUBS[cid]
        near = {k: dict(name=c["name"], place=c["place"], lat=c["lat"], lon=c["lon"], water=c.get("water") or [c["lat"], c["lon"]], short=config.short(k)) for k, c in config.CLUBS.items()
                if k == cid or v["box"]["lat"][0] <= c["lat"] <= v["box"]["lat"][1] and v["box"]["lon"][0] <= c["lon"] <= v["box"]["lon"][1] and k in (cid, "RSYS", "CYCA")}
        stations = [self.station(v, s, now) for s in v["stations"]]
        sun, _ = self.db.doc("sun:" + v["id"])
        return dict(now=now, club=cid, club_name=me["name"], club_short=config.short(cid), venue=v["id"], waters=v["waters"], tz=str(v["zone"]), city=v["city"],
                    defaults=dict(area=v["area"], station=v["areas"][v["area"]]["station"], hidden=v["hidden"], sector=v["sector"]), box=v["box"],
                    urls=dict(obs=v["obs_url"], warnings=v["warn_url"], marine=v["marine_url"]), marine_note=v["marine_note"],
                    area=area, areas=v["areas"], clubs=near, stations=stations, warnings=self.warnings(v, now),
                    tide=self.tide(v, now), weather=self.weather(v, now), official=self.official(v), sun=sun or [],
                    sources=self.sources(v, now), links=v["links"], summary=self.summary(v, stations),
                    models={k: m["name"] for k, m in config.MODELS.items()}, model_km={k: m["km"] for k, m in config.MODELS.items()}, waves=self.waves_now(v, now))

    def waves_now(self, v, now):
        m, fetched = self.db.doc("marine:" + v["id"])
        if not m or not m["rows"] or now - fetched > config.SCHEDULE["marine"]["stale"]:
            return None
        return dict(point=m["point"], grid=m["grid"], fetched=fetched, rows=[r for r in m["rows"] if now - HOUR // 2 < r["t"] <= now + 12 * HOUR])

    def summary(self, v, stations):
        """Short factual lines. A fact is left out when its source is missing or stale."""
        ok = {s["id"]: s for s in stations if s["status"] == "ok"}
        out = []
        pair = ("94769", "95766") if v["id"] == "sydney" else tuple(v["stations"])[:2]
        a, b = (ok.get(i) for i in (pair + (None, None))[:2])
        if a and b and abs(a["latest"]["t"] - b["latest"]["t"]) <= 600:
            d = b["latest"]["wind"] - a["latest"]["wind"]
            if abs(d) >= 2:
                out.append("%s %d kt %s than %s" % (b["name"], abs(d), "stronger" if d > 0 else "lighter", a["name"]))
        k = ok.get("95756") if v["id"] == "sydney" else None
        if k and a and k["latest"]["dir"] is not None and calc.in_sector(k["latest"]["dir"], 135, 225) and k["latest"]["wind"] >= 15 \
                and not calc.in_sector(a["latest"]["dir"], 135, 225):
            out.append("Southerly %d kt at Kurnell, not yet at Fort Denison" % k["latest"]["wind"])
        return out

    # ---- series and forecast
    def series(self, q):
        now, v = int(time.time()), self.venue(q)
        hours = num(q, "hours", 12, 0.5, 72)
        keys = ("t", "wind", "gust", "dir")
        return dict(now=now, stations={s: [{k: r[k] for k in keys} for r in self.db.series(s, now - int(hours * HOUR) - 900)
                                           if r["wind"] is not None] for s in v["stations"]})

    def custom_forecast(self, lat, lon, cell):
        key = (round(lat, 2), round(lon, 2), cell)
        with self.custom_lock:
            hit = self.custom.get(key)
            if hit and time.time() - hit["fetched"] < 1800:
                return hit
            recent = [c for c in self.custom.values() if time.time() - c["fetched"] < 60]
            if len(recent) >= 5:
                raise BadRequest("too many new pins this minute, try again shortly")
            d = openmeteo.fetch_forecast([dict(lat=key[0], lon=key[1])], cell)[0]
            parsed, _ = openmeteo.parse_forecast(d)
            self.custom[key] = dict(fetched=int(time.time()), models=parsed)
            while len(self.custom) > 50:
                self.custom.pop(min(self.custom, key=lambda k: self.custom[k]["fetched"]))
            return self.custom[key]

    def models_for(self, v, q):
        if q.get("lat"):
            box = v["box"]
            c = self.custom_forecast(num(q, "lat", None, *box["lat"]), num(q, "lon", sum(box["lon"]) / 2, *box["lon"]), v["cell"])
            return {m: dict(rows=r, fetched=c["fetched"], run=None) for m, r in c["models"].items()}
        area = pick(q, "area", v["areas"], v["area"])
        got = {m: self.db.latest_fc(area, m) for m in config.MODELS}
        return {m: g for m, g in got.items() if g["rows"]}

    def skill(self, v, point, now):
        """Each model's record near a point over the last days, and the share of the blend it earns."""
        key = (v["id"], round(point["lat"], 3), round(point["lon"], 3))
        hit = self.skills.get(key)
        if hit and now - hit[0] < 600:
            return hit[1]
        since, scores, stations, detail = now - config.SKILL_DAYS * 86400, [], [], {}
        for sid, s in v["stations"].items():
            past = self.db.past(sid, since, now)
            if not past:
                continue
            obs = [r for r in self.db.series(sid, since, now) if r["wind"] is not None]
            km, errors = calc.km(point, s), {}
            by_hour = {}
            for r in obs:  # the 10-minute mean nearest each hour, within 10 minutes of it
                h = (r["t"] + HOUR // 2) // HOUR * HOUR
                if abs(r["t"] - h) <= 600 and (h not in by_hour or abs(r["t"] - h) < abs(by_hour[h]["t"] - h)):
                    by_hour[h] = r
            for m, rows in past.items():
                if m not in config.MODELS:
                    continue
                got = calc.score([(r, by_hour[r["t"]]) for r in rows if r["t"] in by_hour])
                if got:
                    errors[m] = (got["wind"], got["n"])
                    detail.setdefault(m, []).append(dict(got, station=sid))
            if errors:
                scores.append(dict(km=km, errors=errors))
                stations.append(dict(id=sid, km=round(km, 1), hours=max(n for _, n in errors.values())))
        stations.sort(key=lambda s: s["km"])
        w = calc.weights(scores, list(config.MODELS))
        near = stations[0] if stations else None
        dist = {s["id"]: s["km"] for s in stations}

        def pooled(rows, k):  # nearer stations and longer records count more, as they do in the weights
            have = [(calc.say(dist[r["station"]], r["n"]), r[k]) for r in rows if r[k] is not None]
            return round(sum(a * b for a, b in have) / sum(a for a, _ in have), 1) if have else None
        models = {}
        for m in config.MODELS:
            rows = sorted(detail.get(m, []), key=lambda d: dist[d["station"]])
            models[m] = dict(weight=w[m], error=pooled(rows, "wind"), bias=pooled(rows, "bias"), dir=pooled(rows, "dir"), stations=rows)
        ready = bool(near and near["hours"] >= calc.START_HOURS)
        out = dict(ready=ready, days=config.SKILL_DAYS, stations=stations, models=models, best=max(w, key=w.get) if ready else None,
                   reach="local" if near and near["km"] <= 3 else "near" if near and near["km"] <= 12 else "far")
        self.skills[key] = (now, out)
        return out

    def place(self, v, q):
        return dict(lat=num(q, "lat", None, -90, 90), lon=num(q, "lon", None, -180, 180)) if q.get("lat") and q.get("lon") else v["areas"][pick(q, "area", v["areas"], v["area"])]

    def next_change(self, rows, now):
        ahead = [r for r in rows if now - HOUR // 2 < r["t"] <= now + 12 * HOUR]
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
        now, v = int(time.time()), self.venue(q)
        models = self.models_for(v, q)
        stale = config.SCHEDULE["models"]["stale"]
        success = (self.db.sources().get("models:" + v["id"]) or {}).get("success")
        keys = ("t", "wind", "gust", "dir", "pop", "rain", "pres", "uv", "vis", "temp")
        out = {m: dict(name=config.MODELS[m]["name"], run=g["run"], fetched=g["fetched"], next_change=self.next_change(g["rows"], now),
                       rows=[{k: r.get(k) for k in keys} for r in g["rows"]]) for m, g in models.items()}
        status = "unavailable" if not out else "ok" if q.get("lat") or (success and now - success <= stale) else "stale"
        skill = self.skill(v, self.place(v, q), now)
        middle = calc.blend({m: g["rows"] for m, g in models.items()}, config.MIN_BLEND, {m: x["weight"] for m, x in skill["models"].items()})
        return dict(now=now, status=status, checked=success, models=out, skill=skill, blend=middle, blend_change=self.next_change(middle, now), afternoons=calc.afternoons(middle, v["zone"], now))

    # ---- plan
    def session(self, q):
        now, v = int(time.time()), self.venue(q)
        tz = v["zone"]
        date, start_s = q.get("date") or calc.local(now, tz).strftime("%Y-%m-%d"), q.get("start") or "13:00"
        try:
            start = calc.to_utc(date, start_s, tz)
        except ValueError as e:
            raise BadRequest(str(e))
        end = start + int(num(q, "minutes", 180, 30, 1440, int)) * 60
        area = pick(q, "area", v["areas"], v["area"])
        models = self.models_for(v, q)
        primary = pick(dict(model=config.RENAMED_MODELS.get(q.get("model"), q.get("model"))), "model", ["blend", *config.MODELS], "blend")
        by_model = {m: g["rows"] for m, g in models.items()}
        skill = self.skill(v, self.place(v, q), now)
        weights = {m: x["weight"] for m, x in skill["models"].items()}
        blend = calc.blend(by_model, config.MIN_BLEND, weights)
        middle = calc.session(blend, start, end)
        if primary == "blend" and not blend:  # too few models to blend
            primary = next(iter(models), config.DEFAULT_MODEL)
        sums = {m: calc.session(g["rows"], start, end) for m, g in models.items()}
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
        day0 = calc.day_start(start, tz)
        rows = blend if primary == "blend" else by_model.get(primary, [])
        for h in range(6, 20, 2):
            a = day0 + h * HOUR
            s = calc.session(rows, a, a + length) if a + length > now else None
            if s and rows[-1]["t"] >= a + length:
                windows.append(dict(s, start=a, end=a + length))
        place = v["areas"][area]
        sid = place["station"]
        obs = [dict(t=r["t"], wind=r["wind"], gust=r["gust"], dir=r["dir"]) for r in self.db.series(sid, start - 3 * HOUR, min(now, end + HOUR)) if r["wind"] is not None]
        sun = next((s for s in (self.db.doc("sun:" + v["id"])[0] or []) if s["rise"] >= day0 and s["rise"] < day0 + 86400), None)
        marine, m_t = self.db.doc("marine:" + v["id"])
        waves, official, zone = None, self.official(v) or {}, self.zone_key(v, place, q)
        if place.get("waves") and not q.get("lat") and marine:
            wr = [r for r in marine["rows"] if start - HOUR // 2 < r["t"] < end + HOUR // 2]
            waves = dict(point=marine["point"], grid=marine["grid"], fetched=m_t, rows=wr, note=v["marine_note"]) if wr else None
        warn = self.warnings(v, now)
        warn["items"] = [w for w in warn["items"] if (w["start"] or 0) < end and (w["end"] or w["expiry"] or end) > start]
        return dict(now=now, start=start, end=end, area=area, station=sid, primary=primary, summaries=sums, blend=middle, skill=skill,
                    expect=self.expect(v, area, sid, by_model, blend, start, end, day0, now, bool(q.get("lat")), weights, (official.get(zone) or {}).get("periods") or []), flags=flags, limits=limits,
                    agreement=calc.agreement(by_model, start, end), windows=windows, observed=obs, sun=sun,
                    tide=self.tide(v, now, start - 15 * HOUR, end + 15 * HOUR), waves=waves, warnings=warn, official=official, zone_key=zone,
                    custom=bool(q.get("lat")))

    # ---- race strategy
    def current(self, v, place, custom, now):
        """Modelled current near the course, or why there is none. Never the offshore point for a course inside the harbour."""
        m, fetched = self.db.doc("marine:" + v["id"])
        if not v["marine"] or not (custom and v["id"] != "sydney" or place.get("waves")):
            return [], dict(status="unavailable", reason="No current forecast for this water")
        if not m or "cur" not in m or now - fetched > 86400:
            return [], dict(status="unavailable", reason="Current forecast not loaded")
        km = calc.km(place, m["grid"])
        if not m["cur"] or km > config.CURRENT_MAX_KM:
            return [], dict(status="unavailable", reason="No current forecast close to this water")
        return m["cur"], dict(status="ok", km=round(km, 1), fetched=fetched)

    def strategy(self, q):
        now, v = int(time.time()), self.venue(q)
        tz = v["zone"]
        try:
            gun = calc.to_utc(q.get("date") or calc.local(now, tz).strftime("%Y-%m-%d"), q.get("gun") or "13:30", tz)
        except ValueError as e:
            raise BadRequest(str(e))
        legs = []
        for part in (q.get("legs") or "").split(","):
            b, _, d = part.partition(":")
            leg = dict(bearing=b.strip(), distance=d.strip())
            if "" in leg.values():
                raise BadRequest("each leg needs a bearing and a distance")
            legs.append((num(leg, "bearing", None, 0, 360), num(leg, "distance", None, 0.02, 50)))
        if len(legs) > 30:
            raise BadRequest("too many legs, 30 at most")
        boat = strategy.BOATS[pick(q, "boat", strategy.BOATS, "dinghy")]
        line, line_m, mins = num(q, "line", None, 0, 360), num(q, "line_m", None, 10, 5000), num(q, "mins", None, 5, 1440)
        models = self.models_for(v, q)
        by_model = {m: g["rows"] for m, g in models.items()}
        place = self.place(v, q)
        skill = self.skill(v, place, now)
        blend = calc.blend(by_model, config.MIN_BLEND, {m: x["weight"] for m, x in skill["models"].items()})
        rows = blend or next(iter(by_model.values()), [])
        cur, tide = self.current(v, place, bool(q.get("lat")), now)
        plan = strategy.plan(boat, rows, by_model, legs, gun, line, line_m, mins, cur, q.get("rel") == "1")
        out = dict(now=now, gun=gun, boat=boat["name"], tack=boat["tack"], plan=plan, tide=tide, models=len(by_model), blended=bool(blend), live=None, swing=None, gust=None, bom=None, sun=None,
                   error=skill["models"][skill["best"]]["dir"] if skill["ready"] else None,
                   stale=bool(models) and now - max(g["fetched"] for g in models.values()) > config.SCHEDULE["models"]["stale"])
        warn = self.warnings(v, now)
        end = (plan and plan["finish"]) or gun + 3 * HOUR
        warn["items"] = [w for w in warn["items"] if (w["start"] or 0) < end and (w["end"] or w["expiry"] or end) > gun]
        out["warnings"] = warn
        if not plan:
            return out
        inside = [r["gust"] for r in rows if calc.overlaps(r["t"], gun - HOUR, end) and r.get("gust") is not None]
        out["gust"] = max(inside) if inside else None
        zone = (self.official(v) or {}).get(self.zone_key(v, v["areas"][pick(q, "area", v["areas"], v["area"])], q))
        out["bom"] = self.bom_differs((zone or {}).get("periods") or [], blend, gun, end)
        day0 = calc.day_start(gun, tz)
        sw = calc.swing([r for r in rows if day0 + 6 * HOUR <= r["t"] <= day0 + 21 * HOUR])
        out["swing"] = sw if sw and sw["t0"] < end + HOUR and sw["t1"] > gun - HOUR else None
        out["sun"] = next((s for s in (self.db.doc("sun:" + v["id"])[0] or []) if day0 <= s["rise"] < day0 + 86400), None)
        sid = v["areas"][pick(q, "area", v["areas"], v["area"])]["station"]
        o = self.station(v, sid, now)
        if o["latest"] and o["status"] == "ok" and None not in (o["latest"]["wind"], o["latest"]["dir"]) and now < end and gun - now < 6 * HOUR:
            was = strategy.wind_at(rows, o["latest"]["t"])
            if was:
                x = o["latest"]
                out["live"] = dict(station=sid, t=x["t"], wind=x["wind"], dir=x["dir"], model_wind=was[0], model_dir=was[1],
                                   turn=round(calc.delta(was[1], x["dir"])) if min(x["wind"], was[0]) >= calc.LIGHT_KT else None)
        return out

    def bom_differs(self, periods, blend, start, end):
        """BOM's forecaster against the blend, over the hours BOM wrote for, since its text covers more than the window."""
        for p in periods:
            top, same = calc.top_knots(p["winds"]), [r["wind"] for r in blend if p["start"] <= r["t"] <= p["end"]]
            if p["start"] < end and p["end"] > start and top is not None and same and abs(top - max(same)) >= 5:
                return dict(top=top, model_top=max(same), end=p["end"])
        return None

    def expect(self, v, area, sid, by_model, blend, start, end, day0, now, custom, weights, periods):
        """Facts behind the what-to-expect summary. Each is None when the data cannot support it."""
        out = calc.window_facts(blend, by_model, start, end)
        if not out:
            return None
        daytime = [r for r in blend if day0 + 6 * HOUR <= r["t"] <= day0 + 21 * HOUR]
        out.update(swing=calc.swing(daytime), live=None, moved=None, bom=None)
        out["bom"] = self.bom_differs(periods, blend, start, end)
        st = self.station(v, sid, now)
        o = st["latest"]
        if o and st["status"] == "ok" and o["wind"] is not None and now < end and start - now < 12 * HOUR:
            m = calc.nearest(blend, o["t"], 1800)
            if m:
                out["live"] = dict(station=sid, t=o["t"], wind=o["wind"], dir=o["dir"], model_wind=m["wind"], model_dir=m["dir"])
        if not custom:
            old = {m: self.db.latest_fc(area, m, now - 5 * HOUR) for m in by_model}
            old = {m: g for m, g in old.items() if g["rows"] and now - g["fetched"] < 30 * HOUR}
            if len(old) >= config.MIN_BLEND:  # like with like: the same models in both
                d = calc.moved(calc.blend({m: g["rows"] for m, g in old.items()}, config.MIN_BLEND, weights), calc.blend({m: by_model[m] for m in old}, config.MIN_BLEND, weights), start, end)
                if d:
                    out["moved"] = dict(d, since=max(g["fetched"] for g in old.values()), models=len(old))
        return out

    def zone_key(self, v, place, q):
        """Which BOM written forecast suits this area, falling back to the one that exists."""
        want = "enclosed" if q.get("lat") else place.get("official", "enclosed")
        return want if v[want] else "coastal" if want == "enclosed" else "enclosed"

    def briefing(self, q):
        s, v = self.session(q), self.venue(q)
        club = config.CLUBS[q.get("club") or config.DEFAULT_CLUB]["name"]
        now, f = s["now"], lambda t, p="%a %-d %b %H:%M": calc.local(t, v["zone"]).strftime(p)
        L = ["HARBOUR RACE WEATHER: planning briefing", club, "Prepared %s %s time" % (f(now), v["city"]),
             "%s, %s to %s" % ("Custom pin" if s["custom"] else v["areas"][s["area"]]["name"], f(s["start"]), f(s["end"])), ""]
        w = s["warnings"]
        if w["status"] != "ok":
            L.append("WARNINGS: feed %s. Check %s" % (w["status"], v["warn_url"][12:-1]))
        elif w["items"]:
            L += ["WARNING: %s (%s) issued %s" % (x["title"], ", ".join(x["areas"]) or "see official text", f(x["issued"])) for x in w["items"]]
        else:
            L.append("Warnings: none listed by BOM for this window, checked %s. This can change." % f(w["checked"], "%H:%M"))
        st = self.station(v, s["station"], now)
        if st["latest"]:
            o = st["latest"]
            L.append("Observed, %s %s: %d kt%s%s%s" % (st["name"], f(o["t"], "%a %H:%M"), o["wind"],
                     " gusting %d" % o["gust"] if o["gust"] is not None else "", " from %s %03d°T" % (o["point"], o["dir"]) if o["dir"] is not None else "",
                     " (STALE)" if st["status"] == "stale" else ""))
        else:
            L.append("Observed: unavailable")
        L.append("")
        if s["blend"]:
            x = s["blend"]
            L.append("Weighted blend of the models: %d-%d kt%s%s" % (round(x["wind_min"]), round(x["wind_max"]), ", gust %d" % round(x["gust_max"]) if x["gust_max"] is not None else "",
                     ", mostly from %s %03d°T" % (calc.point(x["dir_mean"]), round(x["dir_mean"]) % 360) if x["dir_mean"] is not None else ""))
        if s["skill"]["ready"]:
            b, n = s["skill"]["models"][s["skill"]["best"]], s["skill"]["stations"][0]
            L.append("Closest near here lately: %s, off by %.1f kt on average. Nearest station scored: %s, %d km away" % (config.MODELS[s["skill"]["best"]]["name"], b["error"], v["stations"][n["id"]]["name"], round(n["km"])))
        for m, x in s["summaries"].items():
            d = "" if x["dir_from"] is None else ", from %03d° to %03d°T" % (x["dir_from"] % 360, x["dir_to"] % 360)
            L.append("%s: %d-%d kt%s%s%s" % (config.MODELS[m]["name"], round(x["wind_min"]), round(x["wind_max"]),
                     ", gust %d" % round(x["gust_max"]) if x["gust_max"] is not None else "", d, ", rain chance %d%%" % x["pop_max"] if x["pop_max"] is not None else ""))
        if not s["summaries"]:
            L.append("Forecast models: unavailable for this window")
        if s["agreement"]:
            L.append("Model spread: up to %d kt and %d° across %d models" % (round(s["agreement"]["speed_spread"]), round(s["agreement"]["dir_spread"]), s["agreement"]["models"]))
        key = s["zone_key"]
        p = next((p for p in ((s["official"] or {}).get(key) or {}).get("periods", []) if p["start"] < s["end"] and p["end"] > s["start"]), None)
        if p:
            L += ["", "BOM %s: %s" % (s["official"][key]["area"], p["winds"] or ""), p["weather"] or ""]
        if s["tide"]["status"] == "ok":
            inside = [e for e in s["tide"]["events"] if s["start"] - 4 * HOUR <= e["t"] <= s["end"] + 4 * HOUR]
            L.append(("Tide, Fort Denison predicted: " if s["tide"]["kind"] == "official" else "Tide, ocean model near the club, above mean sea level (approximate): ") + ", ".join("%s %.2f m %s" % (e["type"], e["h"], f(e["t"], "%H:%M")) for e in inside))
        else:
            L.append("Tide: unavailable")
        L += ["Review: " + x for x in s["flags"]]
        L += ["", "Sources: Bureau of Meteorology; Open-Meteo.com (CC BY 4.0)%s." % ("; Transport for NSW tide tables" if v["tides"] else ""),
              "Independent planning aid. Not a safety clearance. Check official warnings, notices and race instructions."]
        return dict(text="\n".join(L))

    # ---- history
    def history(self, q):
        now, v = int(time.time()), self.venue(q)
        tz = v["zone"]
        sid = pick(q, "station", v["stations"], v["areas"][v["area"]]["station"])
        days = num(q, "days", 3, 1, 30, int)
        lo, hi = v["sector"] or (None, None)
        sector = dict(lo=num(q, "lo", lo, 0, 360), hi=num(q, "hi", hi, 0, 360), min_kt=num(q, "min_kt", 8, 1, 40), persist_min=num(q, "persist", 60, 30, 240))
        t0 = calc.day_start(now, tz)
        starts = [t0]
        while len(starts) < days:
            starts.append(calc.day_start(starts[-1] - HOUR, tz))
        rows = [r for r in self.db.series(sid, starts[-1]) if r["wind"] is not None]
        out, keys = [], ("t", "wind", "gust", "dir")
        for a in reversed(starts):
            b = calc.next_day(a, tz)
            mine = [r for r in rows if a <= r["t"] < b]
            on = calc.onset(mine, a, now, **sector) if None not in (sector["lo"], sector["hi"]) else dict(status="no sector set", onset=None)
            out.append(dict(day=a, end=b, rows=[{k: r[k] for k in keys} for r in mine], coverage=round(calc.day_bins(mine, a, 0, 24), 2), **{k: on[k] for k in ("status", "onset")}))
        first = self.db.c.execute("SELECT MIN(t) t FROM obs WHERE station=?", (sid,)).fetchone()["t"]
        return dict(now=now, station=sid, days=out, sector=sector, summary=calc.onset_summary(out, tz), archive_from=first)

    MIN_SIMILAR = 10

    def similar(self, q):
        now, v = int(time.time()), self.venue(q)
        tz = v["zone"]
        sid = pick(q, "station", v["stations"], v["areas"][v["area"]]["station"])

        def morning(a):
            rows = [r for r in self.db.series(sid, a + 7 * HOUR, a + 10 * HOUR) if r["wind"] is not None]
            if len(rows) < 4:
                return None
            pres = [r["pres"] for r in self.db.series(v["weather"], a + 7 * HOUR, a + 10 * HOUR) if r["pres"] is not None]
            return dict(day=a, wind=sum(r["wind"] for r in rows) / len(rows), dir=calc.vector_mean([r["dir"] for r in rows], [r["wind"] for r in rows]),
                        pres=sum(pres) / len(pres) if pres else None)
        today = morning(calc.day_start(now, tz))
        past, a = [], calc.day_start(now, tz)
        for _ in range(180):
            a = calc.day_start(a - HOUR, tz)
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
