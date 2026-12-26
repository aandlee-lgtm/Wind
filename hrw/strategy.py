"""Race strategy from the forecast: what each leg is, when it is sailed, and which side of it the wind shift pays.

Pure calculations. Wind directions are degrees true, FROM. Bearings and current are degrees true, TOWARDS.
The only side advice given is the one the forecast can support: a persistent shift during the leg. Each side is sailed
in the forecast wind, once in the blend and once in every model, and the times are compared. Gusts, shore effects,
the fleet and quick shifts are outside what these models know, so nothing is claimed about them."""
import math

from .calc import LIGHT_KT, delta, vector_mean

STEP = 20          # seconds
LEG_CAP = 4 * 3600  # a leg slower than this is reported as not makeable
MIN_GAIN_S = 8     # smaller differences between the sides are noise
LEAN, CLEAR = 0.025, 0.05  # gain as a share of the leg, from a shift of roughly 3 and 6 degrees while it is sailed

# Rough boat speeds through the water in knots at 5, 10, 15, 20 and 25 kt of wind. Typical shapes, not measured polars:
# the sailor's own race time corrects them. tack = angle to the wind upwind; gybe = the same downwind, None = sails straight down.
BOATS = {
    "dinghy": dict(name="Dinghy, no spinnaker", tack=45, gybe=None, up=(3.0, 4.3, 4.8, 5.0, 5.0), reach=(3.5, 5.5, 8.0, 10.0, 11.0), down=(2.7, 4.8, 6.5, 8.0, 9.0)),
    "skiff": dict(name="Skiff or fast dinghy with gennaker", tack=43, gybe=140, up=(4.0, 6.5, 8.0, 8.5, 8.5), reach=(5.0, 9.0, 13.0, 16.0, 17.0), down=(5.0, 9.0, 13.0, 16.0, 17.0)),
    "cat": dict(name="Catamaran", tack=47, gybe=137, up=(5.0, 8.5, 10.5, 11.0, 11.0), reach=(6.0, 12.0, 17.0, 20.0, 20.0), down=(5.0, 10.0, 14.0, 17.0, 18.0)),
    "sports": dict(name="Sports boat or small keelboat", tack=42, gybe=145, up=(4.0, 5.8, 6.3, 6.5, 6.5), reach=(4.5, 7.0, 8.5, 10.0, 11.0), down=(4.0, 6.5, 8.5, 10.5, 12.0)),
    "yacht": dict(name="Yacht, 30 to 45 ft", tack=40, gybe=150, up=(4.3, 6.4, 7.0, 7.2, 7.2), reach=(5.0, 7.8, 8.6, 9.2, 9.6), down=(4.0, 6.6, 7.9, 8.9, 9.8)),
}


def table(row, wind):
    """Speed at this wind, straight lines between the listed ones and down to nothing in a calm."""
    pts = [(0, 0.0)] + list(zip((5, 10, 15, 20, 25), row))
    for (a, x), (b, y) in zip(pts, pts[1:]):
        if wind <= b:
            return x + (y - x) * (wind - a) / (b - a)
    return row[-1]


def wind_at(rows, t):
    """(speed, direction) between two hourly values, turning the short way. None across a gap or off the end."""
    for a, b in zip(rows, rows[1:]):
        if a["t"] <= t <= b["t"]:
            if b["t"] - a["t"] > 3700 or None in (a.get("wind"), b.get("wind"), a.get("dir"), b.get("dir")):
                return None
            f = (t - a["t"]) / (b["t"] - a["t"])
            return a["wind"] + (b["wind"] - a["wind"]) * f, (a["dir"] + delta(a["dir"], b["dir"]) * f) % 360
    return None


def current_at(rows, t):
    """(knots, towards) from hourly [t, kn, dir]; averaged as a vector so a turning tide passes through slack."""
    for a, b in zip(rows, rows[1:]):
        if a[0] <= t <= b[0] and b[0] - a[0] <= 3700:
            f = (t - a[0]) / (b[0] - a[0])
            x, y = [(1 - f) * a[1] * g(math.radians(a[2])) + f * b[1] * g(math.radians(b[2])) for g in (math.cos, math.sin)]
            return math.hypot(x, y), math.degrees(math.atan2(y, x)) % 360
    return None


def kind(boat, bearing, twd):
    a = abs(delta(bearing, twd))
    if a < boat["tack"]:
        return "beat"
    if a > (boat["gybe"] or 150):
        return "run"
    return "reach"


def direct_speed(boat, angle, wind):
    """Boat speed pointing straight at the mark, for legs that can be laid."""
    up, reach, down = (table(boat[k], wind) for k in ("up", "reach", "down"))
    if angle <= 60:
        f = max(0, (angle - boat["tack"]) / (60 - boat["tack"]))
        return up + (reach - up) * f * 0.5
    if angle >= 150:
        return down
    return reach if angle <= 120 else reach + (down - reach) * (angle - 120) / 30


def along(speed, towards, bearing):
    """Split a velocity into (towards the mark, to the right of the line to it)."""
    r = math.radians(delta(bearing, towards))
    return speed * math.cos(r), speed * math.sin(r)


def straight(boat, rows, bearing, dist, t0, scale=1, tide=()):
    """Seconds to sail the leg, working up or down at best angles where it cannot be laid. None if the forecast runs out."""
    done, t = 0.0, t0
    while t - t0 < LEG_CAP:
        w = wind_at(rows, t)
        if not w:
            return None
        a, k = abs(delta(bearing, w[1])), kind(boat, bearing, w[1])
        # Two tacks: the net speed at the mark, once the sideways parts cancel, is speed x cos(tack) / cos(leg off the wind).
        if k == "beat":
            v = table(boat["up"], w[0]) * math.cos(math.radians(boat["tack"])) / math.cos(math.radians(a))
        elif k == "run" and boat["gybe"]:
            v = table(boat["down"], w[0]) * math.cos(math.radians(180 - boat["gybe"])) / math.cos(math.radians(180 - a))
        else:
            v = direct_speed(boat, a, w[0])
        c = current_at(tide, t)
        v = v * scale + (along(c[0], c[1], bearing)[0] if c else 0)
        d = v * STEP / 3600
        if d > 0 and done + d >= dist:
            return t - t0 + STEP * (dist - done) / d
        done += d
        t += STEP
    return None


def sides(boat, rows, bearing, dist, t0, scale=1, tide=(), last=LEG_CAP):
    """Seconds to the mark going right first and left first (looking at the mark), with one tack or gybe placed to land on it.
    None where the leg is not a beat or an angled run, one tack lays it, or the forecast runs out."""
    w = wind_at(rows, t0)
    k = w and kind(boat, bearing, w[1])
    if not w or k == "reach" or (k == "run" and not boat["gybe"]):
        return None
    ang, row = (boat["tack"], boat["up"]) if k == "beat" else (boat["gybe"], boat["down"])
    path = {1: [(0.0, 0.0)], -1: [(0.0, 0.0)]}  # running position on each tack: (towards the mark, to the right)
    for i in range(int(last / STEP)):
        w = wind_at(rows, t0 + i * STEP)
        if not w:
            break
        s, c = table(row, w[0]) * scale, current_at(tide, t0 + i * STEP)
        cx, cy = along(c[0], c[1], bearing) if c else (0, 0)
        got = [along(s, w[1] + h * ang, bearing) for h in (1, -1)]
        got.sort(key=lambda p: -p[1])  # the tack that moves right comes first
        for side, (x, y) in zip((1, -1), got):
            px, py = path[side][-1]
            path[side].append((px + (x + cx) * STEP / 3600, py + (y + cy) * STEP / 3600))

    def finish(first, n):
        """Turn after n steps, then sail until level with the mark: (seconds, distance to the right of it)."""
        A, B = path[first], path[-first]
        ox, oy = A[n][0] - B[n][0], A[n][1] - B[n][1]
        if A[n][0] >= dist:
            return None
        lo, hi = n, len(B) - 1
        if B[hi][0] + ox < dist:
            return None
        while hi - lo > 1:
            m = (lo + hi) // 2
            lo, hi = (lo, m) if B[m][0] + ox >= dist else (m, hi)
        x0, x1 = B[lo][0] + ox, B[hi][0] + ox
        f = (dist - x0) / (x1 - x0) if x1 > x0 else 0
        return (lo + f) * STEP, B[lo][1] + oy + f * (B[hi][1] - B[lo][1])

    out = []
    for first in (1, -1):
        lo, hi, a = 0, 0, finish(first, 0)
        if not a or a[1] * first >= 0:  # the other tack alone already lays or passes the mark
            return None
        hi = next((n for n in range(len(path[first]) - 1, 0, -1) if finish(first, n)), 0)
        b = finish(first, hi)
        if not b or b[1] * first <= 0:
            return None
        while hi - lo > 1:
            m = (lo + hi) // 2
            e = finish(first, m)
            if e is None or e[1] * first >= 0:
                hi, b = (m, e) if e else (m, b)
            else:
                lo, a = m, e
        f = -a[1] / (b[1] - a[1]) if b[1] != a[1] else 0
        out.append(a[0] + f * (b[0] - a[0]))
    return dict(right=out[0], left=out[1])


def split(boat, bearing, twd, k):
    """Share of the leg on starboard: on a beat or angled run, from the two headings that make up the course."""
    ang = boat["tack"] if k == "beat" else boat["gybe"]
    if not ang:
        return None
    s, p = along(1, twd - ang, bearing)[1], along(1, twd + ang, bearing)[1]  # sideways drift on each
    if s * p >= 0:
        return None
    return abs(p) / (abs(s) + abs(p))


def side_call(boat, blend, by_model, bearing, dist, t0, secs, scale, tide):
    """Which side the forecast shift favours, how much it is worth, and how many models say the same."""
    w = wind_at(blend, t0)
    if not w or w[0] < LIGHT_KT:
        return dict(side=None, why="light")
    last = min(LEG_CAP, secs * 3 + 600)
    mine = sides(boat, blend, bearing, dist, t0, scale, tide, last)
    if not mine:
        return dict(side=None, why="one tack")
    gain = mine["left"] - mine["right"]  # positive: right is quicker
    votes = [0, 0, 0]  # right, left, neither. A model whose wind makes this some other kind of leg is no support for either
    for rows in by_model.values():
        got = sides(boat, rows, bearing, dist, t0, scale, tide, last)
        g = got["left"] - got["right"] if got else 0
        if rows:
            votes[0 if g >= MIN_GAIN_S else 1 if g <= -MIN_GAIN_S else 2] += 1
    n, side = sum(votes), "right" if gain > 0 else "left"
    agree = votes[0 if gain > 0 else 1]
    share, part = agree / n if n else 0, abs(gain) / secs
    level = "clear" if part >= CLEAR and share >= 0.75 and n >= 3 else "lean" if part >= LEAN and abs(gain) >= MIN_GAIN_S and share >= 0.6 and n >= 3 else None
    # When the models are split, say so; when they all see little shift, say that instead.
    why = None if level else "split" if abs(gain) >= MIN_GAIN_S and part >= LEAN else "small"
    return dict(side=side if level else None, level=level, why=why, gain=round(abs(gain)), agree=agree, against=votes[1 if gain > 0 else 0], models=n)


def leg_facts(boat, blend, by_model, bearing, dist, t0, scale, tide):
    secs = straight(boat, blend, bearing, dist, t0, scale, tide)
    if secs is None:
        return None
    t1 = t0 + secs
    a, b, mid = wind_at(blend, t0), wind_at(blend, t1), wind_at(blend, (t0 + t1) / 2)
    if not a or not b or not mid:
        return None
    k = kind(boat, bearing, mid[1])
    c, cur = current_at(tide, (t0 + t1) / 2), None
    if c:
        x, y = along(c[0], c[1], bearing)
        cur = dict(kn=round(c[0], 2), towards=round(c[1]) % 360, along=round(x, 2), right=round(y, 2))
    off = delta(bearing, mid[1])
    sail = k in ("beat", "run") and split(boat, bearing, mid[1], k)
    out = dict(kind=k, bearing=round(bearing, 1) % 360, dist=round(dist, 3), t0=round(t0), t1=round(t1), wind0=a[0], wind1=b[0], dir0=a[1], dir1=b[1],
               shift=delta(a[1], b[1]), angle=abs(off), tack="starboard" if off > 0 else "port", starboard=sail if sail else None, current=cur, call=None)
    if k == "beat" or k == "run" and boat["gybe"]:
        out["call"] = side_call(boat, blend, by_model, bearing, dist, t0, secs, scale, tide)
    return out


def sail(boat, blend, by_model, legs, gun, scale, tide):
    """Every leg in turn, each starting when the last one ends. Stops where the forecast does."""
    out, t = [], gun
    for bearing, dist in legs:
        got = leg_facts(boat, blend, by_model, bearing, dist, t, scale, tide)
        if not got:
            break
        out.append(got)
        t = got["t1"]
    return out


def total(boat, blend, legs, gun, scale, tide):
    t = gun
    for bearing, dist in legs:
        s = straight(boat, blend, bearing, dist, t, scale, tide)
        if s is None:
            return None
        t += s
    return t - gun


def fit(boat, blend, legs, gun, want, tide):
    """How much faster or slower than the table the sailor's own race time says the boat is. None if no sane factor fits."""
    lo, hi = 0.3, 3.0
    slow, fast = total(boat, blend, legs, gun, lo, tide), total(boat, blend, legs, gun, hi, tide)
    if fast is None or fast > want or slow is not None and slow < want:
        return None
    for _ in range(14):
        m = (lo + hi) / 2
        s = total(boat, blend, legs, gun, m, tide)
        lo, hi = (m, hi) if s is None or s > want else (lo, m)
    return (lo + hi) / 2


def start_line(line, twd, metres=None):
    """The end closer to the wind. line = bearing from the committee boat to the pin, boat on the right looking upwind."""
    bias = delta(line + 90, twd)
    if abs(bias) > 40:  # no race committee sets this: the bearing is wrong, or the wind is
        return dict(status="odd", bias=round(bias))
    end = "even" if abs(bias) < 3 else "boat" if bias > 0 else "pin"
    return dict(status="ok", bias=round(bias), end=end, gain_m=round(metres * math.sin(math.radians(abs(bias)))) if metres and end != "even" else None)


def models_dir(by_model, t):
    """Direction in each model at one moment, for the spread at the gun."""
    got = {m: wind_at(rows, t) for m, rows in by_model.items()}
    return {m: round(w[1]) % 360 for m, w in got.items() if w}


def plan(boat, blend, by_model, legs, gun, line=None, line_m=None, mins=None, tide=(), relative=False):
    """The whole race. legs = [(bearing, nautical miles)]; relative bearings are turned from the wind at the gun."""
    w = wind_at(blend, gun)
    if not w:
        return None
    if relative:
        legs = [((b + w[1]) % 360, d) for b, d in legs]
    scale = fit(boat, blend, legs, gun, mins * 60, tide) if mins else 1
    fitted = scale is not None
    done = sail(boat, blend, by_model, legs, gun, scale or 1, tide)
    dirs = models_dir(by_model, gun)
    c = current_at(tide, gun)
    push = along(c[0], c[1], w[1])[0] if c else None  # positive carries the boat upwind, over the line
    return dict(legs=done, asked=len(legs), course=[[round(b, 1) % 360, d] for b, d in legs], wind=w[0], dir=w[1], dirs=dirs, mean_dir=vector_mean(list(dirs.values())),
                finish=done[-1]["t1"] if len(done) == len(legs) else None, scale=round(scale or 1, 2), fitted=fitted,
                square=round((w[1] - 90) % 360), line=start_line(line, w[1], line_m) if line is not None else None,
                current=dict(kn=round(c[0], 2), towards=round(c[1]) % 360, upwind=round(push, 2)) if c else None)
