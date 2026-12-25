"""Official tide predictions imported by the owner with tools/import_tides.py. Nothing is synthesised."""
import json

from .. import config


def load(folder=None):
    events, meta = {}, None
    for f in sorted((folder or config.DATA / "tides").glob("*.json")):
        d = json.loads(f.read_text())
        meta = d["meta"]
        for e in d["events"]:
            events[e["t"]] = e
    return dict(meta=meta, events=[events[t] for t in sorted(events)])
