"""Check every live source from this machine. Exit code 1 if any fails.  python3 -m tools.verify_live"""
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from hrw import calc, config
from hrw.sources import bom, openmeteo, tides


def observations(now):
    rows, issued = bom.parse_obs(bom.fetch([config.BOM_OBS])[config.BOM_OBS], now)
    seen = {r["station"]: r for r in rows}
    missing = set(config.STATIONS) - set(seen)
    late = [config.STATIONS[s]["name"] for s, r in seen.items() if now - r["t"] > config.OBS_STALE_S]
    assert not missing and not late, "missing %s, late %s" % (missing, late)
    return "; ".join("%s %d kt %s at %s" % (config.STATIONS[s]["name"], r["wind"], calc.point(r["dir"]), calc.local(r["t"]).strftime("%H:%M")) for s, r in seen.items())


def history(now):
    rows = bom.parse_history(bom.fetch([config.BOM_HISTORY])[config.BOM_HISTORY], now)
    return "%d readings from %d stations" % (len(rows), len({r["station"] for r in rows}))


def warnings(now):
    files = bom.fetch([], bom.is_warning_file)
    live = bom.active([w for n, x in files.items() for w in bom.parse_warning(n, x)], now)
    return "%d products read, %d relevant: %s" % (len(files), len(live), "; ".join(w["title"] for w in live) or "none")


def written(now):
    f = bom.fetch([config.BOM_ENCLOSED, config.BOM_COASTAL])
    e, c = bom.parse_forecast(f[config.BOM_ENCLOSED], "NSW_MW009"), bom.parse_forecast(f[config.BOM_COASTAL], "NSW_MW004")
    assert e["periods"][0]["winds"] and c["periods"][0]["winds"]
    return "issued %s, %d and %d periods" % (calc.local(e["issued"]).strftime("%a %H:%M"), len(e["periods"]), len(c["periods"]))


def models(now):
    got, _ = openmeteo.parse_forecast(openmeteo.fetch_forecast([config.AREAS["central"]])[0])
    assert set(got) == set(config.MODELS), "missing %s" % (set(config.MODELS) - set(got))
    run = openmeteo.runs(now)
    return "; ".join("%s %d h, run %s" % (config.MODELS[m]["name"], len(r), calc.local(run[m]).strftime("%a %H:%M") if run[m] else "not published") for m, r in got.items())


def marine(now):
    return "%d hours of waves" % len(openmeteo.fetch_marine()["rows"])


def tide(now):
    st = calc.tide_state(tides.load()["events"], now)
    assert st["next_high"] and st["next_low"], "import a current tide table"
    return "next high %s %.2f m" % (calc.local(st["next_high"]["t"]).strftime("%a %H:%M"), st["next_high"]["h"])


def main():
    now, bad = int(time.time()), 0
    checks = [observations, history, warnings, written, models, marine, tide]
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
