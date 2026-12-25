"""Background polling: one thread per source, jittered exponential backoff, circuit breaker."""
import random
import threading
import time
import traceback

from . import config
from .sources import bom, openmeteo


class Collector:
    def __init__(self, db, log=print):
        self.db, self.log = db, log
        self.wake = {s: threading.Event() for s in config.SCHEDULE}
        self.last = {}

    def raw(self, name, blob):
        d = config.DATA / "raw"
        d.mkdir(parents=True, exist_ok=True)
        (d / name).write_bytes(blob)

    def bom_obs(self, now):
        blob = bom.fetch([config.BOM_OBS])[config.BOM_OBS]
        rows, issued = bom.parse_obs(blob, now)
        self.raw(config.BOM_OBS, blob)
        self.db.put_obs(rows, config.BOM_OBS[:-4], now)
        return issued

    def bom_history(self, now):
        blob = bom.fetch([config.BOM_HISTORY])[config.BOM_HISTORY]
        self.db.put_obs(bom.parse_history(blob, now), config.BOM_HISTORY[:-4], now)
        self.db.prune(now)

    def bom_warnings(self, now):
        files = bom.fetch([], bom.is_warning_file)
        found = []
        for name, xml in files.items():  # any unreadable product fails the whole poll: never a false all-clear
            found += bom.parse_warning(name, xml)
        self.db.put_doc("warnings", dict(items=found, products=sorted(files)), now)

    def bom_forecast(self, now):
        files = bom.fetch([config.BOM_ENCLOSED, config.BOM_COASTAL])
        enclosed = bom.parse_forecast(files[config.BOM_ENCLOSED], "NSW_MW009")
        coastal = bom.parse_forecast(files[config.BOM_COASTAL], "NSW_MW004")
        self.db.put_doc("official", dict(enclosed=enclosed, coastal=coastal), now)
        return enclosed["issued"]

    def models(self, now):
        runs = openmeteo.runs(now)
        sun = None
        for (area, _), d in zip(config.AREAS.items(), openmeteo.fetch_forecast(list(config.AREAS.values()))):
            parsed, sun = openmeteo.parse_forecast(d)
            for model, rows in parsed.items():
                self.db.put_fc(area, model, rows, runs[model], now)
        self.db.put_doc("sun", sun, now)
        known = [r for r in runs.values() if r]
        return max(known) if known else None

    def marine(self, now):
        self.db.put_doc("marine", openmeteo.fetch_marine(), now)

    def poll(self, sid):
        self.last[sid] = time.time()
        try:
            issued = getattr(self, sid)(int(time.time()))
            self.db.mark(sid, True, issued=issued)
            return True
        except Exception as e:  # a failing source must never take down another
            self.db.mark(sid, False, "%s: %s" % (type(e).__name__, str(e)[:200]))
            self.log("[%s] %s" % (sid, traceback.format_exc(limit=1).strip().splitlines()[-1]))
            return False

    def delay(self, sid, fails):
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

    def loop(self, sid):
        s = self.db.sources().get(sid)
        if s and s["success"] and not s["fails"]:  # a restart does not re-hit providers early
            self.wake[sid].wait(max(0, s["success"] + config.SCHEDULE[sid]["every"] - time.time()))
        while True:
            self.wake[sid].clear()
            self.poll(sid)
            self.wake[sid].wait(self.delay(sid, self.db.sources()[sid]["fails"]))

    def start(self):
        for sid in config.SCHEDULE:
            threading.Thread(target=self.loop, args=(sid,), daemon=True, name=sid).start()

    def refresh(self):
        """User refresh: at most one extra poll a minute per source, shared by everyone."""
        asked = []
        for sid in ("bom_obs", "bom_warnings"):
            if time.time() - self.last.get(sid, 0) > 60:
                self.wake[sid].set()
                asked.append(sid)
        return asked
