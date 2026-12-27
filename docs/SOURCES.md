# Sources and licences

Checked from a Sydney connection on 26 December 2026.

| Provider | What | Kind | Access | Refresh | Units, time, datum | Terms | Status | If it fails |
|---|---|---|---|---|---|---|---|---|
| BOM `ID?60920`, one per state | Wind, gust, direction; temperature, pressure and rain at some stations | Observed, 10-min mean | Anonymous FTP, XML | Every 10 min, polled 2 and 5 min after | kt, UTC | Personal or in-house use | Live | Last reading, marked stale after 30 min |
| BOM `ID?60910`, one per state | 72 hours of the above | Observed | Anonymous FTP, tgz | Polled every 12 h | kt, UTC | As above | Live | History has gaps |
| BOM `ID?2*` | Warnings for the club's waters, district or state | Official | Anonymous FTP, XML | Polled every 5 min | UTC | As above | Live | "Warning status unknown", never all clear |
| BOM marine forecasts, listed per zone in `hrw/clubs.json` | Local and coastal waters forecasts | Official, written | Anonymous FTP, XML | Polled every 15 min | Text, UTC | As above | Live | Link to BOM |
| Open-Meteo | ECMWF IFS, NOAA GFS, DWD ICON, UK Met Office | Modelled, hourly | HTTPS JSON | Runs every 6 h, polled every 30 min | kt, UTC | CC BY 4.0; free tier non-commercial | Live | Last forecast, marked stale after 2 h |
| Open-Meteo Marine | Wave and swell; outside Sydney, sea level for approximate tide times and ocean current (Météo-France SMOC, 8 km cells, direction it flows towards) | Modelled, never labelled official. Heights are from mean sea level, not chart datum | HTTPS JSON | Polled hourly | m, s, kt, UTC | As above | Live | Hidden |
| Transport for NSW tide tables | Fort Denison highs and lows | Predicted | Owner downloads the PDF | Yearly | m above Fort Denison gauge zero, about LAT; Sydney time | Reproduction needs written permission | Imported to Jun 2027 | Link to tables |
| OpenSeaMap | Buoys and lights drawn over the course map | | Tiles | | | Data ODbL | Live | Base map without them. Coverage is thin at many clubs |
| Open-Meteo elevation | Which side of each club the water is on, looked up once by `tools/add_water.py` | | HTTPS JSON | Not used while running | WGS84 | Copernicus DEM, CC BY 4.0 | Stored | Map opens on the club |
| OpenStreetMap | Base map, club names and positions | | Tiles | | | ODbL, tile usage policy | Live | Table of readings |

## Before you make this public

1. **BOM.** The anonymous FTP service is free, but its default terms cover personal or in-house use, not supplying data to others. BOM's guide directs publishers to its Registered User service. Start at the [data feeds page](https://www.bom.gov.au/catalogue/data-feeds.shtml) and confirm the current terms with BOM.
2. **Tides.** The tables say no part may be reproduced without written permission from Transport for NSW. Predictions are Bureau copyright.
3. **Open-Meteo.** The free tier excludes commercial use. Buy a plan if the app earns money.

BOM's website blocks automated requests and asks scrapers to stop. This app does not request its pages; it only links to them.

BOM's zone and district boundaries come from its public spatial folder (`IDM00001`, `IDM00003`). A state's files are fetched only while someone uses a club there: 14 days after the last visit it stops, and at most 12 places are collected at once.

## On the hour and half past

Forecast rows are half-hourly. All seven models, and the wave, sea-level and current models, step hourly here on UTC, so in Adelaide and Darwin (UTC+9:30, +10:30) the models' own steps fall at half past. The times between come from Open-Meteo's `minutely_15` block, which it fills in from the hourly values outside North America and Central Europe. Checked on 27 December 2026 at Brighton and Sydney: every model with an hourly wind, gust or direction also had one at half past, and the on-the-hour figures matched.

Where the block has no figure, the next hour's is used (`openmeteo.halves`). Rain amount and UV always do this, since they are a total and an average over the hour. Tide turning times and accuracy scores still use only the hourly steps.

## Not connected

| Wanted | Why not | What would unlock it |
|---|---|---|
| Port Authority wind, measured tide, entrance waves, current | The site says sensor data is available for purchase | A data agreement with the Port Authority of NSW |
| Club station wind | No authorised feed identified; clubs not contacted | A station owner's API token and consent |
| BOM ACCESS model | BOM suspended the open feed in June 2025, so Open-Meteo returns no current values. Windy shows ACCESS-G4 and ACCESS-C, but not in its API | A Registered User feed |
| Radar in the map | Covered by the same BOM terms; the app links to BOM radar | Registered User access |
| Lightning | No free authorised feed found | A commercial provider |
| Marine notices | Web pages only, no verified geometry | A structured Transport for NSW feed |

## Data contract

Every observation row stores station, UTC time, value, product ID and fetch time. Every forecast row stores area, model, valid time, fetch time and run time when published. `/api/state` reports each source's last attempt, last success, error and state. The latest raw observation file is kept in `data/raw/`. Provider text is escaped before display.

Checks on arrival: values outside physical limits and sentinels become missing, calm has no direction, a gust below the mean is dropped, readings from the future are rejected, and a null never replaces a stored value.

## Models and weights

On 26 December 2026 each candidate's forecast from a day earlier was scored against 72 hours of BOM readings at 90 stations within 8 nm of a club and under 60 m high (6,458 station-hours each). Mean wind error, all hours and afternoons only:

| Model | All, kt | Afternoon, kt |
|---|---|---|
| DWD ICON | 3.73 | 4.09 |
| ECMWF IFS 9 km | 3.74 | 3.90 |
| ARPEGE World | 3.99 | 4.69 |
| GEM Global | 4.19 | 4.16 |
| NOAA GFS | 4.23 | 4.17 |
| ECMWF AIFS (AI, 6-hourly) | 4.30 | 4.32 |
| JMA GSM | 4.45 | 4.87 |
| UK Met Office | 4.62 | 4.45 |
| ECMWF IFS 25 km | 4.71 | 4.46 |
| CMA GRAPES | 4.91 | 4.69 |

Used: all but JMA, CMA and the 25 km IFS. ECMWF AIFS did not improve the blend; it is there for comparison.

Every six hours the app fetches what each model said a day earlier at the club's stations (Open-Meteo previous runs) and compares it with stored hourly BOM readings, up to 14 days back. A model's weight is its mean wind error to the power of minus four. Each model starts with 24 hours at the average error, and a station's say falls to about a third every 3 km (`calc.weights`).

Tested on the same 90 stations, scoring each day with weights from other days (6,373 station-hours):

| Mean wind error, kt | Weighted | Equal weights | Median of the first four, used before |
|---|---|---|---|
| Weights from the station itself | 2.98 | 3.42 | 3.47 |
| Weights from other stations within 12 km (44 stations) | 3.55 | 3.58 | 3.72 |

So the weights help beside a station and hardly at all elsewhere, and which model is best changes from station to station. This is one three-day spell of summer weather, and the settings were chosen on the same data.

## Models asked for but not available

| Model | Why not |
|---|---|
| PredictWind PWG, PWE, PWAi | PredictWind's own; no public feed was found. PWG starts from GFS and PWE from ECMWF |
| ACCESS-G4, ACCESS-C Adelaide | No free feed. Open-Meteo's last ACCESS-G run is from June 2025. BOM lists each as a registered-user product, about A$6,000 a year plus set-up and yearly fees |
| meteoblue | Needs a personal API key from meteoblue |

Windy.com inspired the side-by-side layout. None of its data is used: its terms bar automated collection, and its API returns altered data on the free key and leaves out ECMWF and ACCESS.
