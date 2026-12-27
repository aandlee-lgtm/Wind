# Harbour Race Weather

What to expect on the water: a wind forecast that compares every model, with live readings and tide, for sailing from 230 Australian clubs. Tap the club button and type a name, suburb or initials: the stations, BOM forecast, warnings, models, tide and clock all follow. Independent: no club endorses it.

Sydney Harbour is set up by hand with four sailing areas and official tide predictions. Other clubs use the nearest BOM stations, BOM's zones for those waters, and an ocean-model tide marked as approximate. The list is built by `tools/build_clubs.py`, then `tools/add_water.py` finds which way the water lies; add a missing club to OpenStreetMap or to `KEEP` in that file.

**Planning aid only.** It is not a navigation instrument or a safety clearance. Check official warnings, marine notices and race instructions.

## Run it

Needs Python 3.9 or later. There is nothing to install and no API key.

```bash
python3 -m hrw
```

Open http://localhost:8787. Readings appear within about 30 seconds, including 72 hours of station history.

### Add tide predictions

Tide tables are copyright, so they are not in this repository. Download the current PDF from the [NSW tide tables page](https://www.nsw.gov.au/driving-boating-and-transport/boating-and-marine/using-waterways-boating-and-transport-information/conditions-weather-and-tides/nsw-tide-tables), then on a Mac:

```bash
python3 -m tools.import_tides ~/Downloads/tide-tables-2026-2027-for-nsw.pdf
```

Restart the app. The importer refuses a table with missing days or highs and lows out of order. Tables run July to June, so import a new one each year. On other systems, supply tab-separated `page, x, y, text` lines in place of the PDF.

## Views

| View | Answers |
|---|---|
| Forecast | Opens first. The day in one picture: wind, gusts, direction, tide and your time on the water, which you slide to change. Tiles answer one question each, marked when worth a second look, and open the detail |
| Strategy | Opens on a map of the water off your club. Tap your marks onto it, name them, or type their positions; the club keeps them for the next course. A standard shape or a traced picture also works. Then the end of the line nearer the wind, the side of each beat the forecast shift favours and how many models agree, your longer tack, current, and what to check before the start |
| Models | Every value from every model, on the hour and half past: wind, gust, direction, rain, temperature, pressure, UV and visibility, with the weighted blend, the range, and each model's accuracy at nearby stations. Deeper colour is stronger wind |
| Live | The wind now on a dial and strength gauge, against the forecast and the last hour; whether it is building, easing or turning; every station compared; tide and weather |
| Map | Measured and forecast wind in place, a time slider, your own pin |
| History | Half-hourly heatmap, time-of-day curves, wind rose, sea-breeze arrival, model error |

**Tap** for a quick look. **Press and hold** (or right-click) an hour, day, model or station for everything about it. With a keyboard, Enter on an hour opens the same panel.

## How it works

| Part | Choice |
|---|---|
| Server | Python standard library: `http.server`, `sqlite3`, `ftplib`. No third-party packages, so no lock file |
| Collector | One background thread per source, with jittered backoff and a circuit breaker. Visitors never trigger provider requests, except a bounded, cached lookup for a custom pin |
| Storage | SQLite in `data/`. Observations two years, short-lead forecasts 120 days |
| Browser | Plain ES modules and SVG charts, no build step. Leaflet 1.9.4 from unpkg, pinned by hash. Installable, and works offline from the last readings |

BOM's permitted automated channel is FTP, which suits a small always-on process better than edge functions. History grows only while the process runs.

## Test

```bash
python3 -m unittest discover -s tests -t .
```

```bash
python3 -m tools.verify_live brighton-and-seacliff-yacht-club
```

The first uses synthetic data only. The second checks every real source from the machine it runs on: run it on the server after deploying.

## Deploy

For a private copy on Fly.io, follow [docs/DEPLOY-FLY.md](docs/DEPLOY-FLY.md). Any other host that runs one small container with a persistent disk will also do:

```bash
docker build -t harbour .
```

```bash
docker run -d --restart unless-stopped -p 8787:8787 -v harbour-data:/data --env-file .env harbour
```

Put HTTPS in front of it; browsers need HTTPS to install the app. Copy your imported `data/tides/*.json` into the volume.

The server **refuses to listen publicly** unless you set `HRW_PASSWORD`, or `HRW_PUBLIC_DATA_LICENSED=yes` once you hold permission. The reason is in [docs/SOURCES.md](docs/SOURCES.md).

## Documents

- [Design language: what each colour and symbol means](docs/DESIGN.md)
- [Sources and licences](docs/SOURCES.md)
- [Status: what works, what is missing, test results](docs/STATUS.md)
