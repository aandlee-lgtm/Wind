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


SYD = config.venue("sydney")
BSYC = "brighton-and-seacliff-yacht-club"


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

    def fc(self, area="central", fetched=None, base=None, wind=10, step=1800):
        base = base or self.now // 3600 * 3600
        rows = [dict(t=t, wind=wind + (t - base) // 3600 % 3, gust=18, dir=(350 + 5 * (t - base) / 3600) % 360, pop=20, pres=1010) for t in range(base - 7200, base + 60 * 3600, step)]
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
        for name in ("history", "similar", "series"):
            json.dumps(getattr(self.svc, name)({}))

    def test_stale_station_keeps_value_but_loses_trend(self):
        self.obs(ages=(3600, 5400))
        st = self.svc.station(SYD, "94769", self.now)
        self.assertEqual((st["status"], st["latest"]["wind"], st["dynamics"]), ("stale", 12, []))

    def test_fresh_fetch_does_not_hide_old_reading(self):
        self.obs(ages=(7200,))
        self.db.mark("bom_obs:N", True)
        self.assertEqual(self.svc.station(SYD, "94769", self.now)["status"], "stale")

    def test_old_warning_poll_is_not_all_clear(self):
        self.db.put_doc("warnings:N", dict(items=[], products=[]), self.now - 3600)
        self.assertEqual(self.svc.warnings(SYD, self.now)["status"], "stale")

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
        self.assertEqual(r["summaries"]["gfs_global"]["n"], 9)

    def test_restart_fetches_at_once_only_when_a_model_is_missing(self):
        self.fc()
        self.db.mark("models:sydney", True)
        c = Collector(self.db, log=lambda *_: None)
        self.assertGreater(c.first_wait("models:sydney"), 1700)
        with mock.patch.dict(config.MODELS, {"new_model": dict(name="New", meta=None, km=5)}):
            self.assertEqual(c.first_wait("models:sydney"), 0)

    def test_hourly_only_rows_are_replaced_at_once(self):
        self.fc(fetched=self.now - 60, step=3600)
        self.db.mark("models:sydney", True)
        self.assertEqual(Collector(self.db, log=lambda *_: None).first_wait("models:sydney"), 0)
        self.assertFalse(any(r["t"] % 3600 for r in self.svc.forecast({})["blend"]))
        self.fc()  # the same hours with the same values, and half past added
        self.assertTrue(any(r["t"] % 3600 for r in self.svc.forecast({})["blend"]))

    def test_blend_shown_and_old_model_choice_still_works(self):
        self.fc()
        r = self.svc.session(dict(start="22:00", model="ecmwf_ifs025"))
        self.assertEqual((r["primary"], r["blend"]["n"]), ("ecmwf_ifs", 7))
        self.assertIn("Weighted blend of the models:", self.svc.briefing(dict(start="22:00"))["text"])
        f = self.svc.forecast({})
        self.assertEqual(f["blend"][0]["n"], len(config.MODELS))
        self.assertTrue(f["afternoons"])

    def test_expectation_compares_live_and_earlier_forecasts(self):
        d = calc.local(self.now).strftime("%Y-%m-%d")
        q = dict(date=d, start=calc.local(self.now).strftime("%H:%M"), minutes="180")
        self.obs(ages=(300,), wind=15)
        self.fc(fetched=self.now - 6 * 3600, wind=6)
        self.fc(wind=10)
        e = self.svc.session(q)["expect"]
        self.assertEqual((e["live"]["wind"], round(e["moved"]["wind"], 6), e["moved"]["models"]), (15, 4, len(config.MODELS)))
        self.assertIsNone(self.svc.session(dict(q, date=calc.local(self.now + 86400).strftime("%Y-%m-%d"), start="23:00"))["expect"]["live"])
        self.assertEqual(self.svc.session(q)["primary"], "blend")

    def test_stale_reading_is_not_compared_with_the_forecast(self):
        self.obs(ages=(3600,))
        self.fc()
        r = self.svc.session(dict(date=calc.local(self.now).strftime("%Y-%m-%d"), start=calc.local(self.now).strftime("%H:%M")))
        self.assertIsNone(r["expect"]["live"])
        self.assertIsNone(r["expect"]["moved"])

    def test_bom_and_models_disagreeing_is_called_out(self):
        self.fc(wind=6)
        t = self.now // 3600 * 3600
        start = calc.local(t + 7200)
        q = dict(date=start.strftime("%Y-%m-%d"), start=start.strftime("%H:%M"), minutes="120")
        for winds, want in (("Northeasterly 15 to 20 knots.", 20), ("Northeasterly 8 to 10 knots.", None), ("Winds easing.", None)):
            period = dict(start=t, end=t + 12 * 3600, winds=winds, weather="", seas=None, swell=None, caution=None)
            self.db.put_doc("official:" + SYD["enclosed"], dict(area="Sydney", issued=t, periods=[period]), self.now)
            got = self.svc.session(q)["expect"]["bom"]
            self.assertEqual(got and got["top"], want)

    def test_no_blend_when_models_are_missing(self):
        t = self.now // 3600 * 3600
        for m in list(config.MODELS)[:2]:
            self.db.put_fc("central", m, [dict(t=t + i * 3600, wind=9, gust=12, dir=40) for i in range(48)], None, self.now)
        self.assertEqual((self.svc.forecast({})["blend"], self.svc.session(dict(start="22:00"))["blend"]), ([], None))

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


class TrackRecord(Base):
    def record(self, station="94769", off=dict(icon_global=0), other=4, hours=60):
        t = self.now // 3600 * 3600
        ts = [t - i * 3600 for i in range(1, hours)]
        self.db.put_obs([dict(station=station, t=x + 120, wind=10, gust=15, dir=10) for x in ts], "TEST", self.now)
        for m in config.MODELS:
            self.db.put_past(station, m, [(x, 10 + off.get(m, other), 350) for x in ts] + [(t + 7200, 99, 0)])

    def test_the_accurate_model_leads_the_blend(self):
        self.record()
        self.fc()
        t = self.now // 3600 * 3600
        self.db.put_fc("central", "icon_global", [dict(t=t + i * 3600, wind=20, gust=25, dir=40) for i in range(48)], None, self.now + 1)
        k = self.svc.forecast({})["skill"]
        self.assertEqual((k["ready"], k["best"], k["reach"]), (True, "icon_global", "local"))
        x = k["models"]["icon_global"], k["models"]["gfs_global"]
        self.assertEqual((x[0]["error"], x[1]["error"], x[1]["bias"], x[1]["dir"], x[1]["stations"][0]["n"]), (0, 4, 4, 20, 59))
        self.assertGreater(x[0]["weight"], 0.8)
        now = next(r for r in self.svc.forecast({})["blend"] if r["t"] == t + 3600)
        self.assertGreater(now["wind"], 18)
        self.assertIn("Closest near here lately: DWD ICON", self.svc.briefing({})["text"])

    def test_no_record_means_equal_shares(self):
        self.fc()
        k = self.svc.forecast({})["skill"]
        self.assertEqual((k["ready"], k["best"], {round(m["weight"], 6) for m in k["models"].values()}), (False, None, {round(1 / len(config.MODELS), 6)}))
        self.assertNotIn("Closest near here", self.svc.briefing({})["text"])

    def test_short_record_is_not_called_ready(self):
        self.record(hours=10)
        self.fc()
        self.assertFalse(self.svc.forecast({})["skill"]["ready"])

    def test_unchanged_forecast_not_stored_twice(self):
        self.fc()
        self.fc(fetched=self.now + 1800)
        self.assertEqual(self.db.latest_fc("central", "gfs_global")["fetched"], self.now)


class Polling(Base):
    def test_failure_is_isolated_and_recovers(self):
        c = Collector(self.db, log=lambda *_: None)
        with mock.patch("hrw.sources.bom.fetch", side_effect=OSError("down")):
            self.assertFalse(c.poll("bom_warnings:N"))
        self.assertEqual(self.svc.warnings(SYD, self.now)["status"], "unavailable")
        self.assertIn("down", self.db.sources()["bom_warnings:N"]["error"])
        with mock.patch("hrw.sources.bom.fetch", return_value={}):
            self.assertTrue(c.poll("bom_warnings:N"))
        self.assertEqual((self.svc.warnings(SYD, self.now)["status"], self.db.sources()["bom_warnings:N"]["fails"]), ("ok", 0))

    def test_one_bad_warning_fails_the_poll(self):
        c = Collector(self.db, log=lambda *_: None)
        with mock.patch("hrw.sources.bom.fetch", return_value={"IDN20400.xml": b"broken"}):
            self.assertFalse(c.poll("bom_warnings:N"))

    def test_observation_poll_follows_publication(self):
        c = Collector(self.db)
        for at, lo, hi in ((0, 120, 135), (100, 200, 215), (130, 170, 185), (310, 410, 425), (599, 121, 136)):
            with mock.patch("time.time", return_value=1_800_000_000 // 600 * 600 + at):
                self.assertTrue(lo <= c.delay("bom_obs:N", 0) <= hi, at)

    def test_backoff(self):
        c = Collector(self.db)
        self.assertLess(c.delay("bom_obs:N", 1), 60)
        self.assertGreater(c.delay("bom_obs:N", 4), 150)
        self.assertGreater(c.delay("bom_obs:N", 9), 1500)


class Clubs(Base):
    def test_every_club_map_opens_near_the_club(self):
        for cid, c in config.CLUBS.items():
            self.assertLess(calc.km(c, dict(lat=c["water"][0], lon=c["water"][1])), 1.5, cid)
        self.assertLess(config.CLUBS["brighton-and-seacliff-yacht-club"]["water"][1], 138.51)  # the gulf is to the west

    def test_every_club_is_complete(self):
        for cid in config.CLUBS:
            v = config.venue(config.venue_id(cid))
            self.assertTrue(v["stations"] and v["area"] in v["areas"] and v["relevant"], cid)
            self.assertIn(v["areas"][v["area"]]["station"], v["stations"], cid)
            self.assertTrue(all(z is None or z in config.ZONES for z in (v["enclosed"], v["coastal"])), cid)

    def test_seacliff(self):
        s = self.svc.state(dict(club=BSYC))
        self.assertEqual((s["tz"], s["waters"], s["club_short"]), ("Australia/Adelaide", "Adelaide Metropolitan Waters", "BSYC"))
        self.assertEqual(s["stations"][0]["name"], "Adelaide Airport")
        self.assertNotIn("Fort Denison", json.dumps(s))
        self.assertEqual((s["warnings"]["status"], s["tide"]["status"]), ("unavailable", "unavailable"))
        for name in ("forecast", "history", "similar", "series", "session", "briefing"):
            json.dumps(getattr(self.svc, name)(dict(club=BSYC)))

    def test_places_never_mix(self):
        self.db.put_doc("warnings:N", dict(items=[], products=[]), self.now)
        self.fc()
        self.assertEqual(self.svc.state(dict(club="RSYS"))["warnings"]["status"], "ok")
        self.assertEqual(self.svc.state(dict(club=BSYC))["warnings"]["status"], "unavailable")
        self.assertEqual(self.svc.forecast(dict(club=BSYC))["status"], "unavailable")
        for q in (dict(club="nope"), dict(club=BSYC, area="central"), dict(club=BSYC, station="94769"), dict(club=BSYC, lat="-33.85", lon="151.2")):
            with self.assertRaises(BadRequest, msg=q):
                self.svc.history(q) if "station" in q else self.svc.session(q)

    def test_session_uses_club_time(self):
        q = dict(date="2026-12-26", start="13:00")
        a, s = (self.svc.session(dict(q, club=c))["start"] for c in (BSYC, "RSYS"))
        self.assertEqual(a - s, 1800)
        self.assertIn("Adelaide time", self.svc.briefing(dict(club=BSYC))["text"])

    def test_modelled_tide_is_labelled(self):
        import math
        h0 = self.now // 3600 * 3600
        sea = [[h0 + i * 3600, round(math.cos(i * 2 * math.pi / 12.4), 2)] for i in range(-24, 100)]
        self.db.put_doc("marine:" + BSYC, dict(point={}, grid={}, rows=[], sea=sea), self.now)
        t = self.svc.state(dict(club=BSYC))["tide"]
        self.assertEqual((t["status"], t["kind"]), ("ok", "modelled"))
        self.assertTrue(0.9 < t["next_high"]["h"] < 1.1 and t["next_high"]["t"] > self.now)
        self.assertIn("ocean model", self.svc.briefing(dict(club=BSYC))["text"])

    def test_opening_a_club_starts_only_its_jobs(self):
        c = Collector(self.db)
        self.assertEqual({j.split(":")[1] for j in c.jobs()}, {"N", "sydney"})
        c.open(BSYC)
        self.assertEqual({j.split(":")[1] for j in c.jobs()}, {"N", "sydney", "S", BSYC})
        self.assertIn("94146", c.stations("S"))
        self.assertIn(BSYC, Collector(self.db).venues)  # survives a restart

    def test_club_limit_and_idle(self):
        c = Collector(self.db)
        ids = [k for k in config.CLUBS if config.venue_id(k) == k][:config.MAX_VENUES + 5]
        for i, k in enumerate(ids):
            with mock.patch("time.time", return_value=self.now + i):
                c.open(k)
        self.assertEqual(len(c.venues), config.MAX_VENUES)
        self.assertTrue("sydney" in c.venues and ids[-1] in c.venues and ids[0] not in c.venues)
        with mock.patch("time.time", return_value=self.now + 30 * 86400):
            self.assertEqual([v["id"] for v in c.active()], ["sydney"])


class Strategy(Base):
    Q = dict(club=BSYC, legs="0:1,180:1", rel="1", gun="13:30")

    def setUp(self):
        super().setUp()
        self.day = calc.local(self.now + 86400, config.venue(BSYC)["zone"]).strftime("%Y-%m-%d")
        c = config.CLUBS[BSYC]
        h0 = self.now // 3600 * 3600
        self.sea = dict(point={}, grid=dict(lat=c["lat"], lon=c["lon"]), rows=[], sea=[], cur=[[h0 + i * 3600, 0.5, 10] for i in range(-24, 100)])

    def ask(self, **k):
        return self.svc.strategy(dict(self.Q, date=self.day, **k))

    def test_no_forecast_is_no_plan_and_no_all_clear(self):
        s = self.ask()
        self.assertEqual((s["plan"], s["warnings"]["status"], s["tide"]["status"]), (None, "unavailable", "unavailable"))

    def test_plan_with_line_and_current(self):
        self.fc(BSYC)
        self.db.put_doc("marine:" + BSYC, self.sea, self.now)
        s = self.ask(line="0", line_m="100", boat="yacht")
        self.assertEqual((len(s["plan"]["legs"]), s["models"], s["blended"], s["tack"]), (2, len(config.MODELS), True, 40))
        self.assertEqual((s["tide"]["status"], s["plan"]["current"]["kn"]), ("ok", 0.5))
        json.dumps(s)

    def test_current_is_withheld_when_old_or_far_or_in_the_harbour(self):
        self.fc(BSYC)
        self.db.put_doc("marine:" + BSYC, self.sea, self.now - 2 * 86400)
        self.assertEqual(self.ask()["tide"]["status"], "unavailable")
        self.db.put_doc("marine:" + BSYC, dict(self.sea, grid=dict(lat=-34.5, lon=138.0)), self.now)
        self.assertEqual(self.ask()["tide"]["status"], "unavailable")
        self.fc("central")
        self.db.put_doc("marine:sydney", dict(self.sea, grid=dict(lat=-33.8551, lon=151.2254)), self.now)
        s = self.svc.strategy(dict(self.Q, club="RSYS", date=self.day, area="central"))
        self.assertEqual((s["tide"]["status"], s["plan"]["current"]), ("unavailable", None))

    def test_bad_courses_are_refused(self):
        for legs in ("", "0", "0:x", "400:1", "0:0", "nan:1", ",".join(["0:1"] * 31)):
            with self.assertRaises(BadRequest, msg=legs):
                self.svc.strategy(dict(self.Q, legs=legs))
        for k in (dict(boat="x"), dict(line="361"), dict(mins="0"), dict(gun="25:00")):
            with self.assertRaises(BadRequest, msg=k):
                self.svc.strategy(dict(self.Q, **k))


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
        self.assertEqual(self.get("/api/state?club=x")[0], 400)
        self.assertGreater(len(json.loads(self.get("/api/clubs")[1])["clubs"]), 200)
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
