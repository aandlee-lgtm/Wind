"""Check every live source for one club. Exit code 1 if any fails.  python3 -m tools.verify_live [club-id]"""
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from hrw import calc, config
from hrw.sources import bom, openmeteo, tides


V = config.venue(config.venue_id(sys.argv[1] if len(sys.argv) > 1 else config.DEFAULT_CLUB))


def at(t, fmt="%a %H:%M"):
    return calc.local(t, V["zone"]).strftime(fmt)


def observations(now):
    name = config.BOM_OBS.format(V["state"])
    rows, _ = bom.parse_obs(bom.fetch([name])[name], now, V["stations"])
    seen = {r["station"]: r for r in rows}
    late = [V["stations"][s]["name"] for s in V["stations"] if s not in seen or now - seen[s]["t"] > config.OBS_STALE_S]
    assert V["areas"][V["area"]]["station"] in seen and len(late) < len(V["stations"]), "missing or late: %s" % late
    return "; ".join("%s %s kt %s at %s" % (V["stations"][s]["name"], r["wind"], calc.point(r["dir"]), at(r["t"], "%H:%M")) for s, r in seen.items()) + (". Late: %s" % late if late else "")


def history(now):
    name = config.BOM_HISTORY.format(V["state"])
    rows = bom.parse_history(bom.fetch([name])[name], now, V["stations"])
    return "%d readings from %d stations" % (len(rows), len({r["station"] for r in rows}))


def warnings(now):
    files = bom.fetch([], lambda n: bom.is_warning_file(n, V["state"]), expect=config.BOM_OBS.format(V["state"]))
    live = bom.active(bom.relevant([w for n, x in files.items() for w in bom.parse_warning(n, x)], V), now)
    return "%d state products read, %d relevant: %s" % (len(files), len(live), "; ".join(w["title"] for w in live) or "none")


def written(now):
    out = []
    for z in filter(None, (V["enclosed"], V["coastal"])):
        name = config.ZONES[z]["product"] + ".xml"
        f = bom.parse_forecast(bom.fetch([name])[name], z)
        assert f["periods"][0]["winds"]
        out.append("%s issued %s, %d periods" % (f["area"], at(f["issued"]), len(f["periods"])))
    return "; ".join(out) or "no marine zone here"


def models(now):
    got, _ = openmeteo.parse_forecast(openmeteo.fetch_forecast([V["areas"][V["area"]]], V["cell"])[0])
    assert set(got) == set(config.MODELS), "missing %s" % (set(config.MODELS) - set(got))
    run = openmeteo.runs(now)
    return "; ".join("%s %d h, run %s" % (config.MODELS[m]["name"], len(r), at(run[m]) if run[m] else "not published") for m, r in got.items())


def skill(now):
    near = {s: x for s, x in V["stations"].items() if x["height_m"] < config.SKILL_MAX_HEIGHT_M} or V["stations"]
    got = openmeteo.fetch_past(list(near.values()), V["cell"], 3)
    assert all(set(g) == set(config.MODELS) for g in got), "a model has no past forecasts"
    return "past forecasts from %d models at %d stations" % (len(got[0]), len(got))


def marine(now):
    if not V["marine"]:
        return "inland, none expected"
    d = openmeteo.fetch_marine(V["marine"], V["sea_level"])
    return "%d hours of waves, %d of sea level" % (len(d["rows"]), len(d["sea"]))


def tide(now):
    if not V["tides"]:
        ev = [e for e in calc.extrema(openmeteo.fetch_marine(V["marine"], True)["sea"]) if e["t"] > now] if V["marine"] else []
        return "ocean model: " + (", ".join("%s %s %.2f m" % (e["type"], at(e["t"]), e["h"]) for e in ev[:4]) or "none here")
    st = calc.tide_state(tides.load()["events"], now)
    assert st["next_high"] and st["next_low"], "import a current tide table"
    return "next high %s %.2f m" % (at(st["next_high"]["t"]), st["next_high"]["h"])


def main():
    now, bad = int(time.time()), 0
    checks = [observations, history, warnings, written, models, skill, marine, tide]
    with ThreadPoolExecutor(3) as ex:
        for fn, job in [(fn, ex.submit(fn, now)) for fn in checks]:
            try:
                print("PASS  %-13s %s" % (fn.__name__, job.result()))
            except Exception as e:
                bad += 1
                print("FAIL  %-13s %s: %s" % (fn.__name__, type(e).__name__, e))
    sys.exit(bool(bad))


if __name__ == "__main__":
    main()
