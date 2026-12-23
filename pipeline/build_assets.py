#!/usr/bin/env python3
"""Build compact public/data assets for the Live Moon Model.

Inputs (optional, used when present):
  /tmp/moon-assets/lroc_color_2k.jpg
  /tmp/moon-assets/ldem_4_uint.tif
  /tmp/moon-seismic/*.mseed

The app also runs without these files: it draws a procedural Moon and
synthetic fallbacks. Re-run this script after dropping real pipeline
products into the same folders.
"""

from __future__ import annotations

import json
import math
import os
import struct
import subprocess
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
TEX = DATA / "textures"
GRAV = DATA / "gravity"
RADAR = DATA / "radar"
EPHEM = DATA / "ephem"
TRACES = DATA / "traces"
AUDIO = DATA / "audio"
SRC_TEX = Path("/tmp/moon-assets")
SRC_SEIS = Path("/tmp/moon-seismic")

MOON_R = 1737.4


def ensure_dirs() -> None:
    for p in (TEX, GRAV, RADAR, EPHEM, TRACES, AUDIO):
        p.mkdir(parents=True, exist_ok=True)


def save_webp(img: Image.Image, path: Path, quality: int = 82) -> None:
    img.save(path, "WEBP", quality=quality, method=6)


def build_textures() -> None:
    color_src = SRC_TEX / "lroc_color_2k.jpg"
    dem_src = SRC_TEX / "ldem_4_uint.tif"
    if color_src.exists():
        color = Image.open(color_src).convert("RGB")
        color.save(TEX / "lroc_color_2k.jpg", quality=90)
        save_webp(color, TEX / "lroc_color_2k.webp", 84)
    if dem_src.exists():
        dem = np.array(Image.open(dem_src), dtype=np.float32)
        # Unsigned 16-bit half-meters, offset +20,000 so 0 = -10 km.
        half_m = dem - 20000.0
        km = half_m / 2000.0
        # Normalize roughly -9..+11 km into 0..1 for the shader.
        norm = np.clip((km + 9.0) / 20.0, 0.0, 1.0)
        disp = Image.fromarray((norm * 255.0).astype(np.uint8), mode="L")
        disp = disp.resize((2048, 1024), Image.Resampling.BICUBIC)
        disp.save(TEX / "lola_displace.png")
        save_webp(disp.convert("RGB"), TEX / "lola_displace.webp", 90)
        meta = {
            "source": "NASA SVS CGI Moon Kit ldem_4_uint.tif",
            "native": "uint16 half-meters, offset +20000, radius 1737.4 km",
            "shader": "8-bit PNG, 0 = -9 km, 1 = +11 km, equirectangular, 0° longitude at image center",
            "width": 2048,
            "height": 1024,
        }
        (TEX / "lola_displace.json").write_text(json.dumps(meta, indent=2) + "\n")


def lonlat_grid(w: int, h: int):
    # Image center is 0° longitude, left edge is 180°.
    xs = (np.arange(w) + 0.5) / w
    ys = (np.arange(h) + 0.5) / h
    lon = (xs * 360.0) - 180.0  # -180..180
    lat = 90.0 - ys * 180.0
    return np.meshgrid(lon, lat)


def gauss(lon, lat, lon0, lat0, slon, slat):
    dlon = (lon - lon0 + 180.0) % 360.0 - 180.0
    # longitude degrees shrink with latitude
    return np.exp(-0.5 * ((dlon * np.cos(np.radians(lat0)) / slon) ** 2 + ((lat - lat0) / slat) ** 2))


def colorize(values: np.ndarray, stops: list[tuple[float, tuple[int, int, int]]]) -> np.ndarray:
    v = np.clip(values, 0.0, 1.0)
    rgb = np.zeros(v.shape + (3,), dtype=np.float32)
    for i in range(len(stops) - 1):
        a, ca = stops[i]
        b, cb = stops[i + 1]
        m = (v >= a) & (v <= b)
        t = np.zeros_like(v)
        span = max(b - a, 1e-6)
        t[m] = (v[m] - a) / span
        for c in range(3):
            rgb[..., c][m] = ca[c] + (cb[c] - ca[c]) * t[m]
    return rgb.astype(np.uint8)


def build_gravity() -> None:
    w, h = 1024, 512
    lon, lat = lonlat_grid(w, h)
    # Demonstration fields shaped like known GRAIL patterns:
    # nearside mascon basins positive, farside crust thicker, SPA thinner.
    bouguer = np.zeros_like(lon)
    mascons = [
        ( -18, 33, 10, 9, 1.0),   # Imbrium
        ( 31, 26, 9, 8, 0.9),     # Serenitatis
        ( 59, 17, 7, 6, 0.85),    # Crisium
        (-95, -20, 12, 10, 0.7),  # Orientale
        ( 17, -16, 6, 5, 0.45),   # Nectaris
        ( 51, -15, 5, 4, 0.4),    # Fecunditatis
        (-57, -33, 6, 5, 0.35),   # Humorum
    ]
    for lon0, lat0, slon, slat, amp in mascons:
        bouguer += amp * gauss(lon, lat, lon0, lat0, slon, slat)
    bouguer += 0.08 * np.sin(np.radians(lon * 3.0)) * np.cos(np.radians(lat * 2.0))
    bouguer -= 0.15 * gauss(lon, lat, 180, -53, 28, 18)  # SPA low
    b_norm = (bouguer - bouguer.min()) / (bouguer.max() - bouguer.min())
    b_rgb = colorize(
        b_norm,
        [
            (0.00, (12, 18, 64)),
            (0.25, (32, 92, 168)),
            (0.50, (220, 220, 210)),
            (0.75, (214, 122, 42)),
            (1.00, (128, 16, 28)),
        ],
    )
    Image.fromarray(b_rgb, "RGB").save(GRAV / "bouguer.png")
    save_webp(Image.fromarray(b_rgb, "RGB"), GRAV / "bouguer.webp", 86)

    crust = 34.0 + 18.0 * (0.5 + 0.5 * np.cos(np.radians(lon)))  # farside thicker
    crust += 8.0 * np.clip(np.abs(lat) / 90.0, 0, 1)
    for lon0, lat0, slon, slat, amp in mascons:
        crust -= 10.0 * amp * gauss(lon, lat, lon0, lat0, slon, slat)
    crust -= 16.0 * gauss(lon, lat, 180, -53, 30, 20)  # SPA thin
    crust = np.clip(crust, 8.0, 70.0)
    c_norm = (crust - 8.0) / (70.0 - 8.0)
    c_rgb = colorize(
        c_norm,
        [
            (0.00, (248, 236, 196)),
            (0.35, (214, 154, 72)),
            (0.65, (122, 78, 92)),
            (1.00, (36, 28, 64)),
        ],
    )
    Image.fromarray(c_rgb, "RGB").save(GRAV / "crust.png")
    save_webp(Image.fromarray(c_rgb, "RGB"), GRAV / "crust.webp", 86)

    legend = {
        "note": "Demonstration color maps shaped after published GRAIL patterns. Replace bouguer.* and crust.* with decoded PDS/Zenodo grids; keep this legend schema.",
        "bouguer": {
            "title": "GRAIL Bouguer gravity",
            "units": "mGal (demo scale)",
            "min": -400,
            "max": 400,
            "stops": ["#0c1240", "#205ca8", "#dcdcd2", "#d67a2a", "#80101c"],
            "source": "placeholder pending GRAIL rsdmap decode",
        },
        "crust": {
            "title": "Crustal thickness",
            "units": "km (demo scale)",
            "min": 8,
            "max": 70,
            "stops": ["#f8ecc4", "#d69a48", "#7a4e5c", "#241c40"],
            "source": "placeholder pending Wieczorek 2013 decode",
        },
    }
    (GRAV / "legend.json").write_text(json.dumps(legend, indent=2) + "\n")


def build_radar() -> None:
    # Chang'e-4 / Yutu-2 in Von Kármán crater. Short demo traverse.
    lat0, lon0 = -45.4446, 177.5991
    track = []
    n = 48
    for i in range(n):
        t = i / (n - 1)
        track.append(
            {
                "lat": lat0 + 0.012 * t + 0.003 * math.sin(t * 9.0),
                "lon": lon0 + 0.018 * t,
                "distM": round(t * 420.0, 2),
            }
        )
    w, h = 840, 256
    img = np.zeros((h, w), dtype=np.float32)
    rng = np.random.default_rng(4)
    img += rng.normal(0.08, 0.03, img.shape)
    # surface return
    img[8:16, :] += 0.85
    # shallow layered reflectors, depth increasing downward
    for depth, amp, freq in ((36, 0.45, 0.035), (78, 0.32, 0.02), (130, 0.22, 0.015), (190, 0.16, 0.01)):
        xs = np.arange(w)
        row = depth + 6 * np.sin(xs * freq) + 3 * np.sin(xs * freq * 2.7)
        for x in range(w):
            r = int(np.clip(row[x], 0, h - 2))
            img[r : r + 2, x] += amp
    img = np.clip(img, 0, 1)
    radar = colorize(
        img,
        [
            (0.0, (4, 6, 10)),
            (0.25, (18, 42, 64)),
            (0.55, (46, 140, 150)),
            (0.8, (230, 210, 120)),
            (1.0, (255, 248, 230)),
        ],
    )
    Image.fromarray(radar, "RGB").save(RADAR / "ce4_lpr_radargram.png")
    payload = {
        "id": "ce4-lpr",
        "name": "Chang'e-4 LPR low-frequency radargram",
        "rover": "Yutu-2",
        "credit": "Demonstration section for UI wiring. Replace with the Zenodo CC-BY-4.0 CE-4 LPR product.",
        "historic": True,
        "assumedVelocityMPerNs": 0.16,
        "maxDepthM": 40,
        "depthExaggeration": 180,
        "texture": "radar/ce4_lpr_radargram.png",
        "landing": {"lat": lat0, "lon": lon0},
        "track": track,
        "longitudeConvention": "east-positive-0-360",
    }
    (RADAR / "ce4_lpr.json").write_text(json.dumps(payload, indent=2) + "\n")


def kepler_track(a_km: float, period_h: float, inc_deg: float, raan_deg: float, n: int, t0: datetime, hours: float):
    samples = []
    inc = math.radians(inc_deg)
    raan = math.radians(raan_deg)
    for i in range(n):
        frac = i / (n - 1)
        t = t0 + timedelta(hours=hours * frac)
        # Moon-fixed: rotate the inertial node by lunar sidereal rate ~13.176 deg/day
        dt_days = (t - t0).total_seconds() / 86400.0
        node = raan - math.radians(13.176 * dt_days)
        M = 2 * math.pi * ((t - t0).total_seconds() / 3600.0) / period_h
        x_orb = a_km * math.cos(M)
        y_orb = a_km * math.sin(M)
        # incline then node
        x1 = x_orb
        y1 = y_orb * math.cos(inc)
        z1 = y_orb * math.sin(inc)
        x = x1 * math.cos(node) - y1 * math.sin(node)
        y = x1 * math.sin(node) + y1 * math.cos(node)
        z = z1
        samples.append({"t": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "x": round(x, 3), "y": round(y, 3), "z": round(z, 3)})
    return samples


def build_ephem() -> None:
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start = now - timedelta(days=1)
    hours = 72
    n = 433  # 10-minute steps
    craft = [
        ("lro", "LRO", "-85", "#7ec8ff", 1737.4 + 50, 1.9, 90, 20),
        ("ch2", "Chandrayaan-2", "-152", "#f0c36a", 1737.4 + 100, 2.1, 85, 80),
        ("danuri", "Danuri", "-155", "#9be07a", 1737.4 + 100, 2.1, 90, 140),
        ("artemis-p1", "ARTEMIS P1", "-192", "#e08ad6", 12000, 26.0, 18, 200),
        ("artemis-p2", "ARTEMIS P2", "-193", "#d67a7a", 14000, 28.0, 22, 260),
    ]
    out = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "frame": "MOON_ME",
        "frameNote": "Moon-fixed, km. +X 0°E, +Y 90°E, +Z north. Sample tracks until pipeline/fetch_horizons.py writes Horizons vectors.",
        "units": "km",
        "source": "sample-placeholder",
        "nearLive": False,
        "window": {
            "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "stop": (start + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
        "craft": [],
    }
    for cid, name, hid, color, a, period, inc, raan in craft:
        out["craft"].append(
            {
                "id": cid,
                "name": name,
                "horizonsId": hid,
                "color": color,
                "samples": kepler_track(a, period, inc, raan, n, start, hours),
            }
        )
    (EPHEM / "spacecraft.json").write_text(json.dumps(out) + "\n")


def fill_gaps(x: np.ndarray) -> np.ndarray:
    y = x.astype(np.float64).copy()
    bad = y < 0  # Apollo gaps coded as -1
    if not np.any(bad):
        return y
    idx = np.arange(len(y))
    good = ~bad
    if good.sum() < 2:
        y[bad] = 0
        return y
    y[bad] = np.interp(idx[bad], idx[good], y[good])
    return y


def process_trace(path: Path, event_id: str, station: str, t_event: datetime) -> dict | None:
    try:
        from obspy import read
    except ImportError:
        return None
    if not path.exists() or path.stat().st_size == 0:
        return None
    st = read(str(path))
    tr = st[0]
    data = fill_gaps(np.asarray(tr.data, dtype=np.float64))
    data = data - np.median(data)
    # light high-pass via moving average removal
    win = max(3, int(tr.stats.sampling_rate * 8))
    kernel = np.ones(win) / win
    trend = np.convolve(data, kernel, mode="same")
    data = data - trend
    peak = np.max(np.abs(data)) or 1.0
    if peak < 8:
        return None
    data = data / peak
    # plot trace: keep native rate, rounded
    start = tr.stats.starttime.datetime.replace(tzinfo=timezone.utc)
    plot = {
        "eventId": event_id,
        "station": station,
        "channel": tr.stats.channel,
        "sampleRateHz": float(tr.stats.sampling_rate),
        "startTime": start.strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
        "eventTime": t_event.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "units": "normalized counts, gaps interpolated, demonstration processing",
        "source": "EarthScope FDSN XA." + station + " MHZ",
        "historic": True,
        "samples": [round(float(v), 5) for v in data],
    }
    out = TRACES / f"{event_id}_{station.lower()}.json"
    out.write_text(json.dumps(plot) + "\n")
    write_audio(data, float(tr.stats.sampling_rate), AUDIO / f"{event_id}_{station.lower()}")
    return {
        "station": station,
        "trace": f"traces/{out.name}",
        "audioMp3": f"audio/{event_id}_{station.lower()}.mp3",
        "audioOpus": f"audio/{event_id}_{station.lower()}.opus",
        "speedup": 200,
    }


def write_audio(data: np.ndarray, fs: float, stem: Path) -> None:
    speedup = 200.0
    # Time-compress by resampling: lunar 0.1-1 Hz becomes audible.
    duration = len(data) / fs / speedup
    sr = 22050
    n = max(1, int(duration * sr))
    t_src = np.linspace(0, 1, len(data), endpoint=False)
    t_dst = np.linspace(0, 1, n, endpoint=False)
    audio = np.interp(t_dst, t_src, data)
    # gentle fade and level
    fade = min(sr // 20, n // 8)
    if fade > 1:
        audio[:fade] *= np.linspace(0, 1, fade)
        audio[-fade:] *= np.linspace(1, 0, fade)
    audio = np.clip(audio * 0.85, -1, 1)
    pcm = (audio * 32767.0).astype(np.int16)
    wav_path = stem.with_suffix(".wav")
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-codec:a", "libmp3lame", "-q:a", "5", str(stem.with_suffix(".mp3"))],
        check=True,
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "libopus", "-b:a", "48k", str(stem.with_suffix(".opus"))],
        check=False,
    )
    wav_path.unlink(missing_ok=True)


def west_to_east360(lon_w_or_e: float) -> float:
    return lon_w_or_e % 360.0


def build_events() -> None:
    # Coordinates stored east-positive 0-360. Published west longitudes converted.
    events_spec = [
        {
            "id": "apollo12-lm",
            "name": "Apollo 12 LM impact",
            "type": "artificial_impact",
            "time": "1969-11-20T22:17:18Z",
            "lat": -3.94,
            "lon": west_to_east360(-21.20),
            "depthKm": 0,
            "files": [("S12", "a12_S12.mseed")],
            "notes": "Intrepid ascent stage. Famous long ringing coda. Earth-received time.",
        },
        {
            "id": "apollo13-sivb",
            "name": "Apollo 13 S-IVB impact",
            "type": "artificial_impact",
            "time": "1970-04-15T01:09:41Z",
            "lat": -2.5550,
            "lon": west_to_east360(-27.8875),
            "depthKm": 0,
            "files": [("S12", "a13sivb_S12.mseed")],
            "notes": "LRO-refined S-IVB coordinates.",
        },
        {
            "id": "apollo14-sivb",
            "name": "Apollo 14 S-IVB impact",
            "type": "artificial_impact",
            "time": "1971-02-04T07:40:55Z",
            "lat": -8.1810,
            "lon": west_to_east360(-26.0305),
            "depthKm": 0,
            "files": [("S12", "a14_S12.mseed")],
            "notes": "MVP replay. Recorded at S12 about 37 s after impact. S14 was not yet deployed.",
        },
        {
            "id": "apollo15-sivb",
            "name": "Apollo 15 S-IVB impact",
            "type": "artificial_impact",
            "time": "1971-07-29T20:58:43Z",
            "lat": -1.2897,
            "lon": west_to_east360(-11.8245),
            "depthKm": 0,
            "files": [("S12", "a15sivb_S12.mseed"), ("S14", "a15sivb_S14.mseed")],
            "notes": "Two-station recording.",
        },
        {
            "id": "apollo15-lm",
            "name": "Apollo 15 LM impact",
            "type": "artificial_impact",
            "time": "1971-08-03T03:03:37Z",
            "lat": 26.36,
            "lon": 0.25,
            "depthKm": 0,
            "files": [("S14", "a15lm_S14.mseed"), ("S15", "a15lm_S15.mseed")],
            "notes": "Near the Apollo 15 site.",
        },
        {
            "id": "apollo16-sivb",
            "name": "Apollo 16 S-IVB impact",
            "type": "artificial_impact",
            "time": "1972-04-19T21:02:04Z",
            "lat": 1.9210,
            "lon": west_to_east360(-24.6230),
            "depthKm": 0,
            "files": [("S12", "a16sivb_S12.mseed"), ("S15", "a16sivb_S15.mseed")],
            "notes": "Impact time uncertain by about 4 s after tracking loss.",
        },
        {
            "id": "apollo17-sivb",
            "name": "Apollo 17 S-IVB impact",
            "type": "artificial_impact",
            "time": "1972-12-10T20:32:42Z",
            "lat": -4.1681,
            "lon": west_to_east360(-12.3307),
            "depthKm": 0,
            "files": [("S12", "a17sivb_S12.mseed"), ("S15", "a17sivb_S15.mseed"), ("S16", "a17sivb_S16.mseed")],
            "notes": "Three-station recording.",
        },
        {
            "id": "shallow-1973-03-13",
            "name": "Shallow moonquake 13 Mar 1973",
            "type": "shallow_moonquake",
            "time": "1973-03-13T07:56:10Z",
            "lat": -80.0,
            "lon": west_to_east360(-150.0),
            "depthKm": 100,
            "files": [("S12", "shallow_S12.mseed"), ("S15", "shallow_S15.mseed"), ("S16", "shallow_S16.mseed")],
            "notes": "Nakamura HFT event. Location is the early surface-assumed estimate; depth shown at 100 km per later relocation practice.",
        },
        {
            "id": "deep-a1-1976-01-22",
            "name": "Deep moonquake A1 nest",
            "type": "deep_moonquake",
            "time": "1976-01-22T01:04:00Z",
            "lat": -15.7,
            "lon": west_to_east360(-36.6),
            "depthKm": 867,
            "files": [("S12", "a1_1976_S12.mseed"), ("S16", "a1_1976_S16.mseed")],
            "notes": "A1 nest near 16°S, 37°W, depth ~867 km. Waveforms from the catalogued 1976-01-22 01:04 window.",
        },
        {
            "id": "meteoroid-demo",
            "name": "Meteoroid impact (catalog placeholder)",
            "type": "meteoroid_impact",
            "time": "1972-05-13T08:00:00Z",
            "lat": -1.5,
            "lon": 344.0,
            "depthKm": 0,
            "files": [],
            "notes": "Catalog slot for a natural impact. Drop a processed trace into traces/ to replace the synthetic fallback.",
        },
    ]

    # Representative deep-moonquake nests for the cutaway, even without waveforms.
    nests = [
        {"id": "A1", "lat": -15.7, "lon": west_to_east360(-36.6), "depthKm": 867},
        {"id": "A8", "lat": -25.0, "lon": west_to_east360(-33.0), "depthKm": 900},
        {"id": "A9", "lat": -6.0, "lon": west_to_east360(-20.0), "depthKm": 850},
        {"id": "A20", "lat": 23.0, "lon": west_to_east360(-32.0), "depthKm": 950},
        {"id": "A33", "lat": 7.0, "lon": 117.0, "depthKm": 900},
    ]

    catalog = []
    for spec in events_spec:
        t_event = datetime.fromisoformat(spec["time"].replace("Z", "+00:00"))
        recordings = []
        for station, fname in spec["files"]:
            rec = process_trace(SRC_SEIS / fname, spec["id"], station, t_event)
            if rec:
                recordings.append(rec)
        catalog.append(
            {
                "id": spec["id"],
                "name": spec["name"],
                "type": spec["type"],
                "time": spec["time"],
                "lat": spec["lat"],
                "lon": spec["lon"],
                "depthKm": spec["depthKm"],
                "historic": True,
                "stations": [r["station"] for r in recordings],
                "recordings": recordings,
                "notes": spec["notes"],
            }
        )

    payload = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "longitudeConvention": "east-positive-0-360",
        "latitudeConvention": "planetocentric, north positive",
        "source": "NASA NSSDC impact table + Nakamura/Lognonne published locations; waveforms from EarthScope FDSN XA MHZ where available",
        "events": catalog,
        "deepNests": nests,
        "stations": [
            {"id": "S11", "name": "Apollo 11 PSE", "lat": 0.6732, "lon": 23.4730, "note": "Operated 1969 only"},
            {"id": "S12", "name": "Apollo 12 PSE", "lat": -3.0094, "lon": west_to_east360(-23.4246)},
            {"id": "S14", "name": "Apollo 14 PSE", "lat": -3.6440, "lon": west_to_east360(-17.4775)},
            {"id": "S15", "name": "Apollo 15 PSE", "lat": 26.1341, "lon": 3.6298},
            {"id": "S16", "name": "Apollo 16 PSE", "lat": -8.9754, "lon": 15.4986},
        ],
    }
    (DATA / "events.json").write_text(json.dumps(payload, indent=2) + "\n")
    print(f"wrote {len(catalog)} events")


def main() -> None:
    ensure_dirs()
    build_textures()
    build_gravity()
    build_radar()
    build_ephem()
    build_events()
    print("assets ready in", DATA)


if __name__ == "__main__":
    main()
