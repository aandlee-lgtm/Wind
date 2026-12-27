"""Adapter tests. Payloads are synthetic but follow the structure of the live feeds."""
import io
import json
import tarfile
import unittest
from unittest import mock

from hrw import config
from hrw.sources import bom, openmeteo

NOW = 1798234000
SYD = config.venue("sydney")
BSYC = config.venue("brighton-and-seacliff-yacht-club")


def obs_xml(elements, t="2026-12-25T21:10:00+00:00", wmo="94769"):
    els = "".join('<element type="%s">%s</element>' % kv for kv in elements)
    return ('<product><amoc><issue-time-utc>2026-12-25T21:11:02+00:00</issue-time-utc></amoc><observations><station wmo-id="%s">'
            '<period time-utc="%s"><level>%s</level></period></station></observations></product>' % (wmo, t, els)).encode()


def warning_xml(hazards, phase="NEW", status="O", expiry="2026-12-26T13:00:00Z", title="Marine Wind Warning Summary"):
    return ('<product><amoc><issue-time-utc>2026-12-25T18:14:17Z</issue-time-utc><expiry-time>%s</expiry-time><status>%s</status><phase>%s</phase></amoc>'
            '<warning><warning-info><text type="warning_title">%s</text></warning-info><area><forecast-period start-time-utc="2026-12-25T18:00:00Z" '
            'end-time-utc="2026-12-26T13:00:00Z">%s</forecast-period></area></warning></product>' % (expiry, status, phase, title, hazards)).encode()


def hazard(aac, phase="NEW", kind="MWW"):
    return ('<hazard type="%s" phase="%s" severity="STR"><area-list><area aac="%s" phase="%s" description="Area %s"/></area-list>'
            '<text type="warning_phenomena">Strong Wind Warning</text></hazard>' % (kind, phase, aac, phase, aac))


class Observations(unittest.TestCase):
    def one(self, els, **k):
        return bom.parse_obs(obs_xml(els, **k), NOW, SYD["stations"])[0][0]

    def test_reading(self):
        rows, issued = bom.parse_obs(obs_xml([("wind_spd", 9), ("wind_gust_spd", 11), ("wind_dir_deg", 243)]), NOW, SYD["stations"])
        self.assertEqual((rows[0]["wind"], rows[0]["gust"], rows[0]["dir"], rows[0]["t"]), (9, 11, 243, 1798233000))
        self.assertEqual(issued, 1798233062)

    def test_sentinels_and_ranges(self):
        r = self.one([("wind_spd", 9), ("wind_gust_spd", -9999), ("wind_dir_deg", 999), ("air_temperature", "-")])
        self.assertEqual((r["gust"], r["dir"], r["temp"]), (None, None, None))

    def test_calm_has_no_direction_and_is_not_missing(self):
        r = self.one([("wind_spd", 0), ("wind_dir_deg", 0)])
        self.assertEqual((r["wind"], r["dir"]), (0, None))
        self.assertEqual(self.one([("wind_spd", 5), ("wind_dir_deg", 360)])["dir"], 0)

    def test_gust_below_mean_rejected(self):
        self.assertIsNone(self.one([("wind_spd", 9), ("wind_gust_spd", 4)])["gust"])

    def test_empty_future_or_unknown(self):
        for x in (obs_xml([("wind_spd", "")]), obs_xml([("wind_spd", 9)], t="2026-12-27T21:10:00+00:00"), obs_xml([("wind_spd", 9)], wmo="1")):
            with self.assertRaises(ValueError):
                bom.parse_obs(x, NOW, SYD["stations"])

    def test_history_archive(self):
        body = json.dumps(dict(observations=dict(data=[dict(aifstime_utc="20261225210000", wind_spd_kt=7, gust_kt=9, wind_dir_deg=262, press_msl=None, rain_trace="-")]))).encode()
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as t:
            for name in ("IDN60910.94769.json", "IDN60910.11111.json"):
                i = tarfile.TarInfo(name)
                i.size = len(body)
                t.addfile(i, io.BytesIO(body))
        rows = bom.parse_history(buf.getvalue(), NOW, SYD["stations"])
        self.assertEqual([(r["station"], r["wind"], r["rain"]) for r in rows], [("94769", 7, None)])


class Warnings(unittest.TestCase):
    def test_only_sydney_relevant(self):
        got = bom.relevant(bom.parse_warning("IDN20400.xml", warning_xml(hazard("NSW_MW009") + hazard("NSW_MW001") + hazard("NSW_MW004"))), SYD)
        self.assertEqual([w["scopes"] for w in got], [["Local waters"], ["Coastal"]])

    def test_cancelled_test_and_irrelevant(self):
        for x in (hazard("NSW_MW004", "CAN"), hazard("NSW_PW005", kind="SHW")):
            self.assertEqual(bom.parse_warning("IDN20400.xml", warning_xml(x)), [])
        self.assertEqual(bom.parse_warning("IDN20400.xml", warning_xml(hazard("NSW_MW009"), status="T")), [])

    def test_expired_and_upcoming(self):
        w = bom.relevant(bom.parse_warning("IDN20400.xml", warning_xml(hazard("NSW_MW009"))), SYD)
        self.assertEqual(len(bom.active(w, NOW)), 1)
        self.assertEqual(bom.active(w, NOW + 86400), [])
        self.assertTrue(bom.active(w, 1798221000)[0]["upcoming"])

    def test_unstructured_text_is_flagged_not_dropped(self):
        w = bom.relevant(bom.parse_warning("IDN21033.xml", warning_xml("", title="Severe Thunderstorm Warning for Sydney")), SYD)
        self.assertEqual(w[0]["scopes"], ["Check area"])

    def test_each_club_sees_only_its_own_area(self):
        got = bom.parse_warning("IDS20100.xml", warning_xml(hazard("SA_MW011") + hazard("SA_MW006") + hazard("SA_MW001") + hazard("SA_PW001")))
        self.assertEqual([w["scopes"] for w in bom.relevant(got, BSYC)], [["Local waters"], ["Coastal"], ["District"]])
        self.assertEqual(bom.relevant(got, SYD), [])
        text = bom.parse_warning("IDS21033.xml", warning_xml("", title="Severe Thunderstorm Warning for the Adelaide Metropolitan district"))
        self.assertEqual(bom.relevant(text, BSYC)[0]["scopes"], ["Check area"])

    def test_short_listing_is_an_error_not_an_all_clear(self):
        ftp = mock.MagicMock()
        ftp.__enter__.return_value.nlst.return_value = ["IDV60920.xml"]
        with mock.patch("ftplib.FTP", return_value=ftp), self.assertRaises(ValueError):
            bom.fetch([], bom.is_warning_file, expect="IDS60920.xml")

    def test_unreadable_product_raises(self):
        with self.assertRaises(Exception):
            bom.parse_warning("IDN20400.xml", b"<html>not a warning")

    def test_file_filter(self):
        self.assertEqual([bom.is_warning_file(n) for n in ("IDN20400.xml", "IDN20400.cap.xml", "IDN20400.txt", "IDN60920.xml")], [True, False, False, False])


class Models(unittest.TestCase):
    def payload(self, **over):
        h = dict(time=["2026-12-25T00:00", "2026-12-25T01:00"])
        u = {}
        for m in openmeteo.config.MODELS:
            h.update({"wind_speed_10m_" + m: over.get(m, [10, 11]), "wind_direction_10m_" + m: [350, 10]})
            u["wind_speed_10m_" + m] = over.get("unit", "kn")
        return dict(hourly=h, hourly_units=u, daily={})

    def test_missing_model_is_omitted_not_zeroed(self):
        got, _ = openmeteo.parse_forecast(self.payload(icon_global=[None, None]))
        self.assertNotIn("icon_global", got)
        self.assertEqual([r["wind"] for r in got["gfs_global"]], [10, 11, 11])  # no half-past figure: the next one
        self.assertIsNone(got["gfs_global"][0]["gust"])

    def test_gust_below_mean_dropped(self):
        p = self.payload()
        p["hourly"]["wind_gusts_10m_gfs_global"] = [8, 15]
        got, _ = openmeteo.parse_forecast(p)
        self.assertEqual([r["gust"] for r in got["gfs_global"]], [None, 15, 15])

    def test_half_past_uses_the_providers_figure_then_the_next_hours(self):
        p, m = self.payload(), "_gfs_global"
        p["hourly"].update({"precipitation" + m: [0, 2], "wind_gusts_10m" + m: [14, 18]})
        p["minutely_15"] = {"time": ["2026-12-25T00:15", "2026-12-25T00:30"], "wind_speed_10m" + m: [1, 10.4], "wind_direction_10m" + m: [1, 0], "wind_gusts_10m" + m: [1, None]}
        got, _ = openmeteo.parse_forecast(p)
        a, half, b = got["gfs_global"]
        self.assertEqual((half["t"] - a["t"], b["t"] - half["t"]), (1800, 1800))
        self.assertEqual((half["wind"], half["dir"], half["gust"], half["rain"]), (10.4, 0, 18, 2))
        self.assertEqual([got["icon_global"][1][k] for k in ("wind", "dir")], [11, 10])  # speed and direction from the same hour
        p["minutely_15_units"] = {"wind_speed_10m" + m: "km/h"}
        with self.assertRaises(ValueError):
            openmeteo.parse_forecast(p)

    def test_half_past_is_never_made_up_across_a_gap(self):
        p = self.payload(gfs_global=[10, None])
        self.assertEqual(len(openmeteo.parse_forecast(p)[0]["gfs_global"]), 1)

    def test_wrong_unit_or_empty_rejected(self):
        with self.assertRaises(ValueError):
            openmeteo.parse_forecast(self.payload(unit="km/h"))
        with self.assertRaises(ValueError):
            openmeteo.parse_forecast(self.payload(**{m: [None, None] for m in openmeteo.config.MODELS}))

    def test_past_forecasts(self):
        k = "wind_%s_10m_previous_day1_"
        h = dict(time=["2026-12-25T00:00", "2026-12-25T01:00"], **{k % "speed" + "gfs_global": [9, None], k % "direction" + "gfs_global": [90, None]})
        with mock.patch.object(openmeteo, "get", return_value=dict(hourly=h, hourly_units={k % "speed" + "gfs_global": "kn"})):
            got, = openmeteo.fetch_past([dict(lat=0, lon=0)], "sea", 14)
        self.assertEqual({m: [r[1:] for r in rows] for m, rows in got.items()}, dict(gfs_global=[(9, 90)]))
        with mock.patch.object(openmeteo, "get", return_value=dict(hourly=dict(time=[]), hourly_units={})), self.assertRaises(ValueError):
            openmeteo.fetch_past([dict(lat=0, lon=0)], "sea", 14)

    def test_current_is_read_in_knots_and_gaps_are_dropped(self):
        def payload(unit):
            h = {k: [1.0, 1.0] for k in ("wave_height", "wave_period", "wave_direction", "swell_wave_height", "swell_wave_period", "swell_wave_direction")}
            h.update(time=["2026-01-01T00:00", "2026-01-01T01:00"], ocean_current_velocity=[0.4, None], ocean_current_direction=[20, 30])
            return dict(latitude=1, longitude=2, hourly_units=dict(ocean_current_velocity=unit), hourly=h)
        with mock.patch.object(openmeteo, "get", return_value=payload("kn")):
            self.assertEqual(openmeteo.fetch_marine(dict(lat=0, lon=0))["cur"], [[1767225600, 0.4, 20]])
        with mock.patch.object(openmeteo, "get", return_value=payload("km/h")), self.assertRaises(ValueError):
            openmeteo.fetch_marine(dict(lat=0, lon=0))
