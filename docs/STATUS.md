# Status

Version 0.1.0, checked 26 December 2026 on macOS with Python 3.9.6. **Working on live data, locally and as a private copy on Fly.io. Not cleared for public release.**

## Release gate

| # | Requirement | Result |
|---|---|---|
| 1 | Live observations | Met. Fort Denison, Wedding Cake West, North Head, Kurnell and Observatory Hill |
| 2 | Forecast for area and window | Met. Four models plus BOM's written forecasts |
| 3 | Tide events | Met on this machine, to June 2027. Every new install must import the PDF |
| 4 | Official warnings | Met. Unknown status is shown as unknown |
| 5 | Interface validation | Mostly met. See "Not tested" |
| 6 | Deployment instructions and attribution | Written. The container is built and tested on GitHub; a private copy runs on Fly.io in Singapore |
| 7 | Gaps listed | This file and SOURCES.md |
| | Permission to publish BOM and tide data | **Open. Blocks a public launch** |

## Test results

- Automated: 58 of 58 pass (26 calculation, 14 adapter, 18 service and HTTP).
- `tools.verify_live`: 7 of 7 sources pass.
- Independent check: at 08:10 the Port Authority page read 6.7 kt gusting 10.0 from 261° at Fort Denison, and 8.7 kt gusting 11.0 from 244° at Wedding Cake West. BOM's feed gave 7, 10 and 261°, and 9, 11 and 243°.
- Tide import: 1,411 events over 365 days with no missing day, and highs and lows alternating throughout, including both daylight-saving changes. Values were not compared with a second publication.
- Browser, 390 and 1440 px: no page overflow or console errors in any view; visible buttons and menus at least 43 px high. Club, area, date, duration and limits change the results. Keyboard chart reading, data table, dark mode, custom-pin forecast and rejection of bad input work.
- Offline: with the server stopped, the last readings load with an offline notice. Ages keep counting, and readings and warnings become stale or unknown.
- Series colours pass a colour-blind separation check in light and dark.

## Not tested

- Real phones, Safari, Firefox, tablet width, screen readers and a throttled network.
- Sunlight mode in actual sunlight.
- Long-term running on Fly.io. On 26 December 2026 all sources were reachable from Singapore.
- A severe thunderstorm warning: none was current. Its feed format is assumed to match other BOM warnings, and text-only ones that mention Sydney are shown as "Check area".

## Builds up over time

| Feature | Needs |
|---|---|
| Model error | About 6 hours of running; 48 scored hours before models are worth comparing |
| Typical sea-breeze time | Five observed arrivals |
| Similar days | 10 sampled mornings |

## Known limits

- BOM's station means and gusts are whole knots every 10 minutes. Backfilled history is mostly half-hourly, so 10-minute trends need live collection. No lulls are published.
- Model cells are 9 to 25 km wide. Several harbour areas share one, and models often miss the sea breeze. On test day the models gave 4 to 10 kt for the afternoon while BOM's forecaster wrote 15 to 20 kt.
- Not connected: club stations, measured tide, current, lightning, map radar, notices as data. See SOURCES.md.
- No push notifications, magnetic bearings or accounts.

## Next

1. Ask BOM about Registered User access, and Transport for NSW about the tide tables.
2. Keep the Fly.io copy ([steps](DEPLOY-FLY.md)) behind a password until permission arrives.
3. Test on phones on the water.
