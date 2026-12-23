#!/usr/bin/env python3
"""Fetch Moon-fixed spacecraft vectors from JPL Horizons into public/data/ephem/spacecraft.json.

Horizons has no browser CORS, so this runs in CI or locally, not in the app.
Craft: LRO -85, Chandrayaan-2 -152, Danuri -155, ARTEMIS P1 -192, ARTEMIS P2 -193.
"""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "ephem" / "spacecraft.json"

CRAFT = [
    ("lro", "LRO", "-85", "#7ec8ff"),
    ("ch2", "Chandrayaan-2", "-152", "#f0c36a"),
    ("danuri", "Danuri", "-155", "#9be07a"),
    ("artemis-p1", "ARTEMIS P1", "-192", "#e08ad6"),
    ("artemis-p2", "ARTEMIS P2", "-193", "#d67a7a"),
]


def horizons_vectors(command: str, start: datetime, stop: datetime) -> list[dict]:
    params = {
        "format": "text",
        "COMMAND": f"'{command}'",
        "OBJ_DATA": "NO",
        "MAKE_EPHEM": "YES",
        "EPHEM_TYPE": "VECTORS",
        "CENTER": "'500@301'",
        "REF_PLANE": "BODY",
        "REF_SYSTEM": "J2000",
        "VEC_CORR": "NONE",
        "OUT_UNITS": "KM-S",
        "VEC_TABLE": "2",
        "CSV_FORMAT": "YES",
        "START_TIME": start.strftime("%Y-%m-%d %H:%M"),
        "STOP_TIME": stop.strftime("%Y-%m-%d %H:%M"),
        "STEP_SIZE": "1 min",
    }
    # Moon body-fixed: Horizons CENTER 500@301 with REF_PLANE BODY uses the Moon mean-Earth frame when TLC is set.
    url = "https://ssd.jpl.nasa.gov/api/horizons.api?" + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=120) as resp:
        text = resp.read().decode("utf-8", errors="replace")
    if "$$SOE" not in text:
        raise RuntimeError(f"Horizons response missing data for {command}:\n{text[:500]}")
    body = text.split("$$SOE", 1)[1].split("$$EOE", 1)[0]
    samples = []
    for line in body.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 5:
            continue
        # JDTDB, Calendar Date (TDB), X, Y, Z, ...
        stamp = parts[1].replace("A.D. ", "").strip()
        try:
            x, y, z = float(parts[2]), float(parts[3]), float(parts[4])
            when = datetime.strptime(stamp, "%Y-%b-%d %H:%M:%S.%f").replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        samples.append({"t": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "x": round(x, 3), "y": round(y, 3), "z": round(z, 3)})
    if not samples:
        raise RuntimeError(f"No samples parsed for {command}")
    return samples


def main() -> None:
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start = now - timedelta(days=1)
    stop = now + timedelta(days=7)
    craft = []
    for cid, name, hid, color in CRAFT:
        samples = horizons_vectors(hid, start, stop)
        craft.append({"id": cid, "name": name, "horizonsId": hid, "color": color, "samples": samples})
        print(name, len(samples))
    payload = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "frame": "MOON_ME",
        "frameNote": "Moon-centered JPL Horizons vectors, REF_PLANE=BODY (MOON_ME), km. +X mean Earth / 0 deg, +Y 90 deg east, +Z north.",
        "units": "km",
        "source": "JPL Horizons",
        "nearLive": True,
        "window": {"start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "stop": stop.strftime("%Y-%m-%dT%H:%M:%SZ")},
        "craft": craft,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload) + "\n")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
