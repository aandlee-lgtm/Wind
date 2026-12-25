"""Fixed, reviewed configuration. Every upstream endpoint used by the app is listed here."""
import os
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
BOM_OBS = "IDN60920.xml"
BOM_HISTORY = "IDN60910.tgz"
BOM_ENCLOSED = "IDN11013.xml"
BOM_COASTAL = "IDN11001.xml"
OM_FORECAST = "https://api.open-meteo.com/v1/forecast"
OM_MARINE = "https://marine-api.open-meteo.com/v1/marine"
OM_META = "https://api.open-meteo.com/data/{}/static/meta.json"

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
    "heads": dict(name="Sydney Heads", lat=-33.8152, lon=151.2986, station="95768", station_in_area=True),
}
CLUBS = {
    "RSYS": dict(name="Royal Sydney Yacht Squadron", place="Kirribilli", lat=-33.8523, lon=151.2203),
    "CYCA": dict(name="Cruising Yacht Club of Australia", place="Rushcutters Bay", lat=-33.8737, lon=151.2326),
}

# Distinct national-centre models. meta = Open-Meteo run-metadata id, where one is published.
MODELS = {
    "ecmwf_ifs025": dict(name="ECMWF IFS", meta="ecmwf_ifs025"),
    "gfs_global": dict(name="NOAA GFS", meta="ncep_gfs013"),
    "icon_global": dict(name="DWD ICON", meta=None),
    "ukmo_global_deterministic_10km": dict(name="UK Met Office", meta="ukmo_global_deterministic_10km"),
}
FC_VARS = ["wind_speed_10m", "wind_gusts_10m", "wind_direction_10m", "precipitation_probability",
           "precipitation", "pressure_msl", "temperature_2m", "uv_index", "visibility"]
OFFSHORE = dict(lat=-33.85, lon=151.40, name="Offshore, east of Sydney Heads")
CUSTOM_BOX = dict(lat=(-34.10, -33.60), lon=(151.00, 151.50))

# Seconds between polls and age at which the feed itself counts as stale.
SCHEDULE = {
    "bom_obs": dict(name="BOM observations (IDN60920)", every=300, stale=1800, url="https://www.bom.gov.au/nsw/observations/sydney.shtml"),
    "bom_warnings": dict(name="BOM warnings (IDN2*)", every=300, stale=1800, url="https://www.bom.gov.au/nsw/warnings/"),
    "bom_forecast": dict(name="BOM Sydney waters forecasts", every=900, stale=7200, url="https://www.bom.gov.au/marine/lite/forecast/sydney-closed-waters.shtml"),
    "models": dict(name="Open-Meteo weather models", every=1800, stale=7200, url="https://open-meteo.com/en/docs"),
    "marine": dict(name="Open-Meteo offshore waves", every=3600, stale=14400, url="https://open-meteo.com/en/docs/marine-weather-api"),
    "bom_history": dict(name="BOM 72-hour archive (IDN60910)", every=43200, stale=172800, url="https://www.bom.gov.au/catalogue/anon-ftp.shtml"),
}
NSW_TIDE_PAGE = ("https://www.nsw.gov.au/driving-boating-and-transport/boating-and-marine/using-waterways-boating-and-"
                 "transport-information/conditions-weather-and-tides/nsw-tide-tables")
LINKS = [
    ("BOM warnings NSW", "https://www.bom.gov.au/nsw/warnings/"),
    ("BOM Sydney enclosed waters forecast", "https://www.bom.gov.au/marine/lite/forecast/sydney-closed-waters.shtml"),
    ("BOM Sydney coast forecast", "https://www.bom.gov.au/nsw/forecasts/sydneycoast.shtml"),
    ("BOM Sydney radar", "https://www.bom.gov.au/products/IDR713.loop.shtml"),
    ("Port Authority wave, wind, tide, current", "https://wavewindtide.portauthoritynsw.com.au/"),
    ("NSW tide tables", NSW_TIDE_PAGE),
    ("NSW marine notices", "https://www.nsw.gov.au/driving-boating-and-transport/boating-and-marine/using-waterways-boating-and-transport-information/restrictions-and-closures-on-nsw-waterways/marine-notices/current-notices"),
]
