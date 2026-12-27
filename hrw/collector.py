"""Background polling: one thread per source and place, jittered exponential backoff, circuit breaker."""
import random
import threading
import time
import traceback

from . import config
from .sources import bom, openmeteo


class Collector:
    """Jobs are keyed "source:scope": a state letter for BOM files, a venue id for models and waves."""

    def __init__(self, db, log=print):
        self.db, self.log = db, log
        self.lock, self.wake, self.last = threading.Lock(), {}, {}
        self.running = False
        held, _ = db.doc("venues")
        self.venues = {v: t for v, t in (held or {}).items() if v == "sydney" or v in config.CLUBS}
        self.venues.setdefault("sydney", 0)  # always collected, so its archive has no gaps

    # ---- which places to collect
    def active(self, state=None):
        now = time.time()
        with self.lock:
            on = [v for v, t in self.venues.items() if v == "sydney" or now - t < config.VENUE_IDLE_S]
        return [v for v in map(config.venue, on) if state in (None, v["state"])]

    def jobs(self):
        out = set()
        for v in self.active():
            for sid, s in config.SCHEDULE.items():
                if sid != "marine" or v["marine"]:
                    out.add(sid + ":" + (v["state"] if s["scope"] == "state" else v["id"]))
        return out

    def open(self, vid):
        """Note that someone is using a venue, and start collecting it if it is new."""
        now = int(time.time())
        with self.lock:
            before = self.venues.get(vid, 0)
            if now - before < 3600:
                return
            self.venues[vid] = now
            others = sorted((v for v in self.venues if v not in ("sydney", vid)), key=self.venues.get)
            for v in others[:max(0, len(self.venues) - config.MAX_VENUES)]:
                del self.venues[v]
            self.db.put_doc("venues", self.venues, now)
        if vid != "sydney" and now - before > config.VENUE_IDLE_S:
            for sid in ("bom_obs", "bom_history", "bom_forecast"):  # the state's files now need these stations and zones too
                e = self.wake.get(sid + ":" + config.venue(vid)["state"])
                if e:
                    e.set()
        if self.running:
            self.start()

    def raw(self, name, blob):
        d = config.DATA / "raw"
        d.mkdir(parents=True, exist_ok=True)
        (d / name).write_bytes(blob)

    def stations(self, state):
        return {s for v in self.active(state) for s in v["stations"]}

    # ---- sources
    def bom_obs(self, now, state):
        name = config.BOM_OBS.format(state)
        blob = bom.fetch([name])[name]
        rows, issued = bom.parse_obs(blob, now, self.stations(state))
        self.raw(name, blob)
        self.db.put_obs(rows, name[:-4], now)
        return issued

    def bom_history(self, now, state):
        name = config.BOM_HISTORY.format(state)
        blob = bom.fetch([name])[name]
        self.db.put_obs(bom.parse_history(blob, now, self.stations(state)), name[:-4], now)
        self.db.prune(now)

    def bom_warnings(self, now, state):
        files = bom.fetch([], lambda n: bom.is_warning_file(n, state), expect=config.BOM_OBS.format(state))
        found = []
        for name, xml in files.items():  # any unreadable product fails the whole poll: never a false all-clear
            found += bom.parse_warning(name, xml)
        self.db.put_doc("warnings:" + state, dict(items=found, products=sorted(files)), now)

    def bom_forecast(self, now, state):
        zones = sorted({z for v in self.active(state) for z in (v["enclosed"], v["coastal"]) if z})
        if not zones:
            return None
        files = bom.fetch(sorted({config.ZONES[z]["product"] + ".xml" for z in zones}))
        issued = []
        for z in zones:
            f = bom.parse_forecast(files[config.ZONES[z]["product"] + ".xml"], z)
            self.db.put_doc("official:" + z, f, now)
            issued.append(f["issued"])
        return max(i for i in issued if i) if any(issued) else None

    def models(self, now, vid):
        v, runs, sun = config.venue(vid), openmeteo.runs(now), None
        for (area, _), d in zip(v["areas"].items(), openmeteo.fetch_forecast(list(v["areas"].values()), v["cell"])):
            parsed, sun = openmeteo.parse_forecast(d)
            for model, rows in parsed.items():
                self.db.put_fc(area, model, rows, runs[model], now)
        self.db.put_doc("sun:" + vid, sun, now)
        known = [r for r in runs.values() if r]
        return max(known) if known else None

    def skill(self, now, vid):
        """What each model said a day ahead at the club's stations, to be scored against what they measured."""
        v = config.venue(vid)
        near = {s: x for s, x in v["stations"].items() if x["height_m"] < config.SKILL_MAX_HEIGHT_M} or v["stations"]
        for sid, got in zip(near, openmeteo.fetch_past(list(near.values()), v["cell"], config.SKILL_DAYS)):
            for model, rows in got.items():
                self.db.put_past(sid, model, rows)

    def marine(self, now, vid):
        v = config.venue(vid)
        self.db.put_doc("marine:" + vid, openmeteo.fetch_marine(v["marine"], v["sea_level"]), now)

    def poll(self, job):
        sid, scope = job.split(":")
        self.last[job] = time.time()
        try:
            issued = getattr(self, sid)(int(time.time()), scope)
            self.db.mark(job, True, issued=issued)
            return True
        except Exception as e:  # a failing source must never take down another
            self.db.mark(job, False, "%s: %s" % (type(e).__name__, str(e)[:200]))
            self.log("[%s] %s" % (job, traceback.format_exc(limit=1).strip().splitlines()[-1]))
            return False

    def delay(self, job, fails):
        sid = job.split(":")[0]
        every = config.SCHEDULE[sid]["every"]
        if not fails and sid == "bom_obs":
            # BOM issues about a minute after each ten-minute mark, so look at 2 and 5 minutes past it.
            at = time.time() % 600
            return min(o - at for o in (120, 300, 720) if o - at > 45) + random.uniform(0, 15)
        if not fails:
            return every * random.uniform(0.95, 1.05)
        if fails >= 6:  # circuit open: probe only occasionally
            return max(every, 1800) * random.uniform(0.9, 1.1)
        return min(30 * 2 ** (fails - 1), 900) * random.uniform(0.7, 1.3)

    def first_wait(self, job):
        """A restart does not re-hit providers early, unless an update added a model or the half-hours and they are not held yet."""
        sid, scope = job.split(":")
        s = self.db.sources().get(job)
        if not s or not s["success"] or s["fails"]:
            return 0
        if sid == "models" and not all(any(r["t"] % 3600 for r in self.db.latest_fc(config.venue(scope)["area"], m)["rows"]) for m in config.MODELS):
            return 0
        if sid == "marine":
            held = self.db.doc(job)[0] or {}
            if "cur" not in held or not any(r["t"] % 3600 for r in held["rows"]) and not any(t % 3600 for t, _ in held["sea"]):
                return 0
        return max(0, s["success"] + config.SCHEDULE[sid]["every"] - time.time())

    def loop(self, job):
        wake = self.wake[job]
        wake.wait(self.first_wait(job))
        while True:
            wake.clear()
            self.poll(job)
            wake.wait(self.delay(job, self.db.sources()[job]["fails"]))
            if job not in self.jobs():  # the club has not been opened for a while
                with self.lock:
                    self.wake.pop(job, None)
                if job in self.jobs():  # reopened at this very moment
                    self.start()
                return

    def start(self):
        self.running = True
        for job in sorted(self.jobs()):
            with self.lock:
                if job in self.wake:
                    continue
                self.wake[job] = threading.Event()
            threading.Thread(target=self.loop, args=(job,), daemon=True, name=job).start()

    def refresh(self, state):
        """User refresh: at most one extra poll a minute per source, shared by everyone."""
        asked = []
        for job in ("bom_obs:" + state, "bom_warnings:" + state):
            if job in self.wake and time.time() - self.last.get(job, 0) > 60:
                self.wake[job].set()
                asked.append(job)
        return asked
