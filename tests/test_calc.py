"""All values here are synthetic."""
import unittest
from zoneinfo import ZoneInfo

from hrw import calc
from hrw.calc import to_utc


def s(t, wind=10, gust=14, d=200):
    return dict(t=t, wind=wind, gust=gust, dir=d)


class Circular(unittest.TestCase):
    def test_shift_across_north(self):
        self.assertEqual(calc.delta(350, 10), 20)
        self.assertEqual(calc.delta(10, 350), -20)
        self.assertEqual(calc.delta(0, 180), -180)
        self.assertEqual(calc.delta(90, 90), 0)

    def test_vector_mean_crosses_north(self):
        m = calc.vector_mean([350, 10, 355, 5])
        self.assertAlmostEqual(calc.delta(0, m), 0, places=6)
        self.assertAlmostEqual(calc.delta(0, calc.vector_mean([350, 10], [3, 1])), -5, delta=0.2)

    def test_vector_mean_undefined(self):
        self.assertIsNone(calc.vector_mean([]))
        self.assertIsNone(calc.vector_mean([0, 180]))
        self.assertIsNone(calc.vector_mean([None, None]))
        self.assertAlmostEqual(calc.vector_mean([None, 90]), 90)

    def test_range(self):
        self.assertEqual(calc.dir_range([350, 10, 0]), (350, 10, 20))
        self.assertEqual(calc.dir_range([42]), (42, 42, 0))
        self.assertIsNone(calc.dir_range([None]))

    def test_points(self):
        self.assertEqual([calc.point(x) for x in (0, 360, 349, 11, 12, 45, 270, None)], ["N", "N", "N", "N", "NNE", "NE", "W", None])

    def test_units(self):
        self.assertEqual(calc.KMH_PER_KT, 1.852)
        self.assertAlmostEqual(calc.MS_PER_KT, 0.514444, places=6)


class Change(unittest.TestCase):
    def test_veer_and_back(self):
        c = calc.change([s(0, d=350), s(1800, 14, 20, 10)], 30)
        self.assertEqual((c["shift"], c["turn"], c["speed_trend"], c["gust"]), (20, "veering", "building", 6))
        self.assertEqual(calc.change([s(0, d=10), s(1800, d=350)], 30)["turn"], "backing")

    def test_gap_is_not_bridged(self):
        self.assertFalse(calc.change([s(0), s(7200)], 30)["ok"])
        self.assertFalse(calc.change([], 10)["ok"])
        self.assertFalse(calc.change([s(0)], 10)["ok"])

    def test_true_elapsed_reported(self):
        self.assertEqual(calc.change([s(0), s(1500)], 30)["elapsed_min"], 25)

    def test_out_of_order_and_nulls(self):
        c = calc.change([s(1800, 12), dict(t=1200, wind=None, gust=None, dir=None), s(0, 20)], 30)
        self.assertEqual((c["wind"], c["speed_trend"]), (-8, "easing"))

    def test_light_or_variable_wind_claims_no_shift(self):
        self.assertIsNone(calc.change([s(0, 2, 4, 10), s(1800, 3, 5, 200)], 30)["shift"])
        c = calc.change([s(0, d=None), s(1800)], 30)
        self.assertTrue(c["ok"])
        self.assertIsNone(c["shift"])

    def test_shift_differs_from_range(self):
        c = calc.change([s(0, d=200), s(900, d=240), s(1800, d=205)], 30)
        self.assertEqual((c["shift"], c["range"]), (5, 40))


class SydneyTime(unittest.TestCase):
    def test_offsets(self):
        self.assertEqual(to_utc("2026-12-26", "13:00") % 86400, 2 * 3600)  # AEDT, +11
        self.assertEqual(to_utc("2026-07-01", "13:00") % 86400, 3 * 3600)  # AEST, +10

    def test_skipped_hour_rejected(self):
        with self.assertRaises(ValueError):
            to_utc("2026-10-04", "02:30")

    def test_day_lengths(self):
        for date, hours in (("2026-10-04", 23), ("2026-10-05", 24), ("2027-04-04", 25)):
            a = to_utc(date, "00:00")
            self.assertEqual((calc.next_day(a) - a) / 3600, hours, date)
            self.assertEqual(calc.day_start(a + 80000), a)


class Session(unittest.TestCase):
    rows = [dict(t=3600 * i, wind=w, gust=w + 5, dir=d, pop=p, pres=1010 - i)
            for i, (w, d, p) in enumerate([(5, 340, 0), (8, 350, 10), (12, 10, 40), (15, 30, 20), (9, 40, 90)])]

    def test_summary(self):
        r = calc.session(self.rows, 3600, 3 * 3600)
        self.assertEqual((r["n"], r["wind_min"], r["wind_max"]), (3, 8, 15))
        self.assertEqual((r["net_shift"], r["dir_from"], r["dir_to"], r["dir_width"]), (40, 350, 30, 40))
        self.assertEqual((r["pop_max"], r["gust_max"], r["pres_change"]), (40, 20, -2))

    def test_partial_hour_counts_the_gust_covering_it(self):
        self.assertEqual(calc.session(self.rows, 3600, 2 * 3600 + 1800)["gust_max"], 20)

    def test_no_data(self):
        self.assertIsNone(calc.session(self.rows, 99 * 3600, 100 * 3600))

    def test_agreement(self):
        other = [dict(r, wind=r["wind"] + 4, dir=(r["dir"] + 30) % 360) for r in self.rows]
        a = calc.agreement(dict(a=self.rows, b=other), 3600, 3 * 3600)
        self.assertEqual((a["models"], a["hours"], a["speed_spread"], a["dir_spread"]), (2, 3, 4, 30))
        self.assertIsNone(calc.agreement(dict(a=self.rows), 0, 9999))

    def test_blend(self):
        three = {k: [dict(t=0, wind=w, gust=w + 5, dir=d)] for k, w, d in (("a", 8, 350), ("b", 10, 10), ("c", 30, 0))}
        b, = calc.blend(three)
        self.assertEqual((b["wind"], b["gust"], b["lo"], b["hi"], b["n"]), (16, 21, 8, 30, 3))
        self.assertLess(abs(calc.delta(0, b["dir"])), 3)
        b, = calc.blend(three, weights=dict(a=0.5, b=0.5, c=0))
        self.assertEqual((b["wind"], b["hi"]), (9, 30))  # the range still shows every model

    def test_weights(self):
        def share(km, good=1, bad=4, n=200):
            return calc.weights([dict(km=km, errors=dict(a=(good, n), b=(bad, n), c=(bad, n)))], "abc")
        here, near, far = share(0), share(10), share(60)
        self.assertAlmostEqual(sum(here.values()), 1)
        self.assertGreater(here["a"], 0.9)
        self.assertTrue(here["a"] > near["a"] > far["a"] >= 1 / 3 - 1e-9)
        self.assertLess(far["a"], 0.34)  # a distant station says almost nothing
        self.assertLess(share(0, n=3)["a"], 0.5)  # nor does a short record
        self.assertEqual(calc.weights([], "ab"), dict(a=0.5, b=0.5))
        part = calc.weights([dict(km=0, errors=dict(a=(2, 100)))], "ab")
        self.assertEqual(part["a"], part["b"])  # a model without a record is treated as average

    def test_score(self):
        f = lambda w, d: dict(wind=w, dir=d)
        s = calc.score([(f(10, 350), f(12, 10)), (f(3, 0), f(3, 180))])
        self.assertEqual((s["n"], s["wind"], s["bias"], s["dir"]), (2, 1, -1, 20))  # direction in light air is not scored
        self.assertIsNone(calc.score([]))

    def test_blend_needs_three_models(self):
        two = {k: [dict(t=0, wind=8, gust=None, dir=0)] for k in "ab"}
        self.assertEqual(calc.blend(two), [])
        two["c"] = [dict(t=0, wind=None, gust=None, dir=None), dict(t=3600, wind=9, gust=None, dir=0)]
        self.assertEqual(calc.blend(two), [])
        two["c"][0]["wind"] = 9
        self.assertIsNone(calc.blend(two)[0]["gust"])

    def test_blend_covers_every_value(self):
        three = {k: [dict(t=0, wind=9, gust=12, dir=0, pop=p, pres=1000 + p, uv=u)] for k, p, u in (("a", 10, 1), ("b", 20, 2), ("c", 60, None))}
        b, = calc.blend(three)
        self.assertEqual((b["pop"], b["pres"], b["uv"], b["vis"]), (30, 1030, None, None))

    def test_swing(self):
        rows = [dict(t=i * 3600, wind=w, dir=d) for i, (w, d) in enumerate([(8, 350), (8, 352), (7, 300), (9, 230), (9, 228), (9, 229)])]
        s = calc.swing(rows)
        self.assertEqual((s["t0"], s["t1"], s["deg"]), (3600, 4 * 3600, -124))
        self.assertIsNone(calc.swing([dict(r, wind=3) for r in rows]))  # too light to call
        self.assertIsNone(calc.swing(rows[3:]))

    def test_window_facts_name_the_odd_one_out(self):
        by = {k: [dict(t=i * 3600, wind=w + i, gust=None, dir=90) for i in range(4)] for k, w in dict(a=10, b=11, c=12, d=5).items()}
        f = calc.window_facts(calc.blend(by), by, 0, 3 * 3600)
        self.assertEqual((f["first"], f["last"], f["peak_t"], f["gap"], f["lo"], f["hi"]), (9.5, 12.5, 3 * 3600, 7, 5, 15))
        self.assertEqual([(x["model"], x["diff"]) for x in f["apart"]], [("d", -6)])
        self.assertIsNone(calc.window_facts([], by, 0, 9))

    def test_top_knots(self):
        self.assertEqual(calc.top_knots("East to northeasterly 10 to 15 knots shifting west to southwesterly 20 to 30 knots during the morning."), 30)
        self.assertEqual(calc.top_knots("Variable below 10 knots."), 10)
        self.assertIsNone(calc.top_knots("Winds easing."))
        self.assertIsNone(calc.top_knots(None))

    def test_moved(self):
        old = [dict(t=i * 3600, wind=10, dir=350) for i in range(4)]
        new = [dict(t=i * 3600, wind=13, dir=10) for i in range(4)]
        m = calc.moved(old, new, 0, 3 * 3600)
        self.assertEqual((m["wind"], round(m["turn"])), (3, 20))
        self.assertIsNone(calc.moved(old[:1], new, 0, 3 * 3600))

    def test_half_hours_do_not_leak_past_the_window_or_change_the_hourly_shift(self):
        rows = [dict(t=i * 1800, wind=10, gust=10 + i, dir=10 * i, pop=i) for i in range(12)]
        r = calc.session(rows, 3600, 3 * 3600)
        self.assertEqual((r["n"], r["gust_max"], r["pop_max"], r["max_step"]), (5, 16, 6, 20))

    def test_afternoons_where_models_step_at_half_past(self):
        tz = ZoneInfo("Australia/Adelaide")
        noon = calc.to_utc("2026-12-26", "12:00", tz)
        for step in (1800, 3600):
            rows = [dict(t=t, n=3, wind=(t - noon) / 3600, lo=1, hi=2, dir=200) for t in range(noon // 3600 * 3600 - 3600, noon + 9 * 3600, step)]
            a, = calc.afternoons(rows, tz, noon)
            self.assertEqual((a["wind_min"], a["wind_max"]), (0, 6) if step == 1800 else (0.5, 5.5))

    def test_afternoons_only_when_complete(self):
        noon = to_utc("2026-12-26", "12:00")
        rows = calc.blend({k: [dict(t=noon + i * 3600, wind=10 + i + n, gust=None, dir=225) for i in range(30)] for n, k in enumerate("abc")})
        a, = calc.afternoons(rows, calc.SYDNEY, noon)
        self.assertEqual((a["date"], a["wind_min"], a["wind_max"], a["lo"], a["hi"], a["spread"], round(a["dir"])), ("2026-12-26", 11, 17, 10, 18, 2, 225))
        self.assertEqual(calc.afternoons(rows, calc.SYDNEY, noon + 6 * 3600), [])


class Onset(unittest.TestCase):
    day = to_utc("2026-12-20", "00:00")

    def run_day(self, turn_hour, skip=lambda h: False, now=None, wind=12):
        ss = [s(self.day + int(h * 3600), wind, 16, 50 if h >= turn_hour else 300) for h in [x / 2 for x in range(48)] if not skip(h)]
        return calc.onset(ss, self.day, now or self.day + 86400)

    def test_onset(self):
        r = self.run_day(13)
        self.assertEqual((r["status"], calc.local(r["onset"]).hour), ("onset", 13))

    def test_other_outcomes(self):
        self.assertEqual(self.run_day(99)["status"], "no onset")
        self.assertEqual(self.run_day(0)["status"], "already in sector")
        self.assertEqual(self.run_day(13, wind=5)["status"], "no onset")
        self.assertEqual(self.run_day(13, skip=lambda h: 9 < h < 16)["status"], "insufficient data")
        self.assertEqual(self.run_day(99, now=self.day + 40000)["status"], "in progress")

    def test_no_typical_time_from_few_days(self):
        day = dict(status="onset", onset=self.day + 13 * 3600)
        self.assertIsNone(calc.onset_summary([day] * 4)["median"])
        self.assertEqual(calc.onset_summary([day] * 5)["median"], 780)

    def test_sector_across_north(self):
        self.assertTrue(calc.in_sector(5, 340, 20))
        self.assertFalse(calc.in_sector(100, 340, 20))
        self.assertFalse(calc.in_sector(None, 340, 20))


class TideAndVerify(unittest.TestCase):
    H = 3600

    def test_order(self):
        ev = calc.classify_tides([(0, 0.4), (6 * self.H, 1.8), (12 * self.H, 0.3)])
        self.assertEqual([e["type"] for e in ev], ["low", "high", "low"])
        with self.assertRaises(ValueError):
            calc.classify_tides([(0, 0.4), (6 * self.H, 1.0), (12 * self.H, 1.8)])
        with self.assertRaises(ValueError):
            calc.classify_tides([(0, 0.4), (20 * self.H, 1.0)])

    def test_state(self):
        ev = calc.classify_tides([(0, 0.4), (6 * self.H, 1.8), (12 * self.H, 0.3)])
        st = calc.tide_state(ev, 7 * self.H)
        self.assertEqual((st["phase"], st["next_low"]["h"], st["next_high"]), ("falling", 0.3, None))
        self.assertIsNone(calc.tide_state(ev, 13 * self.H)["phase"])


class ModelledTide(unittest.TestCase):
    def test_extrema(self):
        import math
        curve = [(i * 3600, math.cos(i * 2 * math.pi / 12.4)) for i in range(30)]
        ev = calc.extrema(curve)
        self.assertEqual([e["type"] for e in ev], ["low", "high", "low", "high"])
        self.assertLess(abs(ev[1]["t"] - 12.4 * 3600), 600)

    def test_wiggles_dropped(self):
        curve = [(i * 3600, h) for i, h in enumerate([0, 1, 0.97, 0.99, 0, -1, 0])]
        self.assertEqual([e["type"] for e in calc.extrema(curve)], ["high", "low"])
