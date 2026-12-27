"""Pure calculations. Times are UTC epoch seconds; directions are degrees true, FROM."""
import math
import re
from datetime import datetime, timedelta, timezone
from statistics import median

from .config import SYDNEY

KMH_PER_KT = 1.852
MS_PER_KT = 1852 / 3600
POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
START_HOURS = 24  # hours of equal treatment every model is given before its own record counts
FADE_KM = 3      # distance over which a station's say in the weights falls to about a third
LIGHT_KT = 5  # below this, direction is reported but shift claims are withheld


def delta(a, b):
    """Shortest signed turn a -> b in [-180, 180). Positive = clockwise = veering."""
    return (b - a + 180) % 360 - 180


def point(deg):
    return None if deg is None else POINTS[int((deg % 360) / 22.5 + 0.5) % 16]


def vector_mean(dirs, weights=None):
    """Mean direction, or None when empty or when the vectors cancel out."""
    pairs = [(d, 1 if weights is None else w) for d, w in zip(dirs, weights or dirs) if d is not None and w is not None]
    total = sum(w for _, w in pairs)
    if not pairs or total <= 0:
        return None
    x = sum(w * math.cos(math.radians(d)) for d, w in pairs) / total
    y = sum(w * math.sin(math.radians(d)) for d, w in pairs) / total
    if math.hypot(x, y) < 0.05:
        return None
    return math.degrees(math.atan2(y, x)) % 360


def dir_range(dirs):
    """Arc covering all directions as (from, to, width), clockwise, or None."""
    ds = sorted({d % 360 for d in dirs if d is not None})
    if not ds:
        return None
    if len(ds) == 1:
        return ds[0], ds[0], 0
    gaps = [((ds[(i + 1) % len(ds)] - d) % 360, i) for i, d in enumerate(ds)]
    gap, i = max(gaps)
    return ds[(i + 1) % len(ds)], ds[i], 360 - gap


def nearest(samples, t, tol):
    best = min(samples, key=lambda s: abs(s["t"] - t), default=None)
    return best if best and abs(best["t"] - t) <= tol else None


TOLERANCE = {10: 300, 30: 600, 60: 900}


def change(samples, minutes):
    """Compare the latest sample with one near `minutes` earlier. Never bridges a gap."""
    ss = sorted((s for s in samples if s.get("wind") is not None), key=lambda s: s["t"])
    out = dict(minutes=minutes, ok=False)
    if not ss:
        return dict(out, reason="no samples")
    last = ss[-1]
    then = nearest(ss[:-1], last["t"] - minutes * 60, TOLERANCE[minutes])
    if not then:
        return dict(out, reason="no sample near %d min earlier" % minutes)
    window = [s for s in ss if then["t"] <= s["t"] <= last["t"]]
    out.update(ok=True, elapsed_min=round((last["t"] - then["t"]) / 60), n=len(window),
               wind=last["wind"] - then["wind"],
               gust=None if last.get("gust") is None or then.get("gust") is None else last["gust"] - then["gust"],
               shift=None, turn=None, range=None)
    if last.get("dir") is not None and then.get("dir") is not None:
        if min(last["wind"], then["wind"]) >= LIGHT_KT:
            d = round(delta(then["dir"], last["dir"]))
            out["shift"] = d
            out["turn"] = "steady" if abs(d) < 10 else ("veering" if d > 0 else "backing")
        r = dir_range([s.get("dir") for s in window])
        out["range"] = round(r[2]) if r else None
    out["speed_trend"] = "steady" if abs(out["wind"]) < 2 else ("building" if out["wind"] > 0 else "easing")
    return out


def to_utc(date_s, time_s, tz=SYDNEY):
    """Local wall time -> UTC epoch. Rejects times skipped when daylight saving starts."""
    local = datetime.strptime(date_s + " " + time_s, "%Y-%m-%d %H:%M").replace(tzinfo=tz)
    utc = local.astimezone(timezone.utc)
    if utc.astimezone(tz).replace(tzinfo=None) != local.replace(tzinfo=None):
        raise ValueError("%s %s does not exist here (daylight saving starts)" % (date_s, time_s))
    return int(utc.timestamp())


def local(t, tz=SYDNEY):
    return datetime.fromtimestamp(t, tz)


def overlaps(t, start, end):
    """Whether a figure for the hour before t (gust, rain chance) belongs to a window. Models step on whole UTC hours, so
    the first step after the window still covers its end; a half-hour between steps after the end would leak in later weather."""
    return start < t < end + 3600 if t % 3600 == 0 else start < t <= end


def session(rows, start, end):
    """Summarise one model over [start, end]. rows are half-hourly (or hourly) dicts sorted by t."""
    inside = [r for r in rows if start <= r["t"] <= end and r.get("wind") is not None]
    gusty = [r["gust"] for r in rows if overlaps(r["t"], start, end) and r.get("gust") is not None]
    if not inside:
        return None
    winds = [r["wind"] for r in inside]
    dirs = [r for r in inside if r.get("dir") is not None]
    out = dict(n=len(inside), wind_min=min(winds), wind_max=max(winds), gust_max=max(gusty) if gusty else None,
               dir_mean=vector_mean([r["dir"] for r in dirs], [r["wind"] for r in dirs]) if dirs else None,
               dir_from=None, dir_to=None, dir_width=None, net_shift=None, max_step=None, max_step_t=None)
    if dirs:
        out["dir_from"], out["dir_to"], out["dir_width"] = dir_range([r["dir"] for r in dirs])
    if len(dirs) > 1:
        out["net_shift"] = delta(dirs[0]["dir"], dirs[-1]["dir"])
        by_t = {r["t"]: r["dir"] for r in dirs}
        steps = [(delta(by_t[t - 3600], d), t) for t, d in by_t.items() if t - 3600 in by_t]
        if steps:
            out["max_step"], out["max_step_t"] = max(steps, key=lambda s: abs(s[0]))
    pops = [r["pop"] for r in rows if overlaps(r["t"], start, end) and r.get("pop") is not None]
    out["pop_max"] = max(pops) if pops else None
    ps = [r["pres"] for r in inside if r.get("pres") is not None]
    out["pres_change"] = round(ps[-1] - ps[0], 1) if len(ps) > 1 else None
    return out


def agreement(by_model, start, end):
    """Spread between models at identical valid times. Reports a real count, never a confidence score."""
    times = {}
    for model, rows in by_model.items():
        for r in rows:
            if start <= r["t"] <= end and r.get("wind") is not None:
                times.setdefault(r["t"], []).append(r)
    full = {t: rs for t, rs in times.items() if len(rs) > 1}
    if not full:
        return None
    spread_t = max(full, key=lambda t: max(r["wind"] for r in full[t]) - min(r["wind"] for r in full[t]))
    arcs = [(dir_range([r.get("dir") for r in rs]) or (0, 0, 0))[2] for rs in full.values()]
    ws = [r["wind"] for r in full[spread_t]]
    return dict(models=min(len(rs) for rs in full.values()), hours=len(full), speed_spread=max(ws) - min(ws),
                speed_t=spread_t, dir_spread=max(arcs))


def blend(by_model, least=3, weights=None):
    """The models averaged time by time, each counted by its weight (equal if none), with the wind range.
    Times with fewer than `least` models are left out, never filled, and so is any value fewer than `least` supply."""
    times = {}
    for m, rows in by_model.items():
        for r in rows:
            if r.get("wind") is not None:
                times.setdefault(r["t"], []).append((weights[m] if weights else 1, r))
    mean = lambda have: sum(w * x for w, x in have) / sum(w for w, _ in have)
    out = []
    for t, rs in sorted(times.items()):
        if len(rs) < least:
            continue
        ws, ds = [r["wind"] for _, r in rs], [(w, r) for w, r in rs if r.get("dir") is not None]
        mid = {}
        for k in ("gust", "pop", "rain", "pres", "temp", "uv", "vis"):
            have = [(w, r[k]) for w, r in rs if r.get(k) is not None]
            mid[k] = mean(have) if len(have) >= least else None
        out.append(dict(mid, t=t, n=len(rs), wind=mean([(w, r["wind"]) for w, r in rs]),
                        dir=vector_mean([r["dir"] for _, r in ds], [w * r["wind"] for w, r in ds]) if ds else None, lo=min(ws), hi=max(ws)))
    return out


def swing(rows, within=3 * 3600, least=30):
    """Biggest direction change inside `within` seconds, from hours with enough wind to trust. None if under `least` degrees."""
    ok = [r for r in rows if r.get("dir") is not None and r["wind"] >= LIGHT_KT]
    best = None
    for i, a in enumerate(ok):
        for b in ok[i + 1:]:
            if b["t"] - a["t"] > within:
                break
            d = delta(a["dir"], b["dir"])
            # Ties go to the shorter, earlier change, so the time given is when the shift really happens.
            if abs(d) >= least and (best is None or abs(d) > abs(best["deg"]) + 2):
                best = dict(t0=a["t"], t1=b["t"], deg=d, from_dir=a["dir"], to_dir=b["dir"])
    return best


def window_facts(blended, by_model, start, end):
    """What the blend does across a window, how far apart the models are, and who stands out."""
    rows = [r for r in blended if start <= r["t"] <= end]
    if not rows:
        return None
    peak = max(rows, key=lambda r: r["wind"])
    out = dict(first=rows[0]["wind"], last=rows[-1]["wind"], peak=peak["wind"], peak_t=peak["t"], lo=min(r["lo"] for r in rows),
               hi=max(r["hi"] for r in rows), gap=median(r["hi"] - r["lo"] for r in rows), models=min(r["n"] for r in rows), apart=[])
    for m, rs in by_model.items():
        own = {r["t"]: r["wind"] for r in rs if r.get("wind") is not None}
        others = {k: v for k, v in by_model.items() if k != m}
        rest = {}
        for r in (r for v in others.values() for r in v):
            if r.get("wind") is not None and r["t"] in own and start <= r["t"] <= end:
                rest.setdefault(r["t"], []).append(r["wind"])
        diffs = [own[t] - median(ws) for t, ws in rest.items() if len(ws) >= 2]
        if diffs and abs(median(diffs)) >= 4:
            out["apart"].append(dict(model=m, diff=median(diffs)))
    return out


def top_knots(text):
    """Strongest wind named in a BOM sentence such as "15 to 20 knots ... 20 to 30 knots", or None."""
    found = [int(b or a) for a, b in re.findall(r"(\d+)(?:\s*(?:to|-|/)\s*(\d+))?\s*knots", text or "", re.I)]
    return max(found) if found else None


def moved(old, new, start, end):
    """Average change in the blend between two issues, over hours both cover. None without at least two."""
    before = {r["t"]: r for r in old}
    pairs = [(before[r["t"]], r) for r in new if start <= r["t"] <= end and r["t"] in before]
    if len(pairs) < 2:
        return None
    a, b = (vector_mean([p[i]["dir"] for p in pairs], [p[i]["wind"] for p in pairs]) for i in (0, 1))
    return dict(wind=sum(n["wind"] - o["wind"] for o, n in pairs) / len(pairs), turn=delta(a, b) if None not in (a, b) else None)


def afternoons(rows, tz, now, first=12, last=18):
    """One line per local day from blend() rows, noon to 6 pm, for days whose whole afternoon is covered and not over."""
    days = {}
    for r in rows:
        d = local(r["t"], tz)
        if first * 60 <= d.hour * 60 + d.minute <= last * 60:
            days.setdefault(d.strftime("%Y-%m-%d"), []).append(r)
    out = []
    for date, rs in sorted(days.items()):
        a, b = (local(rs[i]["t"], tz) for i in (0, -1))
        whole = a.hour == first and b.hour * 60 + b.minute >= last * 60 - 30 and all(y["t"] - x["t"] <= 3600 for x, y in zip(rs, rs[1:]))
        if not whole or rs[-1]["t"] <= now:
            continue
        ds = [r for r in rs if r["dir"] is not None]
        out.append(dict(date=date, t=rs[0]["t"], wind_min=min(r["wind"] for r in rs), wind_max=max(r["wind"] for r in rs),
                        lo=min(r["lo"] for r in rs), hi=max(r["hi"] for r in rs), models=min(r["n"] for r in rs),
                        spread=median(r["hi"] - r["lo"] for r in rs),
                        dir=vector_mean([r["dir"] for r in ds], [r["wind"] for r in ds]) if ds else None))
    return out


def day_bins(samples, day_start, h0, h1, step=1800):
    """Share of half-hour bins between local hours h0 and h1 holding at least one sample."""
    a, b = day_start + h0 * 3600, day_start + h1 * 3600
    got = {int((s["t"] - a) // step) for s in samples if a <= s["t"] < b and s.get("wind") is not None}
    return len(got) / max(1, (b - a) / step)


def in_sector(d, lo, hi):
    return d is not None and (d - lo) % 360 <= (hi - lo) % 360


def onset(samples, day_start, now, lo=20, hi=80, min_kt=8, persist_min=60, coverage=0.7, h0=8, h1=20):
    """First observed, sustained transition into the chosen sector on one local day."""
    a, b = day_start + h0 * 3600, day_start + h1 * 3600
    ss = sorted((s for s in samples if a <= s["t"] < b and s.get("wind") is not None), key=lambda s: s["t"])
    cov = day_bins(ss, day_start, h0, h1)
    out = dict(coverage=round(cov, 2), onset=None)
    hit = lambda s: s["wind"] >= min_kt and in_sector(s.get("dir"), lo, hi)
    if now < b:
        out["status"] = "in progress"
    elif cov < coverage:
        out["status"] = "insufficient data"
    else:
        out["status"] = "no onset"
    if out["status"] == "insufficient data":
        return out
    for i, s in enumerate(ss):
        if not hit(s):
            continue
        run = [s]
        for nxt in ss[i + 1:]:
            if nxt["t"] - run[-1]["t"] > 2700 or not hit(nxt):
                break
            run.append(nxt)
            if nxt["t"] - s["t"] >= persist_min * 60:
                if i == 0:
                    out["status"] = "already in sector"
                else:
                    out["onset"] = s["t"]
                    if out["status"] != "in progress":
                        out["status"] = "onset"
                return out
    return out


def onset_summary(days, tz=SYDNEY):
    """Median and range, only when at least five adequately sampled days showed an onset."""
    done = [d for d in days if d["status"] in ("onset", "no onset", "already in sector")]
    mins = [local(d["onset"], tz).hour * 60 + local(d["onset"], tz).minute for d in days if d["status"] == "onset"]
    out = dict(adequate=len(done), total=len(days), onsets=len(mins), median=None, range=None)
    if len(mins) >= 5:
        out.update(median=median(mins), range=[min(mins), max(mins)])
    return out


def km(a, b):
    """Distance between two dicts holding lat and lon. Flat-earth, good to well under 1% at these ranges."""
    y, x = math.radians(b["lat"] - a["lat"]), math.radians(b["lon"] - a["lon"]) * math.cos(math.radians((a["lat"] + b["lat"]) / 2))
    return math.hypot(x, y) * 6371


def say(dist, hours):
    """How much a station's record counts at a place this many km away."""
    return math.exp(-dist / FADE_KM) * min(hours, 336)


def weights(scores, models):
    """Share of the blend for each model, adding to 1. scores: one dict(km, errors={model: (mean abs error, hours)}) per station.
    Tested on 90 stations: local scores cut the error by about a tenth beside the station and by almost nothing past 12 km,
    so a station's say fades with distance and every model starts from the same error."""
    pooled = [e for s in scores for e, n in s["errors"].values() if n]
    if not pooled:
        return {m: 1 / len(models) for m in models}
    prior, out = sum(pooled) / len(pooled), {}
    for m in models:
        num, den = START_HOURS * prior, START_HOURS
        for s in scores:
            e, n = s["errors"].get(m, (0, 0))
            if n:
                num, den = num + say(s["km"], n) * e, den + say(s["km"], n)
        out[m] = max(num / den, 0.5) ** -4
    total = sum(out.values())
    return {m: w / total for m, w in out.items()}


def score(pairs):
    """Forecast rows against readings [(forecast, reading)]: mean speed error, whether it runs strong or light, and direction error."""
    if not pairs:
        return None
    d = [f["wind"] - o["wind"] for f, o in pairs]
    turn = [abs(delta(f["dir"], o["dir"])) for f, o in pairs if None not in (f["dir"], o["dir"]) and o["wind"] >= LIGHT_KT]
    return dict(n=len(d), wind=sum(map(abs, d)) / len(d), bias=sum(d) / len(d), dir=sum(turn) / len(turn) if turn else None)


def tide_state(events, now):
    """Bracket now between official extrema. Phase is only claimed when both sides are known."""
    prev = next((e for e in reversed(events) if e["t"] <= now), None)
    nxt = [e for e in events if e["t"] > now]
    phase = None
    if prev and nxt and nxt[0]["t"] - prev["t"] < 10 * 3600 and prev["type"] != nxt[0]["type"]:
        phase = "rising" if nxt[0]["type"] == "high" else "falling"
    return dict(prev=prev, next_high=next((e for e in nxt if e["type"] == "high"), None),
                next_low=next((e for e in nxt if e["type"] == "low"), None), phase=phase)


def classify_tides(raw):
    """[(t, h)] -> events with type, rejecting any sequence that does not alternate."""
    out = []
    for i, (t, h) in enumerate(raw):
        around = [raw[j][1] for j in (i - 1, i + 1) if 0 <= j < len(raw)]
        if all(h > x for x in around):
            kind = "high"
        elif all(h < x for x in around):
            kind = "low"
        else:
            raise ValueError("not an extremum at %s" % local(t))
        if out and (out[-1]["type"] == kind or not 3 * 3600 < t - out[-1]["t"] < 10 * 3600):
            raise ValueError("implausible tide sequence at %s" % local(t))
        out.append(dict(t=t, h=h, type=kind))
    return out


def day_start(t, tz=SYDNEY):
    d = local(t, tz)
    return int(d.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())


def next_day(t0, tz=SYDNEY):
    d = local(t0, tz) + timedelta(days=1)
    return int(d.replace(hour=0, minute=0).timestamp())


def extrema(curve, least=0.1):
    """Highs and lows of a modelled hourly sea-level curve [(t, h)]. Wiggles smaller than `least` metres are dropped."""
    out = []
    for (_, a), (t, b), (_, c) in zip(curve, curve[1:], curve[2:]):
        if (b > a and b >= c) or (b < a and b <= c):
            bend = a - 2 * b + c
            x = 0.5 * (a - c) / bend if bend else 0
            out.append((b, dict(t=int(t + x * 3600), h=round(b - 0.25 * (a - c) * x, 2), type="high" if b > a else "low")))
    while len(out) > 1:
        i = min(range(len(out) - 1), key=lambda i: abs(out[i][0] - out[i + 1][0]))
        if abs(out[i][0] - out[i + 1][0]) >= least:
            break
        del out[i:i + 2]
    return [e for _, e in out]
