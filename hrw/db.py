"""SQLite storage. One connection per thread; WAL so reads never block the collector."""
import json
import sqlite3
import threading
import time

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS obs(station TEXT, t INTEGER, wind REAL, gust REAL, dir REAL, temp REAL, feels REAL,
  pres REAL, rain REAL, hum REAL, vis REAL, src TEXT, fetched INTEGER, PRIMARY KEY(station,t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS fc(area TEXT, model TEXT, fetched INTEGER, t INTEGER, run INTEGER, wind REAL, gust REAL,
  dir REAL, pop REAL, rain REAL, pres REAL, temp REAL, uv REAL, vis REAL,
  PRIMARY KEY(area,model,fetched,t)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS fc_valid ON fc(area,model,t);
CREATE TABLE IF NOT EXISTS past(station TEXT, model TEXT, t INTEGER, wind REAL, dir REAL, PRIMARY KEY(station,model,t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS doc(key TEXT PRIMARY KEY, json TEXT, fetched INTEGER);
CREATE TABLE IF NOT EXISTS src(id TEXT PRIMARY KEY, attempt INTEGER, success INTEGER, error TEXT, issued INTEGER, fails INTEGER);
"""
FC_COLS = ["wind", "gust", "dir", "pop", "rain", "pres", "temp", "uv", "vis"]
OBS_COLS = ["wind", "gust", "dir", "temp", "feels", "pres", "rain", "hum", "vis"]


class DB:
    def __init__(self, path=None):
        config.DATA.mkdir(parents=True, exist_ok=True)
        self.path = str(path or config.DATA / "hrw.sqlite3")
        self._local = threading.local()
        self.c.executescript(SCHEMA)

    @property
    def c(self):
        if not hasattr(self._local, "c"):
            c = sqlite3.connect(self.path, timeout=20)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA journal_mode=WAL")
            self._local.c = c
        return self._local.c

    def put_obs(self, rows, src, fetched):
        """Insert or enrich. A null from a later payload never overwrites a stored reading."""
        cols = ",".join(OBS_COLS)
        keep = ",".join("%s=COALESCE(excluded.%s,obs.%s)" % (k, k, k) for k in OBS_COLS)
        with self.c as c:
            c.executemany("INSERT INTO obs(station,t,%s,src,fetched) VALUES(%s) ON CONFLICT(station,t) DO UPDATE SET %s"
                          % (cols, ",".join("?" * (len(OBS_COLS) + 4)), keep),
                          [[r["station"], r["t"]] + [r.get(k) for k in OBS_COLS] + [src, fetched] for r in rows])

    def series(self, station, since, until=None):
        return [dict(r) for r in self.c.execute(
            "SELECT * FROM obs WHERE station=? AND t>=? AND t<=? ORDER BY t", (station, since, until or 2 ** 40))]

    def put_fc(self, area, model, rows, run, fetched):
        """Store a forecast only when it differs from the last one held, so each row set is a real issue."""
        old = self.latest_fc(area, model)
        if old["rows"]:
            prev = {r["t"]: [r[k] for k in FC_COLS] for r in old["rows"]}
            first, last = old["rows"][0]["t"], old["rows"][-1]["t"]  # a time inside the held span but not held is news too
            same = all(prev.get(r["t"]) == [r.get(k) for k in FC_COLS] for r in rows if first <= r["t"] <= last)
            if same and rows[-1]["t"] <= last:
                return False
        with self.c as c:
            c.executemany("INSERT OR REPLACE INTO fc(area,model,fetched,t,run,%s) VALUES(%s)" % (
                ",".join(FC_COLS), ",".join("?" * (5 + len(FC_COLS)))),
                [[area, model, fetched, r["t"], run] + [r.get(k) for k in FC_COLS] for r in rows])
        return True

    def latest_fc(self, area, model, before=2 ** 40):
        """The newest issue held, or the newest fetched by `before`."""
        f = self.c.execute("SELECT MAX(fetched) f FROM fc WHERE area=? AND model=? AND fetched<=?", (area, model, before)).fetchone()["f"]
        rows = [dict(r) for r in self.c.execute("SELECT * FROM fc WHERE area=? AND model=? AND fetched=? ORDER BY t", (area, model, f))]
        return dict(fetched=f, run=rows[0]["run"] if rows else None, rows=rows)

    def put_past(self, station, model, rows):
        with self.c as c:
            c.executemany("INSERT OR REPLACE INTO past(station,model,t,wind,dir) VALUES(?,?,?,?,?)", [(station, model, *r) for r in rows])

    def past(self, station, since, until):
        out = {}
        for r in self.c.execute("SELECT * FROM past WHERE station=? AND t>=? AND t<=? ORDER BY t", (station, since, until)):
            out.setdefault(r["model"], []).append(dict(r))
        return out

    def put_doc(self, key, value, fetched):
        with self.c as c:
            c.execute("INSERT OR REPLACE INTO doc VALUES(?,?,?)", (key, json.dumps(value), fetched))

    def doc(self, key):
        r = self.c.execute("SELECT * FROM doc WHERE key=?", (key,)).fetchone()
        return (json.loads(r["json"]), r["fetched"]) if r else (None, None)

    def mark(self, sid, ok, error=None, issued=None):
        now = int(time.time())
        with self.c as c:
            c.execute("INSERT OR IGNORE INTO src(id,fails) VALUES(?,0)", (sid,))
            if ok:
                c.execute("UPDATE src SET attempt=?,success=?,error=NULL,fails=0,issued=COALESCE(?,issued) WHERE id=?", (now, now, issued, sid))
            else:
                c.execute("UPDATE src SET attempt=?,error=?,fails=fails+1 WHERE id=?", (now, error, sid))

    def sources(self):
        return {r["id"]: dict(r) for r in self.c.execute("SELECT * FROM src")}

    def prune(self, now):
        """Keep observations two years, short-lead forecasts 120 days, and past forecasts 60."""
        with self.c as c:
            c.execute("DELETE FROM past WHERE t<?", (now - 60 * 86400,))
            c.execute("DELETE FROM obs WHERE t<?", (now - 730 * 86400,))
            c.execute("DELETE FROM fc WHERE fetched<? OR (fetched<? AND t-fetched>86400)", (now - 120 * 86400, now - 2 * 86400))
