"""Import official Fort Denison tide predictions from the NSW tide tables PDF.

    python3 -m tools.import_tides path/to/tide-tables.pdf        (macOS, uses built-in PDFKit)
    python3 -m tools.import_tides path/to/lines.tsv              (page, x, y, text; any platform)

The PDF is copyright: reproduction needs Transport for NSW's permission, so output stays in data/ (git-ignored).
"""
import calendar
import json
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from hrw import calc, config

MONTHS = {m: i for i, m in enumerate(calendar.month_name) if m}


def read_lines(path):
    if path.suffix.lower() == ".pdf":
        js = Path(__file__).with_name("pdflines.js")
        text = subprocess.run(["osascript", "-l", "JavaScript", str(js), str(path)], check=True, capture_output=True, text=True).stdout
    else:
        text = path.read_text()
    out = []
    for line in text.splitlines():
        parts = line.split("\t")
        if len(parts) == 4:
            out.append((int(parts[0]), float(parts[1]), float(parts[2]), parts[3].strip()))
    return out


def parse(lines):
    """Place each 'HHMM h.hh' line in the day cell it sits in, then prove the result is a real tide table."""
    raw = []
    for page in sorted({ln[0] for ln in lines}):
        ls = [ln for ln in lines if ln[0] == page]
        if not any("Sydney (Fort Denison)" in ln[3] for ln in ls):
            continue
        heads = sorted((x, MONTHS[m.group(1)], int(m.group(2))) for _, x, _, s in ls
                       for m in [re.fullmatch(r"([A-Z][a-z]+) (\d{4})", s)] if m and m.group(1) in MONTHS)
        days = [(x, y, int(s)) for _, x, y, s in ls if re.fullmatch(r"\d{1,2}", s) and 1 <= int(s) <= 31]
        events = [(x, y, m.group(1), float(m.group(2))) for _, x, y, s in ls for m in [re.fullmatch(r"(\d{4}) (-?\d\.\d\d)", s)] if m]
        if len(heads) != 2:
            raise ValueError("page %d: expected two months, found %d" % (page, len(heads)))
        # Months sit side by side; day 1 appears once per month and marks each month's left edge.
        ones = sorted(d[0] for d in days if d[2] == 1)
        if len(ones) != 2:
            raise ValueError("page %d: cannot find both first days" % page)
        for x, y, hhmm, h in events:
            month = heads[1] if x > ones[1] else heads[0]
            left = max(d[0] for d in days if d[0] < x)
            col = [d for d in days if left - 8 < d[0] < x and d[1] + 9.5 > y]
            day = min(col, key=lambda d: d[1])[2]
            raw.append((calc.to_utc("%d-%02d-%02d" % (month[2], month[1], day), hhmm[:2] + ":" + hhmm[2:]), h))
    if not raw:
        raise ValueError("no Fort Denison tables found")
    raw.sort()
    ev = calc.classify_tides(raw)
    days = {calc.local(e["t"]).date() for e in ev}
    span = (max(days) - min(days)).days + 1
    if len(days) != span:
        raise ValueError("missing days: %d of %d" % (len(days), span))
    return ev


def main():
    path = Path(sys.argv[1])
    ev = parse(read_lines(path))
    a, b = calc.local(ev[0]["t"]), calc.local(ev[-1]["t"])
    meta = dict(source="NSW Tides %d-%d, Transport for NSW; predictions by the Tidal Unit, Bureau of Meteorology" % (a.year, b.year),
                url=config.NSW_TIDE_PAGE, location="Fort Denison (33°51'S 151°13'E)", type="prediction",
                datum="Zero of Fort Denison Tide Gauge, approx. Lowest Astronomical Tide", units="m", imported=int(time.time()))
    out = config.DATA / "tides"
    out.mkdir(parents=True, exist_ok=True)
    f = out / ("fort-denison-%d-%d.json" % (a.year, b.year))
    f.write_text(json.dumps(dict(meta=meta, events=ev)))
    print("%d events, %s to %s, every day present, highs and lows alternate -> %s" % (len(ev), a.date(), b.date(), f))


if __name__ == "__main__":
    main()
