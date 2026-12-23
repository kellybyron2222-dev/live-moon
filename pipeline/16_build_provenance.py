#!/usr/bin/env python3
"""Build public/data/provenance.json: machine-verifiable provenance for every shipped dataset.

Inspects (read-only):
  public/data/      shipped files -> bytes + SHA-256 computed here
  raw/, pipeline/raw/  raw sources -> bytes + MD5 computed here
  pipeline/         scripts that produced the shipped files (SHA-256 recorded)
  sources.md        source notes

Nothing is invented: every checksum, byte count and shipped-file entry comes from the files on
disk at run time. Descriptive text (processing steps, verification numbers, caveats) is taken
from the pipeline scripts/READMEs and from the metadata the pipelines wrote
(textures/meta.json, gravity/meta.json, radar/ce4_lpr.json, events.json, traces/*.json,
ephem/spacecraft.json, dsn_config.json). Verification numbers that can be recomputed from the
shipped files are recomputed here and reported with a "recomputed" flag.

Standard library only (Pillow optional, used for recomputing raster spot checks).
Usage: python3 pipeline/16_build_provenance.py
"""
import datetime as dt
import glob
import hashlib
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, "public", "data")
OUT = os.path.join(DATA, "provenance.json")
MAX_BYTES = 100 * 1024

try:
    import numpy as np
    from PIL import Image
    HAVE_PIL = True
except Exception:  # noqa: BLE001
    HAVE_PIL = False


def rel(p):
    return os.path.relpath(p, ROOT)


def utc_mtime(p):
    return dt.datetime.fromtimestamp(os.path.getmtime(p), dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def digest(p, algo):
    h = hashlib.new(algo)
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def raw_entry(path):
    p = os.path.join(ROOT, path)
    if not os.path.isfile(p):
        return {"filename": path, "present": False}
    return {"filename": path, "bytes": os.path.getsize(p), "md5": digest(p, "md5"), "mtime_utc": utc_mtime(p)}


def raw_group(dirpath, pattern, note):
    files = sorted(glob.glob(os.path.join(ROOT, dirpath, pattern)))
    h = hashlib.md5()
    total = 0
    for f in files:
        m = digest(f, "md5")
        h.update((os.path.basename(f) + ":" + m + "\n").encode())
        total += os.path.getsize(f)
    return {"filename": os.path.join(dirpath, pattern) + " (group of %d files)" % len(files),
            "bytes": total, "n_files": len(files),
            "md5": h.hexdigest(),
            "md5_note": "MD5 of the sorted list 'basename:md5' lines of the group",
            "note": note}


def shipped(patterns):
    out = []
    for pat in patterns:
        for p in sorted(glob.glob(os.path.join(DATA, pat))):
            if os.path.isfile(p) and os.path.abspath(p) != os.path.abspath(OUT):
                out.append({"path": "public/data/" + os.path.relpath(p, DATA),
                            "bytes": os.path.getsize(p), "sha256": digest(p, "sha256")})
    return out


def scripts(names):
    out = []
    for n in names:
        p = os.path.join(ROOT, n)
        out.append(n + (" (sha256 " + digest(p, "sha256")[:16] + "...)") if os.path.isfile(p) else n + " (missing)")
    return out


def load(path):
    p = os.path.join(DATA, path)
    return json.load(open(p)) if os.path.exists(p) else None


def mtimes(paths):
    ts = [utc_mtime(os.path.join(ROOT, p)) for p in paths if os.path.isfile(os.path.join(ROOT, p))]
    return ts


# ----------------------------------------------------------------------------- recomputations
def dem_elevation(lat, lon_signed):
    rg = np.asarray(Image.open(os.path.join(DATA, "textures", "ldem_4_rg8.webp")).convert("RGB")).astype(np.int64)
    u16 = rg[..., 0] * 256 + rg[..., 1]
    el = u16 * 0.5 - 10000.0
    H, W = el.shape
    x = int(((lon_signed + 180) % 360) / 360 * W)
    y = int((90 - lat) / 180 * H)
    return float(el[y, x])


def rg8_matches_u16():
    a = np.asarray(Image.open(os.path.join(DATA, "textures", "ldem_4_u16.png"))).astype(np.int64)
    b = np.asarray(Image.open(os.path.join(DATA, "textures", "ldem_4_rg8.webp")).convert("RGB")).astype(np.int64)
    return bool(np.array_equal(a, b[..., 0] * 256 + b[..., 1]))


# ----------------------------------------------------------------------------- datasets
def build():
    tex = load("textures/meta.json") or {}
    grav = load("gravity/meta.json") or {}
    radar = load("radar/ce4_lpr.json") or {}
    events = load("events.json") or {}
    ephem = load("ephem/spacecraft.json") or {}
    dsn = load("dsn_config.json") or {}
    credits = load("credits.json") or {}

    ds = []

    # ---- astronomy_live
    ds.append({
        "id": "astronomy_live",
        "name": "Live lunar geometry: phase, illumination, terminator, libration, sub-Earth and sub-solar points, distance",
        "status": "live",
        "agency_and_citation": "astronomy-engine JS library (Don Cross, MIT license, v2.1.19 per credits.json); computed in the browser for the current clock time. Cross-checked against JPL Horizons (Moon 301) and NASA SVS Dial-a-Moon.",
        "source_urls": ["https://github.com/cosinekitty/astronomy", "https://ssd.jpl.nasa.gov/api/horizons.api",
                        "https://svs.gsfc.nasa.gov/api/dialamoon/"],
        "retrieved_utc": None,
        "retrieved_note": "No data file: values are computed client-side at view time.",
        "raw_files": [raw_entry(p) for p in ["horizons_all_bodies.txt", "hz_obs.txt", "dam.json"]],
        "raw_note": "Reference Horizons and Dial-a-Moon responses saved in the project root during the Dec 7, 2026 source checks.",
        "shipped_files": [],
        "shipped_note": "No shipped data file; implemented in the app source (src/astronomy.ts in the live-moon repo).",
        "pipeline_scripts": [],
        "coordinate_convention": "Planetocentric latitude, east-positive longitude; app stores 0..360 E. Sub-Earth point equals the optical libration (astronomy-engine Libration elon/elat).",
        "processing_steps": [
            "astronomy-engine MoonPhase, Illumination, Libration for the current Date",
            "Rotate Moon->Earth and Moon->Sun vectors from EQJ into the Moon body-fixed frame using astronomy-engine IAU rotation axis angles",
            "Convert body-fixed vectors to selenographic lat/lon for sub-Earth and sub-solar points",
        ],
        "verification_checks": [
            "Repo unit test: sub-Earth lon/lat from the body-fixed rotation matches astronomy-engine Libration elon/elat within 0.05 deg at 2026-12-23T22:00Z",
            "sources.md (Dec 7, 2026 20:00 UTC): Horizons illuminated fraction 1.52% and Dial-a-Moon phase 1.52; Horizons ObsSub-LON 3.576 vs Dial-a-Moon subearth_lon 3.571; Dial-a-Moon subsolar_lon -163.155 = Horizons SunSub-LON 196.845 - 360",
        ],
        "caveats": [
            "Computed ephemeris, not an observation or image of the Moon.",
            "Horizons and Dial-a-Moon cannot be called from the browser (no usable CORS header), so they are reference checks only.",
        ],
    })

    # ---- apollo_seismic_catalog
    cat_raw = ["pipeline/raw/" + f for f in sorted(os.listdir(os.path.join(ROOT, "pipeline", "raw")))
               if not f.startswith(".")] 
    cat_raw = [p for p in cat_raw if os.path.isfile(os.path.join(ROOT, p))]
    counts = events.get("counts", {})
    cols = events.get("events", {}).get("columns", [])
    rows = events.get("events", {}).get("rows", [])
    located = sum(1 for r in rows if "lat" in cols and cols.index("lat") < len(r) and r[cols.index("lat")] is not None)
    ds.append({
        "id": "apollo_seismic_catalog",
        "name": "Apollo Seismic Event Catalog (Weber PDART expanded Nakamura catalog) with locations, deep-moonquake clusters and station positions",
        "status": "historic",
        "agency_and_citation": "Renee C. Weber (NASA MSFC, PDART); original catalog Yosio Nakamura (UT Austin); NASA PDS Geosciences Node. Locations: Nakamura 1979 (shallow), Nakamura 1983 (artificial impacts), Nakamura 2005 (deep clusters), Lognonne et al. 2003, Gagnepian et al. 2006. Stations: EarthScope FDSN station service, network XA.",
        "source_urls": ["https://pds-geosciences.wustl.edu/lunar/urn-nasa-pds-apollo_seismic_event_catalog/data/",
                        "https://service.earthscope.org/fdsnws/station/1/query?network=XA&station=S11,S12,S14,S15,S16&level=station&format=text"],
        "retrieved_utc": min(mtimes(cat_raw)) if cat_raw else None,
        "retrieved_note": "Download time approximated by the raw file modification time (box clock, converted to UTC).",
        "raw_files": [raw_entry(p) for p in cat_raw],
        "shipped_files": shipped(["events.json"]),
        "pipeline_scripts": scripts(["pipeline/03_build_catalog.py", "pipeline/processed_index.json"]),
        "coordinate_convention": json.dumps(events.get("coordinate_convention", {}), ensure_ascii=False),
        "processing_steps": [
            "Parse levent.1008weber.csv event list (1969-1977) and map T2 class codes to event types",
            "Attach artificial-impact locations/times (Nakamura 1983; Apollo 16 S-IVB from Lognonne 2003), shallow-moonquake locations (Nakamura 1979), deep-cluster locations and depths (Nakamura 2005), located impacts/shallow events (Gagnepian 2006, Lognonne 2003)",
            "Convert source longitudes from east-positive -180..+180 to east-positive 0..360 (lon % 360)",
            "Deep-moonquake depth = depth of the event's Nakamura 2005 cluster; impacts depth 0",
            "Attach station coordinates from the EarthScope XA station list; link processed recordings (processed_index.json) to catalog events",
            "Write columnar JSON (events.columns + events.rows)",
        ],
        "verification_checks": [
            "events.json counts: %s events; recomputed located events (lat not null): %d" % (counts.get("events"), located),
            "by_type: " + json.dumps(counts.get("by_type", {})),
            "deep_moonquake_clusters: %s; events_with_recordings: %s" % (counts.get("deep_clusters"), counts.get("events_with_recordings")),
            "Cluster A1 listed at 15.7S, 323.4E, depth 867 km (matches Nakamura 2005 table as recorded in sources.md)",
            "9 artificial impacts present (Nakamura 1983 table lists 8; Apollo 16 S-IVB added from Lognonne 2003)",
        ],
        "caveats": [
            "Times are UTC as recorded on Earth; Nakamura 1983 notes actual times on the Moon were ~1.3 s earlier.",
            "Most events have no published location; unlocated events are stored with null lat/lon.",
            "Deep-moonquake depths are cluster depths, not individual-event depths; some cluster depths are flagged assumed.",
            "Catalog classifications are those of the source catalog; 3,323 events are unclassified.",
        ],
    })

    # ---- apollo_seismic_waveforms_audio
    traces = sorted(glob.glob(os.path.join(DATA, "traces", "*.json")))
    bands, chans, durs = {}, {}, {}
    for t in traces:
        j = json.load(open(t))
        b = "-".join(str(x) for x in j["processing"]["bandpass_hz"]) + " Hz"
        bands[b] = bands.get(b, 0) + 1
        c = "%s.%s@%gHz" % (j["station"], j["channel"], j["sample_rate_hz"])
        chans[c] = chans.get(c, 0) + 1
        d = j["audio"]["audio_duration_s"]
        durs[str(d)] = durs.get(str(d), 0) + 1
    mseed_dir = "pipeline/raw/mseed"
    mseed = sorted(os.listdir(os.path.join(ROOT, mseed_dir))) if os.path.isdir(os.path.join(ROOT, mseed_dir)) else []
    qc_png = sorted(glob.glob(os.path.join(ROOT, "pipeline", "qc", "*.png")))
    trace_keys = {os.path.basename(t)[:-5] for t in traces}
    shipped_chan = {}
    for t in traces:
        jj = json.load(open(t))
        shipped_chan[(jj["event_id"], jj["station"])] = shipped_chan.get((jj["event_id"], jj["station"]), []) + [jj["channel"]]
    dropped_qc, alias_qc = [], []
    for p in qc_png:
        k = os.path.basename(p)[:-4]
        if k in trace_keys:
            continue
        parts = k.split("_")
        sta_i = next((i for i, x in enumerate(parts) if x in ("S11", "S12", "S14", "S15", "S16")), None)
        ev_id = "_".join(parts[:sta_i]) if sta_i else None
        sta = parts[sta_i] if sta_i else None
        ch = parts[sta_i + 1] if sta_i is not None and len(parts) > sta_i + 1 else None
        if ch and ch in shipped_chan.get((ev_id, sta), []):
            alias_qc.append("%s (QC plot of shipped %s_%s, channel %s)" % (k, ev_id, sta, ch))
        else:
            dropped_qc.append(k)
    ds.append({
        "id": "apollo_seismic_waveforms_audio",
        "name": "Apollo Passive Seismic Experiment waveforms: cleaned seismogram traces and sonified audio",
        "status": "historic",
        "agency_and_citation": "Apollo Passive Seismic Experiment (1969-1977), network XA, stations S12/S14/S15/S16, via EarthScope FDSN dataselect; DOI 10.7914/SN/XA_1969.",
        "source_urls": ["https://service.earthscope.org/fdsnws/dataselect/1/query?network=XA&station=S11,S12,S14,S15,S16&start=...&end=..."],
        "retrieved_utc": min(mtimes([mseed_dir + "/" + f for f in mseed])) if mseed else None,
        "retrieved_note": "Download time approximated by the miniSEED file modification times.",
        "raw_files": [raw_entry(mseed_dir + "/" + f) for f in mseed],
        "raw_note": "Some events were downloaded twice under two file-name styles (e.g. a14_sivb.mseed and a14sivb.mseed); all cached files are listed.",
        "shipped_files": shipped(["traces/*.json", "audio/*.opus", "audio/*.mp3"]),
        "pipeline_scripts": scripts(["pipeline/01_download_waveforms.py", "pipeline/events_config.py",
                                     "pipeline/pse_clean.py", "pipeline/02_process_waveforms.py"]),
        "coordinate_convention": "Station positions as in events.json stations[] (planetocentric lat, east-positive lon 0..360). Trace time axis: seconds from start_utc (UTC).",
        "processing_steps": [
            "FDSN request always names stations S11,S12,S14,S15,S16 because network code XA is shared with Earth stations",
            "Merge miniSEED segments per station/channel; inter-segment gaps filled with -1",
            "Gap sentinels (-1 coded gaps and 0-valued dropouts) replaced by linear interpolation; impulsive spikes flagged against a 9-point running median (>10x local robust sigma, 60 s window) and replaced by the 3-point median",
            "Mean + linear detrend; zero-phase Butterworth band-pass, order 4 (sosfiltfilt)",
            "Band-pass per record: " + json.dumps(bands) + " (counts of shipped traces)",
            "Channels used: " + json.dumps(chans),
            "Trace JSON: min/max peak-preserving decimation to 1500 points; amplitude normalised to [-1, 1] by the record peak (digital counts)",
            "Sonification: 200x speed-up by resampling (frequencies x200), resampled to 24 kHz mono; loudness normalisation, tanh soft clip, peak ceiling 0.70 (~-3 dBFS), 0.4 s fade-in / 1 s fade-out; Opus 40 kbps + MP3 64 kbps",
            "Audio durations (s) and counts: " + json.dumps(durs),
            "Visual QC of every candidate station/channel plot (pipeline/qc/*.png) before selection",
        ],
        "verification_checks": [
            "Shipped traces: %d; Opus files: %d; MP3 files: %d" % (len(traces), len(glob.glob(os.path.join(DATA, "audio", "*.opus"))), len(glob.glob(os.path.join(DATA, "audio", "*.mp3")))),
            "Records dropped after visual QC (pipeline/README.md): a17_sivb S14, a17_lm S16, sm_1975_003 S16, dmq_a1_1975_276 S14, a14_lm S12 (gaps or spikes)",
            "QC plots on disk with no shipped trace of that event/station (dropped records): " + json.dumps(dropped_qc),
            "QC plots whose file name differs from the shipped trace name: " + json.dumps(alias_qc),
            "Apollo 14 S-IVB impact window (1971-02-04 07:40:55 UTC) read by ObsPy 1.5.2 as XA.S12.00.MHZ at 6.625 Hz and XA.S12..SHZ at 53 Hz (sources.md)",
        ],
        "caveats": [
            "No seismometer is operating on the Moon: the Apollo PSE network was shut down on Sept 30, 1977. All seismograms are historic recordings.",
            "Audio is a 200x time-compressed, pitch-shifted rendering, not the original lunar frequencies.",
            "Amplitudes are normalised per record, so amplitudes cannot be compared between traces.",
            "Peak-preserving decimation keeps extremes but is not a uniformly sampled series.",
            "Instrument response was not removed; amplitudes are digital counts.",
        ],
    })

    # ---- lroc_color
    lv = tex.get("longitude_convention_verification", {})
    ds.append({
        "id": "lroc_color",
        "name": "LROC color mosaic (2025 color map) from the NASA SVS CGI Moon Kit",
        "status": "static",
        "agency_and_citation": "NASA's Scientific Visualization Studio (Ernie Wright); LROC, NASA/GSFC/Arizona State University.",
        "source_urls": ["https://svs.gsfc.nasa.gov/4720/",
                        "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/lroc_color_2k.jpg"],
        "retrieved_utc": utc_mtime(os.path.join(ROOT, "raw/lmm3/lroc_color_2k.jpg")) if os.path.exists(os.path.join(ROOT, "raw/lmm3/lroc_color_2k.jpg")) else None,
        "retrieved_note": "Approximated by raw file modification time.",
        "raw_files": [raw_entry("raw/lmm3/lroc_color_2k.jpg")],
        "shipped_files": shipped(["textures/lroc_color_2k.webp", "textures/meta.json"]),
        "pipeline_scripts": scripts(["pipeline/10_fetch_sources.py", "pipeline/11_terrain_textures.py", "pipeline/lmm3_common.py", "pipeline/14_verify_assets.py"]),
        "coordinate_convention": "Equirectangular (simple cylindrical), planetocentric latitude, east-positive longitude; 0-degree-centered layout (left edge 180 deg, centre 0 deg); top row north pole. u = ((lon_0_360 + 180) % 360) / 360.",
        "processing_steps": [
            "Download original lroc_color_2k.jpg (2048x1024) from assets.science.nasa.gov (svs.gsfc.nasa.gov/vis/ redirects serve a downscaled 1280x640 JPEG)",
            "Encode as WebP for the globe color texture; record UV mapping in textures/meta.json",
        ],
        "verification_checks": [
            "Source MD5 recorded in textures/meta.json: %s; recomputed MD5 of raw file: %s" % (
                tex.get("source", {}).get("source_md5", {}).get("lroc_color_2k.jpg"),
                digest(os.path.join(ROOT, "raw/lmm3/lroc_color_2k.jpg"), "md5") if os.path.exists(os.path.join(ROOT, "raw/lmm3/lroc_color_2k.jpg")) else None),
            "Color vs LOLA elevation correlation: " + json.dumps(lv.get("color_vs_elevation_correlation", {})),
        ],
        "caveats": [
            "2k (2048x1024) version: ~5.3 km/pixel at the equator; fine detail is not resolved.",
            "Mosaic color balance and lighting are as processed by NASA SVS/LROC.",
        ],
    })

    # ---- lola_elevation
    ce4 = None
    if HAVE_PIL and os.path.exists(os.path.join(DATA, "textures", "ldem_4_rg8.webp")):
        ce4 = dem_elevation(-45.4561, 177.5885)
    checks = lv.get("elevation_checks", [])
    ds.append({
        "id": "lola_elevation",
        "name": "LOLA elevation (displacement map, 4 px/deg) from the NASA SVS CGI Moon Kit",
        "status": "static",
        "agency_and_citation": "NASA's Scientific Visualization Studio (Ernie Wright); LOLA/LRO, NASA GSFC.",
        "source_urls": ["https://svs.gsfc.nasa.gov/4720/",
                        "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/ldem_4_uint.tif"],
        "retrieved_utc": utc_mtime(os.path.join(ROOT, "raw/lmm3/ldem_4_uint.tif")) if os.path.exists(os.path.join(ROOT, "raw/lmm3/ldem_4_uint.tif")) else None,
        "retrieved_note": "Approximated by raw file modification time.",
        "raw_files": [raw_entry("raw/lmm3/ldem_4_uint.tif")],
        "shipped_files": shipped(["textures/ldem_4_rg8.webp", "textures/ldem_4_u16.png", "textures/ldem_4_8bit_preview.webp", "textures/meta.json"]),
        "pipeline_scripts": scripts(["pipeline/10_fetch_sources.py", "pipeline/11_terrain_textures.py", "pipeline/lmm3_common.py", "pipeline/14_verify_assets.py"]),
        "coordinate_convention": "Same equirectangular 0-degree-centered layout as lroc_color. elevation_m = uint16 * 0.5 - 10000 (metres relative to the 1737.4 km reference sphere).",
        "processing_steps": [
            "Read unsigned 16-bit TIFF ldem_4_uint.tif (1440x720, half-metre units relative to radius 1,727,400 m)",
            "Resample native 1440x720 -> 2048x1024 bilinear, periodic in longitude",
            "Write 16-bit PNG (ldem_4_u16.png), RG8 lossless WebP (R = high byte, G = low byte), and an 8-bit preview",
            "App display relief is exaggerated x6 (DATA.md); the decode itself is the LOLA formula",
        ],
        "verification_checks": [
            "Source MD5 recorded in textures/meta.json: %s; recomputed: %s" % (
                tex.get("source", {}).get("source_md5", {}).get("ldem_4_uint.tif"),
                digest(os.path.join(ROOT, "raw/lmm3/ldem_4_uint.tif"), "md5") if os.path.exists(os.path.join(ROOT, "raw/lmm3/ldem_4_uint.tif")) else None),
            "Chang'e-4 landing site (45.4561S, 177.5885E) elevation in textures/meta.json: -5922.5 m; recomputed from shipped RG8 here: %s m; LROC-published value quoted in project notes: -5927 m" % ce4,
            "Elevation checks: " + json.dumps([{k: c.get(k) for k in ("feature", "elevation_m", "pass")} for c in checks], ensure_ascii=False),
            "Global minimum %s; global maximum %s" % (json.dumps(lv.get("global_minimum", {})), json.dumps(lv.get("global_maximum", {}))),
            "RG8 decode equals 16-bit PNG: %s" % (rg8_matches_u16() if HAVE_PIL else "not recomputed (Pillow unavailable)"),
        ],
        "caveats": [
            "4 px/deg grid (~7.6 km/pixel at the equator) resampled to 2048x1024; small craters are smoothed.",
            "Elevations are relative to a 1737.4 km sphere, not the geoid.",
            "ldem_4_u16.png is kept as an offline reference copy and is not needed by the app.",
        ],
    })

    # ---- grail_bouguer
    layers = grav.get("layers", {})
    b = layers.get("grail_bouguer_l600", {})
    c = layers.get("grail_crust_thickness_m1", {})
    reg = grav.get("registration_vs_lola_elevation", {})
    braw = "raw/lmm3/gggrx_0900c_boug_l600.img"
    ds.append({
        "id": "grail_bouguer",
        "name": "GRAIL Bouguer gravity disturbance, GRGM900C truncated to degree 600 (GGGRX_0900C_BOUG_L600)",
        "status": "historic",
        "agency_and_citation": "NASA GRAIL mission, GSFC Level-2 team (Lemoine et al. 2014, GRGM900C); NASA PDS Geosciences Node, GRAIL-L-LGRS-5-RDR-V1.0.",
        "source_urls": ["https://pds-geosciences.wustl.edu/grail/grail-l-lgrs-5-rdr-v1/grail_1001/rsdmap/gggrx_0900c_boug_l600.img"],
        "retrieved_utc": utc_mtime(os.path.join(ROOT, braw)) if os.path.exists(os.path.join(ROOT, braw)) else None,
        "retrieved_note": "Approximated by raw file modification time.",
        "raw_files": [raw_entry(p) for p in [braw, "raw/lmm3/gggrx_0900c_boug_l600.lbl", "raw/lmm3/gggrx_0900c_boug_l600.xml",
                                            "raw/gggrx_0900c_boug_l600.img", "raw/gggrx_0900c_boug_l600.lbl"]],
        "shipped_files": shipped(["gravity/grail_bouguer_l600.webp", "gravity/grail_bouguer_l600_legend.png", "gravity/meta.json"]),
        "pipeline_scripts": scripts(["pipeline/10_fetch_sources.py", "pipeline/12_grail_gravity_crust.py", "pipeline/lmm3_common.py", "pipeline/14_verify_assets.py"]),
        "coordinate_convention": "Source grid columns run 0..360 E (centre longitude 180); resampled onto the 0-degree-centered equirectangular output grid shared with the textures. Units mGal.",
        "processing_steps": [
            "Read PDS image 1441x2880, 8 px/deg, PC_REAL little-endian float32, mGal (crustal density 2500 kg/m^3, reference sphere 1738.0 km per label)",
            "Roll from 0..360 E source layout to the 0-centered output layout; resample to 2048x1024",
            "Colour map: diverging blue-white-red, linear symmetric +/-750 mGal; write legend PNG",
        ],
        "verification_checks": [
            "Label/metadata MD5 %s; recomputed MD5 %s" % (b.get("source", {}).get("md5"), digest(os.path.join(ROOT, braw), "md5") if os.path.exists(os.path.join(ROOT, braw)) else None),
            "Spot checks: " + json.dumps([{k: s.get(k) for k in ("feature", "bouguer_mGal", "pass")} for s in b.get("spot_checks", [])], ensure_ascii=False),
            "Data range mGal: %s; nearside area-weighted mean %s mGal, farside %s mGal" % (b.get("data_range_mGal"), b.get("nearside_area_weighted_mean_mGal"), b.get("farside_area_weighted_mean_mGal")),
            "Registration vs LOLA elevation: " + json.dumps(reg.get("bouguer", {})),
        ],
        "caveats": [
            "Degree-600 truncation smooths short-wavelength anomalies.",
            "Bouguer disturbance depends on the assumed crustal density (2500 kg/m^3) and the LOLA topography correction.",
            "The shipped WebP is a colour rendering; values must be read through the legend, not as raw mGal.",
        ],
    })

    # ---- grail_crustal_thickness
    zraw = "raw/lmm3/GRAILCrustalThicknessArchive.zip"
    ds.append({
        "id": "grail_crustal_thickness",
        "name": "GRAIL crustal thickness, Wieczorek et al. Model 1",
        "status": "historic",
        "agency_and_citation": "Mark A. Wieczorek; GRAIL Crustal Thickness Archive, Zenodo DOI 10.5281/zenodo.997347, BSD-3-Clause; Wieczorek et al. 2013, Science 339, 671-675.",
        "source_urls": ["https://zenodo.org/records/997347",
                        "https://zenodo.org/api/records/997347/files/GRAILCrustalThicknessArchive.zip/content"],
        "retrieved_utc": utc_mtime(os.path.join(ROOT, zraw)) if os.path.exists(os.path.join(ROOT, zraw)) else None,
        "retrieved_note": "Approximated by raw file modification time. Retrieved from the Internet Archive copy of the Zenodo file because zenodo.org returned HTTP 403; MD5 matches Zenodo (pipeline/README_lmm3_assets.md).",
        "raw_files": [raw_entry(zraw), raw_entry("raw/lmm3/grail_crust/GRAILCrustalThicknessArchive/Data/Model1_thick.dat")],
        "shipped_files": shipped(["gravity/grail_crust_thickness_m1.webp", "gravity/grail_crust_thickness_m1_u8.png",
                                  "gravity/grail_crust_thickness_m1_legend.png", "gravity/meta.json"]),
        "pipeline_scripts": scripts(["pipeline/10_fetch_sources.py", "pipeline/12_grail_gravity_crust.py", "pipeline/lmm3_common.py", "pipeline/14_verify_assets.py"]),
        "coordinate_convention": "Source ASCII grid 721x1441, 0.25 deg, (90N, 0E) .. (90S, 360E); resampled onto the 0-degree-centered equirectangular output grid. Units km.",
        "processing_steps": [
            "Extract archive; read Data/Model1_thick.dat (Model 1: average thickness 34 km, porosity 12%, mantle density 3220 kg/m^3, filter lambda 80)",
            "Resample from 0..360 E layout to 0-centered 2048x1024",
            "Colour rendering: viridis, linear 0-70 km (values above 70 km would be clipped; model max below)",
            "Data raster u8 PNG: thickness_km = idx / 255 * 70 (quantisation step 0.275 km)",
        ],
        "verification_checks": [
            "Zip MD5 recorded %s; recomputed %s" % (c.get("source", {}).get("md5_zip"), digest(os.path.join(ROOT, zraw), "md5") if os.path.exists(os.path.join(ROOT, zraw)) else None),
            "Spot checks: " + json.dumps([{k: s.get(k) for k in ("feature", "crust_km", "pass")} for s in c.get("spot_checks", [])], ensure_ascii=False),
            "Data range km %s; area-weighted means %s" % (c.get("data_range_km"), json.dumps(c.get("area_weighted_mean_km", {}))),
            "Registration vs LOLA elevation: " + json.dumps(reg.get("crust", {})),
        ],
        "caveats": [
            "Model-dependent: thickness depends on assumed crustal density/porosity and on the seismic anchor at the Apollo 12/14 area; Models 2-4 in the archive differ.",
            "The u8 raster quantises thickness to 0.275 km steps.",
        ],
    })

    # ---- change4_lpr_radar
    rraw = "raw/lmm3/CE4_LF_62.mat"
    va = radar.get("vertical_axis", {})
    ha = radar.get("horizontal_axis", {})
    ds.append({
        "id": "change4_lpr_radar",
        "name": "Chang'e-4 / Yutu-2 lunar penetrating radar, low-frequency (60 MHz) radargram, Von Karman crater",
        "status": "historic",
        "agency_and_citation": radar.get("attribution", "CNSA / CLEP; dataset compiled by Huaqing Cao (Zenodo, CC-BY-4.0)"),
        "source_urls": ["https://zenodo.org/records/14590856",
                        "https://github.com/Giacomo-Roncoroni/LPR_CE4 (02_create_segy/CE4_coordinates, Yutu-2 path)"],
        "retrieved_utc": utc_mtime(os.path.join(ROOT, rraw)) if os.path.exists(os.path.join(ROOT, rraw)) else None,
        "retrieved_note": "Approximated by raw file modification time. raw/CE4_LF_62.mat (772 B) is a failed earlier download (Zenodo 403 page), not data.",
        "raw_files": [raw_entry(p) for p in [rraw, "raw/lmm3/CE4_coordinates", "raw/CE4_LF_62.mat"]],
        "shipped_files": shipped(["radar/ce4_lpr_radargram.webp", "radar/ce4_lpr_radargram_panel.webp", "radar/ce4_lpr.json"]),
        "pipeline_scripts": scripts(["pipeline/10_fetch_sources.py", "pipeline/13_ce4_radar.py", "pipeline/lmm3_common.py", "pipeline/14_verify_assets.py"]),
        "coordinate_convention": "Ground track: Yutu-2 path in metres relative to the CE-4 lander (LROC: 45.4561S, 177.5885E); lat = lat0 + deg(north/1737400), lon = lon0 + deg(east/(1737400 cos lat0)), east-positive 0..360. Vertical axis: two-way travel time converted to depth.",
        "processing_steps": radar.get("processing", []),
        "verification_checks": [
            "Dataset MD5 recorded %s; recomputed %s" % (radar.get("md5"), digest(os.path.join(ROOT, rraw), "md5") if os.path.exists(os.path.join(ROOT, rraw)) else None),
            "Matrix: %s" % radar.get("file"),
            "Adjacent-trace coherence by sample (ce4_lpr.json): %s" % json.dumps({k: v for k, v in va.get("adjacent_trace_coherence_by_sample", {}).items() if k in ("300", "600", "1000", "1300", "2000")}),
            "Displayed depth range m: %s; zero-time sample %s; velocity %s m/ns" % (va.get("displayed_depth_range_m"), va.get("zero_time_sample"), va.get("velocity_m_per_ns")),
            "Rover path length %s m over %s source points" % (radar.get("ground_track", {}).get("path_length_m"), radar.get("ground_track", {}).get("n_points_source")),
        ],
        "caveats": [
            "Depth is approximate: constant velocity 0.16 m/ns assumed; sample interval 2.5 ns and zero-time sample 260 are assumptions not confirmed by metadata in the .mat file.",
            "Trace spacing is not documented; traces are mapped to the rover path by fractional trace index (even-spacing assumption). " + str(ha.get("trace_spacing_note", "")),
            radar.get("interpretation_caveat", ""),
            "Historic rover survey (2019 onwards), not live.",
        ],
    })

    # ---- spacecraft_ephemeris
    sc = ephem.get("spacecraft", {})
    raw_h = [p for p in ["raw/hdr_-85.txt", "raw/hdr_-152.txt", "raw/hdr_-155.txt", "raw/hdr_-192.txt", "raw/hdr_-193.txt",
                         "raw/spacecraft_2min_with_unix.json", "raw/rng_-155.txt", "raw/rng_-192.txt", "raw/rng_-193.txt"]
             if os.path.exists(os.path.join(ROOT, p))]
    ds.append({
        "id": "spacecraft_ephemeris",
        "name": "Lunar orbiter ephemerides: LRO, Chandrayaan-2, Danuri, ARTEMIS P1/P2 (Moon-fixed)",
        "status": "near-live",
        "agency_and_citation": "NASA/JPL Solar System Dynamics, Horizons system. Horizons IDs: LRO -85, Chandrayaan-2 orbiter -152, Danuri -155, ARTEMIS P1 -192, ARTEMIS P2 -193.",
        "source_urls": ["https://ssd.jpl.nasa.gov/api/horizons.api"],
        "retrieved_utc": ephem.get("generated_utc"),
        "retrieved_note": "generated_utc written into spacecraft.json by fetch_ephem.py. Refreshed daily by .github/workflows/refresh-ephem.yml.",
        "raw_files": [raw_entry(p) for p in raw_h],
        "raw_note": "Horizons replies are not cached by fetch_ephem.py; the raw/ files listed are working queries saved during development of the pipeline.",
        "shipped_files": shipped(["ephem/spacecraft.json"]),
        "pipeline_scripts": scripts(["pipeline/fetch_ephem.py", "pipeline/refresh-ephem.yml"]),
        "coordinate_convention": ephem.get("frame", "") + "; " + ephem.get("axes", ""),
        "processing_steps": [
            "LRO, Chandrayaan-2, Danuri: Horizons OBSERVER table of the Moon seen from the spacecraft gives sub-spacecraft lon/lat (MOON_ME, east-positive) and range; converted to Moon-fixed x,y,z",
            "ARTEMIS P1/P2: Moon-centered ICRF geometric vectors rotated into MOON_ME with an orientation built from Horizons (lunar pole RA/Dec and Moon-Earth direction)",
            "Sample steps: 2 min (LRO, Chandrayaan-2, Danuri), 4 min (ARTEMIS); positions rounded to 0.01 km",
            "Altitude = r - 1737.4 km (spherical Moon); window %s" % json.dumps(ephem.get("window_utc", {})),
            "Reject output if any craft fails, altitudes fall outside plausibility bands, or a spot check disagrees with an independent Horizons query",
        ],
        "verification_checks": [
            "Independent check against fresh Horizons ICRF vectors: all five craft within 7 m (reported by the ephemeris build; limit <= 0.007 km)",
            "Rotation method cross-check on LRO: direct vs rotated sub-spacecraft direction agree ~0.007 deg (~0.2 km at LRO altitude) (fetch_ephem.py docstring)",
            "Sample counts and altitude ranges: " + json.dumps({k: {"n": v.get("n"), "step_s": v.get("step_s"), "alt_km": [v.get("alt_km_min"), v.get("alt_km_max")]} for k, v in sc.items()}),
        ],
        "caveats": [
            "Tracking-fitted trajectory solutions plus Horizons predictions, not real-time telemetry.",
            "Horizons headers (raw/hdr_-*.txt): LRO prediction after 2026-Dec-01/02; Chandrayaan-2 fit through 2026-Dec-07; Danuri tag-up with data through Dec 14; ARTEMIS tracking through 2026-Dec-07. Predictions are valid for ~78 days.",
            "Observer-table quantities are light-time corrected (apparent); spacecraft-Moon light time is milliseconds to < 0.3 s.",
            "Linear interpolation between samples cuts corners; use cubic interpolation.",
        ],
    })

    # ---- dsn_now_live
    snap = dsn.get("sample_snapshot", {})
    dsn_raw = []
    for p in sorted(glob.glob(os.path.join(ROOT, "raw", "dsn_snapshot_*.xml"))):
        dsn_raw.append(raw_entry(rel(p)))
    for p in ["raw/dsn_now_config.xml", "raw/dsn_cms_2020.pdf", "dsn.xml"]:
        if os.path.exists(os.path.join(ROOT, p)):
            dsn_raw.append(raw_entry(p))
    if os.path.isdir(os.path.join(ROOT, "raw", "dsn_archive")):
        dsn_raw.append(raw_group("raw/dsn_archive", "*.xml", "Internet Archive copies of dsn.xml used to confirm lunar target codes"))
    cc = dsn.get("cors_check", {})
    ds.append({
        "id": "dsn_now_live",
        "name": "NASA DSN Now live feed (Deep Space Network antenna activity)",
        "status": "live",
        "agency_and_citation": "NASA/JPL Deep Space Network, DSN Now (eyes.nasa.gov).",
        "source_urls": ["https://eyes.nasa.gov/dsn/data/dsn.xml", "https://eyes.nasa.gov/apps/dsn-now/config.xml"],
        "retrieved_utc": dsn.get("verified_utc"),
        "retrieved_note": "The app fetches the feed directly in the browser; dsn_config.json holds the endpoint, verified lunar target codes and a sample snapshot.",
        "raw_files": dsn_raw,
        "shipped_files": shipped(["dsn_config.json"]),
        "pipeline_scripts": scripts(["pipeline/15_dsn_config.py"]),
        "coordinate_convention": "Not spatial: dish azimuth/elevation in degrees at Goldstone, Madrid, Canberra. Target codes are DSN spacecraft abbreviations.",
        "processing_steps": [
            "Browser polls dsn.xml every %s s (poll_interval_s)" % dsn.get("poll_interval_s"),
            "Parse <station>/<dish>/<target>/<upSignal>/<downSignal>; match target names and signal spacecraft against lunar_targets (case-insensitive)",
            "Show idle_message when no lunar target is present",
        ],
        "verification_checks": [
            "CORS: HTTP %s, Access-Control-Allow-Origin: %s at %s" % (cc.get("http_status"), cc.get("access_control_allow_origin"), dsn.get("verified_utc")),
            "Verified lunar target codes: " + json.dumps({k: v.get("dsn_target_id") for k, v in dsn.get("lunar_targets", {}).items()}),
            "Codes not included: " + json.dumps(dsn.get("lunar_targets_not_included", {}), ensure_ascii=False),
            "Sample snapshot %s: lunar contacts %s" % (snap.get("snapshot_utc"), json.dumps([(x.get("code"), x.get("dish"), x.get("downlink_active")) for x in snap.get("lunar_contacts", [])])),
            "Evidence base: " + json.dumps(dsn.get("target_code_evidence", {}), ensure_ascii=False),
        ],
        "caveats": [
            "DSN schedules passes dynamically; lunar spacecraft are absent from the feed outside their contacts.",
            "Responses carry Cache-Control: max-age=3600, must-revalidate; displayed state can lag by seconds to minutes. Show the XML timestamp.",
            "A DSN contact shows communication with a spacecraft, not its position.",
        ],
    })

    # ---- kaguya_lrs hook
    kdir = os.path.join(ROOT, "raw", "kaguya_lrs")
    kship = shipped(["radar/kaguya*", "radar/lrs*", "kaguya*"])
    if os.path.isdir(kdir) or kship:
        kfiles = []
        for dp, dn, fn in os.walk(kdir):
            for f in sorted(fn):
                kfiles.append(rel(os.path.join(dp, f)))
        main = [p for p in kfiles if not p.startswith("raw/kaguya_lrs/sar05_labels/")
                and "__pycache__" not in p and not p.endswith((".py", ".pyc"))]
        kraw = [raw_entry(p) for p in sorted(main)]
        if os.path.isdir(os.path.join(kdir, "sar05_labels")):
            kraw.append(raw_group("raw/kaguya_lrs/sar05_labels", "*.lbl", "PDS3 labels of SAR 5 km subsurface products (index of available tracks)"))
        labels = {}
        for p in main:
            if p.endswith(".lbl"):
                t = open(os.path.join(ROOT, p), errors="replace").read()
                labels[os.path.basename(p)] = {k: (re.search(r"^%s\s*=\s*\"?([^\"\n]+)" % k, t, re.M) or [None, None])[1]
                                               for k in ("DATA_SET_ID", "PRODUCT_ID", "START_TIME", "STOP_TIME")}
        kscripts = sorted(rel(p) for p in glob.glob(os.path.join(ROOT, "pipeline", "*kaguya*")) + glob.glob(os.path.join(ROOT, "pipeline", "*lrs*"))
                          + glob.glob(os.path.join(kdir, "*.py")))
        ds.append({
            "id": "kaguya_lrs",
            "name": "Kaguya (SELENE) Lunar Radar Sounder subsurface cross sections",
            "status": "historic",
            "shipped": bool(kship),
            "agency_and_citation": "JAXA / SELENE (Kaguya) Lunar Radar Sounder, PDS3 level-5 products.",
            "source_urls": ["https://darts.isas.jaxa.jp/missions/pds/pds_kaguya_en.html"],
            "retrieved_utc": min(mtimes(kfiles)) if kfiles else None,
            "retrieved_note": "Approximated by raw file modification times. Download may still be in progress when this manifest is built.",
            "raw_files": kraw,
            "raw_product_labels": labels,
            "shipped_files": kship,
            "pipeline_scripts": scripts(kscripts),
            "coordinate_convention": "Per-trace sub-spacecraft latitude/longitude and altitude stored in the product header container (labels: latitude/longitude degree, altitude km; delay in micro-sec).",
            "processing_steps": ["Not yet processed into shipped web assets."] if not kship else ["See pipeline scripts listed."],
            "verification_checks": ["Raw files present: %d (including label index)" % len(kfiles)] +
                                   (["No Kaguya LRS files are shipped in public/data yet."] if not kship else []),
            "caveats": [
                "Raw products only; nothing from Kaguya LRS is displayed until processed assets are shipped.",
                "Depth conversion needs an assumed subsurface radar velocity; SAR products give range resolution 25 m/pixel (label note).",
            ],
        })

    # ---- published lunar velocity model (reference, not a downloaded waveform product)
    ds.append({
        "id": "lunar_velocity_model",
        "name": "Published lunar interior velocity model for cutaway layers and predicted P/S travel times",
        "status": "static",
        "agency_and_citation": "Weber et al. (2011), Seismic Detection of the Lunar Core, Science 331, 309-312, doi:10.1126/science.1199375; Garcia et al. (2011), Very preliminary reference Moon model, PEPI 188, 96-113, doi:10.1016/j.pepi.2011.06.015.",
        "source_urls": [
            "https://doi.org/10.1126/science.1199375",
            "https://doi.org/10.1016/j.pepi.2011.06.015",
        ],
        "retrieved_utc": None,
        "retrieved_note": "No raw seismic file: layer radii and velocities are transcribed from the published papers into src/geophysics/interior.ts.",
        "raw_files": [],
        "shipped_files": [],
        "pipeline_scripts": [],
        "coordinate_convention": "Depth measured downward from the mean lunar radius 1737.4 km. Weber 2011 radii: partial-melt boundary 480 km, fluid outer core 330 km, solid inner core 240 km.",
        "processing_steps": [
            "Encode the published layered model in src/geophysics/interior.ts.",
            "Use the model for Interior Cutaway colours, labels, and a 1-D spherical ray tracer.",
            "Predicted P and S arrival markers are model travel times, not picks from the shipped Apollo traces.",
        ],
        "verification_checks": [
            "Layer lookup returns crust at 0 km, upper mantle at 38 km, partial melt below 1257 km depth, fluid outer core with Vs = 0, and solid inner core inside 240 km radius.",
        ],
        "caveats": [
            "Published reference model used for cutaway layers and predicted P/S travel times, not raw seismic picks.",
            "Weber et al. (2011) and Garcia et al. (2011) report different core-radius estimates (about 330 km versus 380 km); this display uses the Weber radii specified for the cutaway.",
            "Crustal Vp/Vs are shown as published ranges; the ray tracer uses representative mid-range crustal velocities.",
        ],
    })

    # ---- other shipped files not assigned to a dataset family
    assigned = {f["path"] for d in ds for f in d["shipped_files"]}
    others = []
    for dp, dn, fn in os.walk(DATA):
        for f in fn:
            p = "public/data/" + os.path.relpath(os.path.join(dp, f), DATA)
            if p not in assigned and os.path.join(dp, f) != OUT:
                others.append({"path": p, "bytes": os.path.getsize(os.path.join(dp, f)), "sha256": digest(os.path.join(dp, f), "sha256")})
    others.sort(key=lambda x: x["path"])

    # MD5 cross-checks against published/recorded values
    md5_checks = []
    recorded = dict(tex.get("source", {}).get("source_md5", {}))
    recorded["gggrx_0900c_boug_l600.img"] = layers.get("grail_bouguer_l600", {}).get("source", {}).get("md5")
    recorded["GRAILCrustalThicknessArchive.zip"] = layers.get("grail_crust_thickness_m1", {}).get("source", {}).get("md5_zip")
    recorded["CE4_LF_62.mat"] = radar.get("md5")
    for name, md5 in recorded.items():
        p = os.path.join(ROOT, "raw", "lmm3", name)
        actual = digest(p, "md5") if os.path.exists(p) else None
        md5_checks.append({"file": "raw/lmm3/" + name, "recorded_md5": md5, "computed_md5": actual, "match": actual == md5})

    return {
        "schema": "live-moon/provenance/v1",
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "pipeline/16_build_provenance.py",
        "purpose": "Full auditability of every dataset: origin, sources, retrieval, checksums, processing, verification and caveats (requested by Byron Kelly; post-MVP feature).",
        "checksum_policy": {
            "raw_files": "MD5 and byte size computed from files on disk in raw/ and pipeline/raw/ at generation time.",
            "shipped_files": "SHA-256 and byte size computed from files in public/data/ at generation time.",
            "retrieved_utc": "Where the pipelines did not record download times, retrieved_utc is approximated by the raw file modification time.",
            "verify": "Recompute md5sum / sha256sum on the listed paths and compare.",
        },
        "status_legend": {
            "live": "Fetched or computed for the current time",
            "near-live": "Pre-baked ephemeris with generation timestamp; tracking-fitted plus predicted",
            "historic": "Archived mission data",
            "static": "Reference map products",
        },
        "honesty": credits.get("honesty"),
        "raw_md5_cross_checks": md5_checks,
        "datasets": ds,
        "other_shipped_files": {"note": "Shipped files not tied to one dataset family (tour text, credits).", "files": others},
        "not_included": credits.get("not_included", []),
    }


def main():
    doc = build()
    txt = json.dumps(doc, indent=1, ensure_ascii=False) + "\n"
    if len(txt.encode()) > MAX_BYTES:
        txt = json.dumps(doc, separators=(",", ":"), ensure_ascii=False) + "\n"
    with open(OUT, "w") as f:
        f.write(txt)
    json.load(open(OUT))
    size = os.path.getsize(OUT)
    print("wrote", rel(OUT), size, "bytes; valid JSON: yes; <= 100 KB:", size <= MAX_BYTES)
    for d in doc["datasets"]:
        print("  %-30s %-9s raw=%-3d shipped=%-3d" % (d["id"], d["status"], len(d["raw_files"]), len(d["shipped_files"])))
    for c in doc["raw_md5_cross_checks"]:
        print("  md5", c["file"], "match" if c["match"] else "MISMATCH", c["computed_md5"])
    print("  other shipped files:", [f["path"] for f in doc["other_shipped_files"]["files"]])
    missing = [r["filename"] for d in doc["datasets"] for r in d["raw_files"] if r.get("present") is False]
    if missing:
        print("  missing raw files:", missing)


if __name__ == "__main__":
    main()
