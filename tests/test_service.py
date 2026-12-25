"""Service and HTTP behaviour with synthetic data in a temporary database."""
import json
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

from hrw import calc, config
from hrw.collector import Collector
from hrw.db import DB
from hrw.server import serve
from hrw.service import BadRequest, Service


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p = mock.patch.object(config, "DATA", Path(self.tmp.name))
        p.start()
        self.addCleanup(p.stop)
        self.db = DB()
        self.now = int(time.time())
        self.svc = Service(self.db)

    def obs(self, sid="94769", ages=(300, 900, 2100), **k):
        self.db.put_obs([dict(dict(station=sid, t=self.now - a, wind=12, gust=16, dir=40), **k) for a in ages], "TEST", self.now)

    def fc(self, area="central", fetched=None, base=None, wind=10):
        base = base or self.now // 3600 * 3600
        rows = [dict(t=base + i * 3600, wind=wind + i % 3, gust=18, dir=(350 + 5 * i) % 360, pop=20, pres=1010) for i in range(-2, 60)]
        for m in config.MODELS:
            self.db.put_fc(area, m, rows, None, fetched or self.now)


class Truthfulness(Base):
    def test_everything_missing(self):
        s = self.svc.state({})
        self.assertTrue(all(x["status"] == "unavailable" and x["latest"] is None for x in s["stations"]))
        self.assertEqual((s["warnings"]["status"], s["tide"]["status"], s["summary"]), ("unavailable", "unavailable", []))
        self.assertEqual(self.svc.forecast({})["status"], "unavailable")
        self.assertEqual(self.svc.session({})["summaries"], {})
        text = self.svc.briefing({})["text"]
        self.assertIn("WARNINGS: feed unavailable", text)
        self.assertNotIn("none listed", text)
        for name in ("history", "similar", "verification", "series"):
            json.dumps(getattr(self.svc, name)({}))

    def test_stale_station_keeps_value_but_loses_trend(self):
        self.obs(ages=(3600, 5400))
        st = self.svc.station("94769", self.now)
        self.assertEqual((st["status"], st["latest"]["wind"], st["dynamics"]), ("stale", 12, []))

    def test_fresh_fetch_does_not_hide_old_reading(self):
        self.obs(ages=(7200,))
        self.db.mark("bom_obs", True)
        self.assertEqual(self.svc.station("94769", self.now)["status"], "stale")

    def test_old_warning_poll_is_not_all_clear(self):
        self.db.put_doc("warnings", dict(items=[], products=[]), self.now - 3600)
        self.assertEqual(self.svc.warnings(self.now)["status"], "stale")

    def test_null_never_overwrites_reading(self):
        self.obs(ages=(300,))
        self.obs(ages=(300,), wind=None, gust=None)
        rows = self.db.series("94769", 0)
        self.assertEqual((len(rows), rows[0]["wind"]), (1, 12))

    def test_no_stations_compared_at_different_times(self):
        self.obs(ages=(300,))
        self.obs("95766", ages=(1500,), wind=20)
        self.assertEqual(self.svc.state({})["summary"], [])
        self.obs("95766", ages=(300,), wind=20)
        self.assertIn("8 kt stronger", self.svc.state({})["summary"][0])


class Planning(Base):
    def test_window_over_midnight(self):
        self.fc()
        d = calc.local(self.now).strftime("%Y-%m-%d")
        r = self.svc.session(dict(date=d, start="22:00", minutes="240"))
        self.assertEqual(r["end"] - r["start"], 4 * 3600)
        self.assertNotEqual(calc.local(r["start"]).day, calc.local(r["end"]).day)
        self.assertEqual(r["summaries"]["gfs_global"]["n"], 5)

    def test_limits_are_the_users(self):
        self.fc()
        q = dict(start="22:00")
        self.assertEqual(self.svc.session(q)["flags"], [])
        self.assertTrue(self.svc.session(dict(q, max_gust="15"))["flags"])

    def test_bad_input(self):
        for q in (dict(date="nope"), dict(minutes="9999"), dict(minutes="x"), dict(area="mars"), dict(max_wind="nan"), dict(lat="10"), dict(date="2026-10-04", start="02:30")):
            with self.assertRaises(BadRequest, msg=q):
                self.svc.session(q)

    def test_custom_pin_is_cached(self):
        h = dict(time=["2026-12-25T00:00"], **{"wind_speed_10m_" + m: [9] for m in config.MODELS})
        with mock.patch("hrw.sources.openmeteo.fetch_forecast", return_value=[dict(hourly=h, hourly_units={}, daily={})]) as f:
            for lat in ("-33.851", "-33.852"):
                self.svc.forecast(dict(lat=lat, lon="151.23"))
            self.assertEqual(f.call_count, 1)


class Verification(Base):
    def test_only_forecasts_held_beforehand_are_scored(self):
        t = self.now // 3600 * 3600 - 3600
        self.db.put_obs([dict(station="94769", t=t, wind=10, gust=15, dir=10)], "TEST", self.now)
        row = lambda w: [dict(t=t, wind=w, gust=20, dir=350)]
        self.db.put_fc("central", "gfs_global", row(14), None, t - 8 * 3600)
        self.db.put_fc("central", "gfs_global", row(10), None, t + 60)  # revised after the event: must be ignored
        r = next(x for x in self.svc.verification(dict(lead="6"))["rows"] if x["model"] == "NOAA GFS" and x["station"] == "Fort Denison")
        self.assertEqual((r["wind"], r["dir"]), (dict(n=1, mae=4.0), dict(n=1, mae=20.0)))

    def test_unchanged_forecast_not_stored_twice(self):
        self.fc()
        self.fc(fetched=self.now + 1800)
        self.assertEqual(self.db.latest_fc("central", "gfs_global")["fetched"], self.now)


class Polling(Base):
    def test_failure_is_isolated_and_recovers(self):
        c = Collector(self.db, log=lambda *_: None)
        with mock.patch("hrw.sources.bom.fetch", side_effect=OSError("down")):
            self.assertFalse(c.poll("bom_warnings"))
        self.assertEqual(self.svc.warnings(self.now)["status"], "unavailable")
        self.assertIn("down", self.db.sources()["bom_warnings"]["error"])
        with mock.patch("hrw.sources.bom.fetch", return_value={}):
            self.assertTrue(c.poll("bom_warnings"))
        self.assertEqual((self.svc.warnings(self.now)["status"], self.db.sources()["bom_warnings"]["fails"]), ("ok", 0))

    def test_one_bad_warning_fails_the_poll(self):
        c = Collector(self.db, log=lambda *_: None)
        with mock.patch("hrw.sources.bom.fetch", return_value={"IDN20400.xml": b"broken"}):
            self.assertFalse(c.poll("bom_warnings"))

    def test_observation_poll_follows_publication(self):
        c = Collector(self.db)
        for at, lo, hi in ((0, 120, 135), (100, 200, 215), (130, 170, 185), (310, 410, 425), (599, 121, 136)):
            with mock.patch("time.time", return_value=1_800_000_000 // 600 * 600 + at):
                self.assertTrue(lo <= c.delay("bom_obs", 0) <= hi, at)

    def test_backoff(self):
        c = Collector(self.db)
        self.assertLess(c.delay("bom_obs", 1), 60)
        self.assertGreater(c.delay("bom_obs", 4), 150)
        self.assertGreater(c.delay("bom_obs", 9), 1500)


class Http(Base):
    def setUp(self):
        super().setUp()
        self.srv = serve(self.svc, "127.0.0.1", 0)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def get(self, path, headers=None):
        try:
            r = urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:%d%s" % (self.srv.server_port, path), headers=headers or {}), timeout=5)
            return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    def test_routes(self):
        self.assertEqual(self.get("/api/state")[0], 200)
        self.assertEqual(self.get("/api/state?area=x")[0], 400)
        for p in ("/api/nope", "/api/custom_forecast", "/../hrw/config.py", "/data/hrw.sqlite3", "/%2e%2e/README.md"):
            self.assertEqual(self.get(p)[0], 404, p)
        code, body, h = self.get("/")
        self.assertEqual(code, 200)
        self.assertIn("default-src 'self'", h["Content-Security-Policy"])

    def test_password(self):
        with mock.patch.object(config, "PASSWORD", "test-only"):
            self.assertEqual(self.get("/api/state")[0], 401)
            self.assertEqual(self.get("/api/state", {"Authorization": "Basic eDp0ZXN0LW9ubHk="})[0], 200)
            self.assertEqual(self.get("/healthz")[0], 200)
