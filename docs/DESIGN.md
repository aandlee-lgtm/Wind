# Design language

One meaning per colour, one shape per idea. Shared parts live in `web/ui.js` (tiles, symbols, wind rows, strength key) and `web/charts.js` (dial, charts, legends). Draw with those; do not restyle them in a tab.

## Colour

| Colour | Token | Means | Never used for |
|---|---|---|---|
| Teal | `--meas` | Measured wind | Forecasts, selection |
| Dark ink (white in the dark theme) | `--ink` | Forecast wind | Measured wind |
| Teal scale | `--q0` to `--q5` | Wind strength: 0, 5, 10, 15, 20, 25 kt and up | Anything but wind |
| Orange | `--gust` | Gusts | Alerts, highlights |
| Blue | `--water` | Rain, tide, sea | Lighter or easing wind |
| Purple | `--pick` | The one model picked out | Anything else |
| Grey | `--past`, `--range` | Background: other models, earlier days, range of models | |
| Yellow with "!" | `--alert`, `--edge`, `--bang` | Worth a second look | Official warnings |
| Red | | Official warnings | Anything else |
| Slate label | `--grey` | Stale or unknown | |

`--accent` is for links and keyboard focus only. `--s1` to `--s5` tell stations apart, only while Compare is on.

## Symbols

- Wind arrows always point the way the wind blows. The compass point it comes from sits beside them, arrow first.
- Up, down, two bars, chevron: building, easing, steady, peaking. The same symbols mean stronger, lighter and matching when wind is set against its forecast.
- Curved arrows: veering (clockwise) and backing (anticlockwise).
- Blue up and down arrows: tide. Drop: rain. Wave: sea.
- Under 2 kt from forecast "matches". From 4 kt, or a 20° turn, a tile is flagged. Both limits are `BIG` and `versus` in `ui.js`.

## Marks

- Dial: big arrow with the speed inside. Teal when measured, dark when forecast.
- Wind bar: filled by strength, orange tick for gust.
- Lines: measured is heavier than forecast. Gusts are dashed orange. A dashed dark line is a limit or BOM's forecaster.
- Course: drawn with the start wind at the top. Chosen leg in heavy ink, others grey, the favoured side in pale ink with its name beside it, the favoured end of the line filled. Current is a blue arrow pointing where the water goes.
- Course map: north up, two tones, water and land, with every marking in one muted ink so the course stands out. Buoys and lights keep their colours, which carry meaning. Full colour is a switch, off at first. Marks are white discs with a dark edge, S for the start, then the order sailed. A dashed edge is a kept mark that is not in this course. A dashed line runs from the start into the forecast wind until the first mark is placed. Tap a mark to round it again, hold it for its name and position.
- Tile: small question, symbol and answer, one line of context.
- Give every colour a second cue: a symbol, a label, a dash or a heavier line.

## Focus

- Selected (day, view, period): filled dark. Selected row: light shade and a dark edge.
- Your time on the water: the same light shade in every chart and table.
- Each tab opens with one lead panel; detail folds away behind a chevron or a press and hold.
