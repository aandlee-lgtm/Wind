"""Fixed, reviewed configuration. Every upstream endpoint used by the app is listed here."""
import functools
import json
import os
import re
from pathlib import Path
from zoneinfo import ZoneInfo

SYDNEY = ZoneInfo("Australia/Sydney")
ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
DATA = Path(os.environ.get("HRW_DATA_DIR", ROOT / "data"))
HOST = os.environ.get("HRW_HOST", "127.0.0.1")
PORT = int(os.environ.get("HRW_PORT", "8787"))
PASSWORD = os.environ.get("HRW_PASSWORD", "")
PUBLIC_LICENSED = os.environ.get("HRW_PUBLIC_DATA_LICENSED", "") == "yes"
USER_AGENT = "harbour-race-weather/0.1"

BOM_FTP_HOST = "ftp.bom.gov.au"
BOM_FTP_DIR = "/anon/gen/fwo"
BOM_STATES = {"N": "nsw", "V": "vic", "Q": "qld", "S": "sa", "W": "wa", "T": "tas", "D": "nt"}
BOM_OBS = "ID{}60920.xml"      # one file per state, latest reading at every station
BOM_HISTORY = "ID{}60910.tgz"  # one archive per state, last 72 hours
OM_FORECAST = "https://api.open-meteo.com/v1/forecast"
OM_PAST = "https://previous-runs-api.open-meteo.com/v1/forecast"  # what each model said a day before
OM_MARINE = "https://marine-api.open-meteo.com/v1/marine"
OM_META = "https://api.open-meteo.com/data/{}/static/meta.json"

# Sydney Harbour is set up by hand. Every other club comes from clubs.json, built by tools/build_clubs.py.
# height_m is the published station height, not an adjusted anemometer height.
STATIONS = {
    "94769": dict(name="Fort Denison", short="Fort Denison", lat=-33.8551, lon=151.2254, height_m=5, area="central", bom_id="066022"),
    "95766": dict(name="Wedding Cake West", short="Wedding Cake W", lat=-33.8405, lon=151.2643, height_m=6, area="eastern", bom_id="066196"),
    "95768": dict(name="North Head", short="North Head", lat=-33.8152, lon=151.2986, height_m=90, area="heads", bom_id="066197"),
    "95756": dict(name="Kurnell", short="Kurnell", lat=-34.0039, lon=151.2111, height_m=4, area=None, bom_id="066043"),
    "94768": dict(name="Observatory Hill", short="Observatory Hill", lat=-33.8593, lon=151.2048, height_m=43, area=None, bom_id="066214"),
}
OBS_STALE_S = 30 * 60

AREAS = {
    "inner": dict(name="Inner Harbour", lat=-33.8500, lon=151.1900, station="94769", station_in_area=False),
    "central": dict(name="Central Harbour", lat=-33.8551, lon=151.2254, station="94769", station_in_area=True),
    "eastern": dict(name="Eastern Harbour", lat=-33.8405, lon=151.2643, station="95766", station_in_area=True),
    "heads": dict(name="Sydney Heads", lat=-33.8152, lon=151.2986, station="95768", station_in_area=True, waves=True, official="coastal"),
}
# Distinct national-centre models, chosen by scoring candidates against BOM stations (docs/SOURCES.md).
# meta = Open-Meteo run-metadata id. km = grid spacing.
MODELS = {
    "ecmwf_ifs": dict(name="ECMWF IFS", meta="ecmwf_ifs", km=9),
    "gfs_global": dict(name="NOAA GFS", meta="ncep_gfs013", km=13),
    "icon_global": dict(name="DWD ICON", meta="dwd_icon_global_native", km=13),
    "ukmo_global_deterministic_10km": dict(name="UK Met Office", meta="ukmo_global_deterministic_10km", km=10),
    "gem_global": dict(name="Canada GEM", meta=None, km=15),  # its published run time is months old, so it is not shown
    "meteofrance_arpege_world": dict(name="ARPEGE", meta="meteofrance_arpege_world025", km=25),
    "ecmwf_aifs025_single": dict(name="ECMWF AI", meta="ecmwf_aifs025_single", km=28),
}
DEFAULT_MODEL = "ecmwf_ifs"
RENAMED_MODELS = {"ecmwf_ifs025": "ecmwf_ifs", "middle": "blend"}  # phones may still hold the old choice
MIN_BLEND = 3  # fewest models that can be blended
FC_VARS = ["wind_speed_10m", "wind_gusts_10m", "wind_direction_10m", "precipitation_probability",
           "precipitation", "pressure_msl", "temperature_2m", "uv_index", "visibility"]
# Asked for at half past too. Rain is a total and UV an average over the hour, so those keep the hour's figure.
HALF_VARS = [v for v in FC_VARS if v not in ("precipitation", "uv_index")]
OFFSHORE = dict(lat=-33.85, lon=151.40, name="Offshore, east of Sydney Heads")
CUSTOM_BOX = dict(lat=(-34.10, -33.60), lon=(151.00, 151.50))

# Seconds between polls and age at which the feed itself counts as stale. scope: one job per state, or per venue.
SCHEDULE = {
    "bom_obs": dict(name="BOM observations", scope="state", every=300, stale=1800),
    "bom_warnings": dict(name="BOM warnings", scope="state", every=300, stale=1800),
    "bom_forecast": dict(name="BOM written marine forecast", scope="state", every=900, stale=7200),
    "models": dict(name="Open-Meteo weather models", scope="venue", every=1800, stale=7200),
    "skill": dict(name="Open-Meteo past forecasts, for accuracy", scope="venue", every=21600, stale=172800),
    "marine": dict(name="Open-Meteo waves, sea level and current", scope="venue", every=3600, stale=14400),
    "bom_history": dict(name="BOM 72-hour archive", scope="state", every=43200, stale=172800),
}
CURRENT_MAX_KM = 9  # the current model's cells are about 8 km, so a farther point is other water
SKILL_DAYS = 14      # readings and day-old forecasts compared to score each model
SKILL_MAX_HEIGHT_M = 60
MAX_VENUES = 12            # clubs collected at once; the least recently opened is dropped first
VENUE_IDLE_S = 14 * 86400  # a club nobody opens for this long stops being collected
NSW_TIDE_PAGE = ("https://www.nsw.gov.au/driving-boating-and-transport/boating-and-marine/using-waterways-boating-and-"
                 "transport-information/conditions-weather-and-tides/nsw-tide-tables")
SYDNEY_LINKS = [
    ("BOM warnings NSW", "https://www.bom.gov.au/nsw/warnings/"),
    ("BOM Sydney enclosed waters forecast", "https://www.bom.gov.au/marine/lite/forecast/sydney-closed-waters.shtml"),
    ("BOM Sydney coast forecast", "https://www.bom.gov.au/nsw/forecasts/sydneycoast.shtml"),
    ("BOM Sydney radar", "https://www.bom.gov.au/products/IDR713.loop.shtml"),
    ("Port Authority wave, wind, tide, current", "https://wavewindtide.portauthoritynsw.com.au/"),
    ("NSW tide tables", NSW_TIDE_PAGE),
    ("NSW marine notices", "https://www.nsw.gov.au/driving-boating-and-transport/boating-and-marine/using-waterways-boating-and-transport-information/restrictions-and-closures-on-nsw-waterways/marine-notices/current-notices"),
]


_DATA = json.loads((Path(__file__).parent / "clubs.json").read_text(encoding="utf-8"))
CLUB_SOURCE, CLUBS, ZONES = _DATA["source"], _DATA["clubs"], _DATA["zones"]
DEFAULT_CLUB = "RSYS"
# Zones BOM sometimes warns for as a pair.
ZONE_GROUPS = {"VIC_MW005": "VIC_MW008", "VIC_MW006": "VIC_MW008", "WA_MW015": "WA_MW017", "WA_MW016": "WA_MW017"}
# Usual sea-breeze sector where it is well known. Elsewhere the user sets it.
SEA_BREEZE = {"SA_MW011": (200, 270)}
TIDE_PAGE = "https://www.bom.gov.au/australia/tides/"


def short(cid):
    """RSYS, BSYC and so on, from the club's initials."""
    if cid.isupper():
        return cid
    words = [w for w in re.findall(r"[A-Za-z0-9]+", CLUBS[cid]["name"]) if w.lower() not in ("and", "of", "the", "at", "inc")]
    return "".join(w if w[0].isdigit() else w[0].upper() for w in words)[:7]


def venue_id(cid):
    c = CLUBS[cid]
    harbour = c["local"] == "NSW_MW009" and -33.90 <= c["lat"] <= -33.78 and 151.13 <= c["lon"] <= 151.31
    return "sydney" if harbour else cid


@functools.lru_cache(maxsize=None)
def venue(vid):
    """Everything the collector and screens need for one place."""
    site = "https://www.bom.gov.au/"
    if vid == "sydney":
        return dict(id=vid, name="Sydney Harbour", waters="Sydney waters", state="N", zone=SYDNEY, city="Sydney", stations=STATIONS, areas=AREAS, area="central",
                    enclosed="NSW_MW009", coastal="NSW_MW004", weather="94768", box=CUSTOM_BOX, cell="land", tides=True, marine=OFFSHORE, sea_level=False,
                    marine_note="East of the Heads. Not harbour chop.", hidden=["94768"], sector=(20, 80),
                    relevant={"NSW_MW009": "Local waters", "NSW_MW004": "Coastal", "NSW_PW005": "District", "NSW_FA001": "Statewide"}, words=["Sydney", "Metropolitan"],
                    warn_url=site + "nsw/warnings/", obs_url=site + "nsw/observations/sydney.shtml", links=SYDNEY_LINKS,
                    marine_url=site + "marine/lite/forecast/sydney-closed-waters.shtml")
    c = CLUBS[vid]
    state, main = BOM_STATES[c["state"]], c["local"] or c["coast"]
    stations = {}
    for i in c["stations"]:
        s = _DATA["stations"][i]
        stations[i] = dict(s, short=re.sub(r"\s*\(.*?\)", "", s["name"]) or s["name"], area=None)
    relevant = {c["district"]: "District", main[:main.index("_")] + "_FA001" if main else c["district"][:c["district"].index("_")] + "_FA001": "Statewide"}
    if c["coast"]:
        relevant[c["coast"]] = "Coastal"
    if c["local"]:
        relevant[c["local"]] = "Local waters"
        if c["local"] in ZONE_GROUPS:
            relevant[ZONE_GROUPS[c["local"]]] = "Local waters"
    names = [ZONES[z]["name"].split(":")[0] for z in (c["local"], c["coast"]) if z]
    here = dict(name="Off the club" if main else "At the club", lat=c["lat"], lon=c["lon"], station=c["stations"][0], station_in_area=c["near_km"] <= 5,
                waves=bool(main), official="enclosed" if c["local"] else "coastal")
    links = [("BOM warnings, " + state.upper(), site + state + "/warnings/"), ("BOM observations, " + state.upper(), site + state + "/observations/"),
             ("BOM marine forecasts", site + "marine/"), ("BOM radar", site + "australia/radar/"), ("BOM tide predictions", TIDE_PAGE)]
    return dict(id=vid, name=c["name"], waters=names[0] if names else c["district_name"], state=c["state"], zone=ZoneInfo(c["tz"]), city=c["tz"].split("/")[1],
                stations=stations, areas={vid: here}, area=vid, enclosed=c["local"], coastal=c["coast"], weather=c["weather"],
                box=dict(lat=(round(c["lat"] - 0.35, 2), round(c["lat"] + 0.35, 2)), lon=(round(c["lon"] - 0.35, 2), round(c["lon"] + 0.35, 2))),
                cell="sea" if main else "nearest", tides=False, sea_level=True, marine=dict(lat=c["lat"], lon=c["lon"], name="Near the club") if main else None,
                marine_note="Nearest model sea cell to the club. Local chop and shelter are not resolved.", hidden=[], sector=SEA_BREEZE.get(c["local"]),
                relevant=relevant, words=names + [c["district_name"]], warn_url=site + state + "/warnings/", obs_url=site + state + "/observations/", links=links,
                marine_url=site + "marine/")
