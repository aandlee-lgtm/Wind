# Status

Version 0.1.0, checked 26 December 2026 on macOS with Python 3.9.6. **Working on live data, locally and as a private copy on Fly.io. Not cleared for public release.**

## Release gate

| # | Requirement | Result |
|---|---|---|
| 1 | Live observations | Met. Five Sydney stations, and up to five near each other club |
| 2 | Forecast for area and window | Met. Seven models, their weighted blend and range, plus BOM's written forecasts |
| 3 | Tide events | Sydney: official, to June 2027; every new install must import the PDF. Elsewhere: ocean model, marked approximate |
| 4 | Official warnings | Met. Unknown status is shown as unknown |
| 5 | Interface validation | Mostly met. See "Not tested" |
| 6 | Deployment instructions and attribution | Written. The container is built and tested on GitHub; a private copy runs on Fly.io in Singapore |
| 7 | Gaps listed | This file and SOURCES.md |
| | Permission to publish BOM and tide data | **Open. Blocks a public launch** |

## Test results

- Automated: 117 of 117 pass (37 calculation, 24 strategy, 19 adapter, 37 service and HTTP).
- `tools.verify_live`: 8 of 8 pass for Sydney and Seacliff. Before the accuracy check was added, 7 of 7 passed for Royal Brighton, Royal Perth, Royal Queensland, Hobart, Darwin and Canberra. The other clubs were checked for complete settings, not on live data.
- Independent check: at 08:10 the Port Authority page read 6.7 kt gusting 10.0 from 261° at Fort Denison, and 8.7 kt gusting 11.0 from 244° at Wedding Cake West. BOM's feed gave 7, 10 and 261°, and 9, 11 and 243°.
- Tide import: 1,411 events over 365 days with no missing day, and highs and lows alternating throughout, including both daylight-saving changes. Values were not compared with a second publication.
- Browser, 390 and 1440 px: no page overflow or console errors in any view; visible buttons and menus at least 43 px high. Club, area, day, start time, duration and limits change the results. Keyboard chart reading, data table, dark mode, custom-pin forecast and rejection of bad input work.
- Press and hold was tested with simulated touches, sliding with a mouse, both in Chromium. Hour, day, model and station panels, every tile, Back and Close work.
- Offline: with the server stopped, the last readings load with an offline notice. Ages keep counting, and readings and warnings become stale or unknown.
- Series colours pass a colour-blind separation check in light and dark.

## Not tested

- Press and hold, sliding and swipe-to-close on a real touch screen.
- Real phones, Safari, Firefox, tablet width, screen readers and a throttled network.
- Sunlight mode in actual sunlight.
- Long-term running on Fly.io. On 26 December 2026 all sources were reachable from Singapore.
- A severe thunderstorm warning: none was current. Its feed format is assumed to match other BOM warnings, and text-only ones that name the club's waters or district are shown as "Check area".

## Builds up over time

| Feature | Needs |
|---|---|
| Model accuracy | 24 scored hours, usually available at once from BOM's last 72 hours; grows to 14 days |
| Typical sea-breeze time | Five observed arrivals |
| Similar days | 10 sampled mornings |

## Known limits

- Strategy judges only the steady shift in an hourly forecast, with one wind for the whole course. It knows nothing of gusts, wind lines, shore bends or other boats, and has not been compared with real races.
- Its boat speeds are rough guesses, not measured polars. Current near the shore is weak evidence.
- Marks on the course map are kept in the browser on that device, for each club. They are not shared between devices. The map is not a chart: it shows no depths or hazards.
- The two-tone course map is worked out from the colours of OpenStreetMap's tiles. Bridges and tunnels are shaded as land, crowded lettering can hide narrow water, and a change to OpenStreetMap's colours would need `web/twotone.js` adjusted.
- A course picture is traced by hand. The app does not read it by itself.
- Model accuracy is measured at BOM stations, not on the course. Past a few kilometres it says little, and the models then count almost equally.
- Outside Sydney the nearest station can be far from the course, and tide times from the ocean model have not been compared with official tables.
- Club positions come from OpenStreetMap. A few names there are old, duplicated or misspelt, and small clubs may be missing.
- A club opened for the first time takes a few seconds to fill. Its history starts from the last 72 hours.
- BOM's station means and gusts are whole knots every 10 minutes. Backfilled history is mostly half-hourly, so 10-minute trends need live collection. No lulls are published.
- Model cells are 9 to 28 km wide. BOM's own 1.5 km ACCESS-C model is not available to this app; Models links to Windy, which shows it. Several harbour areas share one, and models often miss the sea breeze. On test day the models gave 4 to 10 kt for the afternoon while BOM's forecaster wrote 15 to 20 kt.
- Not connected: club stations, measured tide or current, lightning, map radar, notices as data. See SOURCES.md.
- No push notifications or accounts. Magnetic bearings are on Strategy only, from a variation you enter.

## Next

1. Ask BOM about Registered User access, and Transport for NSW about the tide tables.
2. Keep the Fly.io copy ([steps](DEPLOY-FLY.md)) behind a password until permission arrives.
3. Test on phones on the water.
