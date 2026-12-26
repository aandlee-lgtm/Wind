"""Race strategy: geometry, which side a shift pays, and what is withheld. Synthetic winds only."""
import unittest

from hrw import strategy as st

H = 3600


def rows(dirs, wind=12):
    w = wind if isinstance(wind, list) else [wind] * len(dirs)
    return [dict(t=i * H, wind=w[i], dir=d % 360) for i, d in enumerate(dirs)]


def steady(d=0, wind=12):
    return rows([d] * 8, wind)


def turning(rate, start=0, wind=12):
    return rows([start + rate * i for i in range(8)], wind)


def same(r, n=5):
    return {str(i): r for i in range(n)}


BOAT, KITE = st.BOATS["dinghy"], st.BOATS["sports"]


class Wind(unittest.TestCase):
    def test_turns_the_short_way_through_north(self):
        self.assertAlmostEqual(st.wind_at(rows([350, 10]), H / 2)[1] % 360, 0)

    def test_never_bridges_a_gap_or_runs_past_the_end(self):
        r = steady()
        self.assertIsNone(st.wind_at(r[:2] + r[4:], 2 * H))
        self.assertIsNone(st.wind_at(r, 8 * H))

    def test_speed_table(self):
        self.assertEqual((st.table(BOAT["up"], 0), st.table(BOAT["up"], 10), st.table(BOAT["up"], 40)), (0, 4.3, 5.0))

    def test_current_turns_through_slack(self):
        self.assertAlmostEqual(st.current_at([[0, 1, 0], [H, 1, 180]], H / 2)[0], 0)


class Legs(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual([st.kind(KITE, b, 0) for b in (0, 30, 330, 60, 120, 180, 210)], ["beat"] * 3 + ["reach"] * 2 + ["run"] * 2)

    def test_beat_time_is_distance_over_vmg(self):
        import math
        t = st.straight(BOAT, steady(0, 10), 0, 1, 0)
        self.assertAlmostEqual(t, H / (4.3 * math.cos(math.radians(45))), delta=1)

    def test_tacking_time_matches_the_simulated_boat(self):
        for b in (0, 20, 340):
            got = st.sides(BOAT, steady(0, 10), b, 1, 0)
            for s in got.values():
                self.assertAlmostEqual(s, st.straight(BOAT, steady(0, 10), b, 1, 0), delta=3)

    def test_current_with_and_against(self):
        base = st.straight(BOAT, steady(), 0, 1, 0)
        push, foul = [[i * H, 1, 0] for i in range(8)], [[i * H, 1, 180] for i in range(8)]
        self.assertLess(st.straight(BOAT, steady(), 0, 1, 0, 1, push), base)
        self.assertGreater(st.straight(BOAT, steady(), 0, 1, 0, 1, foul), base)

    def test_foul_current_stronger_than_the_boat(self):
        self.assertIsNone(st.straight(BOAT, steady(0, 3), 0, 1, 0, 1, [[i * H, 5, 180] for i in range(8)]))

    def test_share_of_each_tack(self):
        self.assertAlmostEqual(st.split(BOAT, 0, 0, "beat"), 0.5)
        # Mark 30 degrees left of the wind: starboard tack points nearest it, so it is the long one.
        self.assertGreater(st.split(BOAT, 330, 0, "beat"), 0.75)
        self.assertIsNone(st.split(BOAT, 300, 0, "beat"))


class Sides(unittest.TestCase):
    def call(self, r, bearing=0, boat=BOAT, by=None, dist=1.0):
        secs = st.straight(boat, r, bearing, dist, 0)
        return st.side_call(boat, r, by or same(r), bearing, dist, 0, secs, 1, ())

    def test_steady_wind_favours_neither(self):
        c = self.call(steady())
        self.assertEqual((c["side"], c["why"], c["gain"]), (None, "small", 0))

    def test_upwind_sail_towards_the_shift(self):
        self.assertEqual(self.call(turning(30))["side"], "right")
        self.assertEqual(self.call(turning(-30))["side"], "left")

    def test_every_compass_bearing_gives_the_same_answer(self):
        for b in range(0, 360, 45):
            c = self.call(turning(30, b), b)
            self.assertEqual((c["side"], c["level"], c["agree"]), ("right", "clear", 5), b)

    def test_downwind_veer_pays_on_the_right_looking_at_the_mark(self):
        self.assertEqual(self.call(turning(30), 180, KITE, dist=2)["side"], "right")
        self.assertEqual(self.call(turning(-30), 180, KITE, dist=2)["side"], "left")

    def test_across_current_alone_favours_neither(self):
        r = steady()
        got = st.sides(BOAT, r, 0, 1, 0, 1, [[i * H, 0.5, 90] for i in range(8)])
        self.assertAlmostEqual(got["left"], got["right"], delta=5)

    def test_models_must_agree(self):
        a, b = turning(30), turning(-30)
        c = self.call(a, by=dict(a=a, b=a, c=b, d=b))
        self.assertEqual((c["side"], c["why"], c["agree"], c["against"]), (None, "split", 2, 2))
        self.assertEqual(self.call(a, by=dict(a=a, b=a))["side"], None)  # two models are too few

    def test_a_two_degree_shift_is_noise(self):
        self.assertEqual(self.call(turning(5))["why"], "small")

    def test_models_that_cannot_say_do_not_count_as_agreeing(self):
        a, other = turning(30), turning(0, 90)
        c = self.call(a, by=dict(a=a, b=a, c=a, d=other, e=other, f=other))
        self.assertEqual((c["side"], c["agree"], c["models"]), (None, 3, 6))

    def test_no_side_in_light_air_or_on_a_one_tack_leg(self):
        self.assertEqual(self.call(turning(30, wind=4))["why"], "light")
        self.assertEqual(self.call(turning(5, 44))["why"], "one tack")


class Start(unittest.TestCase):
    def test_line_bias(self):
        # Wind from north, boat on the right: a square line has the pin due west.
        self.assertEqual(st.start_line(270, 0)["end"], "even")
        self.assertEqual(st.start_line(270, 10, 100), dict(status="ok", bias=10, end="boat", gain_m=17))
        self.assertEqual(st.start_line(280, 0)["end"], "pin")
        self.assertEqual(st.start_line(220, 0)["status"], "odd")
        self.assertEqual(st.start_line(90, 0)["status"], "odd")  # bearing taken from the wrong end


class Plan(unittest.TestCase):
    WL = [(0, 1), (180, 1), (0, 1), (180, 1)]

    def test_relative_course_follows_the_wind(self):
        p = st.plan(BOAT, steady(215), same(steady(215)), self.WL, 0, relative=True)
        self.assertEqual([x["bearing"] for x in p["legs"]], [215, 35, 215, 35])
        self.assertEqual([x["kind"] for x in p["legs"]], ["beat", "run"] * 2)
        self.assertEqual((p["square"], p["finish"]), (125, p["legs"][-1]["t1"]))

    def test_own_race_time_sets_boat_speed(self):
        p = st.plan(BOAT, steady(), same(steady()), self.WL, 0, mins=60)
        self.assertAlmostEqual(p["finish"], 3600, delta=20)
        self.assertFalse(st.plan(BOAT, steady(), same(steady()), self.WL, 0, mins=5)["fitted"])

    def test_stops_where_the_forecast_stops(self):
        r = steady()[:2]
        p = st.plan(BOAT, r, same(r), [(b, 3) for b, _ in self.WL], 0)
        self.assertLess(len(p["legs"]), 4)
        self.assertIsNone(p["finish"])
        self.assertIsNone(st.plan(BOAT, r, same(r), self.WL, 9 * H))

    def test_current_over_the_line(self):
        up = st.plan(BOAT, steady(), same(steady()), self.WL, 0, tide=[[i * H, 0.5, 0] for i in range(8)])
        self.assertEqual(up["current"], dict(kn=0.5, towards=0, upwind=0.5))


if __name__ == "__main__":
    unittest.main()
