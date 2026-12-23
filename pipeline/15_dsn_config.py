#!/usr/bin/env python3
"""Build public/data/dsn_config.json for the optional NASA DSN Now downlink indicator.

Fetches https://eyes.nasa.gov/dsn/data/dsn.xml live, records CORS headers, parses the XML,
checks the lunar target codes against NASA DSN Now's own spacecraft list
(https://eyes.nasa.gov/apps/dsn-now/config.xml, saved as raw/dsn_now_config.xml) and against
archived copies of dsn.xml (raw/dsn_archive/, from the Internet Archive), and writes the config.

Standard library only.  Usage: python3 pipeline/15_dsn_config.py
"""
import datetime as dt
import hashlib
import json
import os
import re
import urllib.request
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "public", "data", "dsn_config.json")
ENDPOINT = "https://eyes.nasa.gov/dsn/data/dsn.xml"
CONFIG_XML = "https://eyes.nasa.gov/apps/dsn-now/config.xml"
ORIGIN = "https://kellybyron2222-dev.github.io"
UA = {"User-Agent": "Mozilla/5.0 (live-moon dsn config builder)"}

# Candidate lunar codes. A code is included only if NASA DSN Now's config.xml names it AND it has
# been seen as a target/spacecraft in dsn.xml (live today or in an archived copy).
CANDIDATES = {
    "LRO":  {"name": "Lunar Reconnaissance Orbiter", "agency": "NASA", "spacecraft_id_in_ephem": "lro"},
    "KPLO": {"name": "Danuri (Korea Pathfinder Lunar Orbiter)", "agency": "KARI", "spacecraft_id_in_ephem": "danuri"},
    "THB":  {"name": "ARTEMIS P1 (THEMIS-B)", "agency": "NASA", "spacecraft_id_in_ephem": "artemis_p1"},
    "THC":  {"name": "ARTEMIS P2 (THEMIS-C)", "agency": "NASA", "spacecraft_id_in_ephem": "artemis_p2"},
    "CAPS": {"name": "CAPSTONE", "agency": "NASA", "spacecraft_id_in_ephem": None,
             "note": "Not in spacecraft.json. Horizons (-1176) marks CAPSTONE a completed mission (Jul 2026), yet CAPS appeared on DSN on 2026-12-04 and 2026-12-15 (archived copies)."},
    "CH2O": {"name": "Chandrayaan-2 Orbiter", "agency": "ISRO", "spacecraft_id_in_ephem": "ch2"},
    "CH2":  {"name": "Chandrayaan-2", "agency": "ISRO", "spacecraft_id_in_ephem": "ch2"},
}
# Lunar-related codes that are not current lunar orbiters; listed for transparency, not matched as orbiters.
OTHER_LUNAR_CODES = {
    "EM2": "Human Space Flight: Artemis II (crewed lunar flyby, April 2026; flight over)",
    "LFL": "Lunar Flashlight (Artemis I rideshare, 2022-2023)",
    "CH2L": "Chandrayaan-2 Lander (Vikram), 2019",
}


def utc(ts_ms):
    return dt.datetime.fromtimestamp(int(ts_ms) / 1000, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def now_utc():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch(url):
    req = urllib.request.Request(url, headers=dict(UA, Origin=ORIGIN))
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read()


def parse_dsn(xml_bytes):
    """Return (snapshot_utc, dishes). <station> elements are siblings that precede their <dish> elements."""
    root = ET.fromstring(xml_bytes)
    dishes, station = [], None
    for el in root:
        if el.tag == "station":
            station = {"name": el.get("name"), "friendlyName": el.get("friendlyName")}
        elif el.tag == "dish":
            d = {"station": station["friendlyName"] if station else None, "station_code": station["name"] if station else None,
                 "dish": el.get("name"), "activity": el.get("activity"),
                 "azimuth_deg": el.get("azimuthAngle"), "elevation_deg": el.get("elevationAngle"),
                 "targets": [t.attrib for t in el.findall("target")],
                 "up": [s.attrib for s in el.findall("upSignal")],
                 "down": [s.attrib for s in el.findall("downSignal")]}
            dishes.append(d)
    ts = root.find("timestamp")
    return (utc(ts.text) if ts is not None else None), dishes


def codes_in(xml_text):
    return set(re.findall(r'(?:target name|spacecraft)="([^"]+)"', xml_text))


def ids_for(xml_text, code):
    ids = set(re.findall(r'target name="%s" id="([^"]*)"' % re.escape(code), xml_text))
    ids |= set(i.lstrip("-") for i in re.findall(r'spacecraft="%s" spacecraftID="([^"]*)"' % re.escape(code), xml_text))
    return ids


def main():
    status, hdrs, body = fetch(ENDPOINT)
    fetched = now_utc()
    acao = hdrs.get("access-control-allow-origin")
    cors_ok = status == 200 and acao in ("*", ORIGIN)
    snap_utc, dishes = parse_dsn(body)
    snap_name = "dsn_snapshot_%s.xml" % snap_utc.replace("-", "").replace(":", "")
    with open(os.path.join(RAW, snap_name), "wb") as f:
        f.write(body)

    # config.xml spacecraft list (names are lowercase there; live XML uses uppercase)
    cfg_path = os.path.join(RAW, "dsn_now_config.xml")
    try:
        _, chdrs, cbody = fetch(CONFIG_XML)
        with open(cfg_path, "wb") as f:
            f.write(cbody)
        cfg_lm = chdrs.get("last-modified")
    except Exception as e:  # noqa: BLE001
        print("config.xml fetch failed, using saved copy:", e)
        cfg_lm = None
    cfg_names = {s.get("name").upper(): s.get("friendlyName")
                 for s in ET.parse(cfg_path).getroot().iter("spacecraft")}

    # evidence from archived copies + live + the Dec 7 copy
    evidence = {}
    archive_dir = os.path.join(RAW, "dsn_archive")
    sources = [(os.path.join(archive_dir, f), "archive") for f in sorted(os.listdir(archive_dir))] if os.path.isdir(archive_dir) else []
    old = os.path.join(ROOT, "dsn.xml")
    if os.path.exists(old):
        sources.append((old, "box copy 2026-12-07"))
    sources.append((os.path.join(RAW, snap_name), "live"))
    all_ids = {}
    n_arch = 0
    arch_with_lunar = 0
    LUNAR_ANY = set(CANDIDATES) | set(OTHER_LUNAR_CODES)
    for path, kind in sources:
        text = open(path, errors="replace").read()
        if "<dsn" not in text:
            continue
        n_arch += kind == "archive"
        m = re.search(r"<timestamp>(\d+)</timestamp>", text)
        t = utc(m.group(1)) if m else None
        cs = codes_in(text)
        if kind == "archive" and cs & LUNAR_ANY:
            arch_with_lunar += 1
        for c in cs:
            evidence.setdefault(c, []).append({"snapshot_utc": t, "source": kind, "file": os.path.relpath(path, ROOT)})
            all_ids.setdefault(c, set()).update(ids_for(text, c))

    lunar = {}
    rejected = {}
    for code, meta in CANDIDATES.items():
        in_cfg = code in cfg_names
        seen = evidence.get(code, [])
        if in_cfg and seen:
            arch = [e for e in seen if e["source"] == "archive"]
            live = [e for e in seen if e["source"] == "live"]
            entry = dict(meta)
            entry["dsn_now_friendly_name"] = cfg_names[code]
            entry["dsn_target_id"] = sorted(all_ids.get(code, []))
            entry["verified_by"] = {
                "dsn_now_config_xml": CONFIG_XML,
                "seen_in_live_xml_today": bool(live),
                "archived_dsn_xml_copies_with_this_code": len(arch),
                "archived_snapshot_utc_range": [min(e["snapshot_utc"] for e in arch), max(e["snapshot_utc"] for e in arch)] if arch else None,
            }
            lunar[code] = entry
        else:
            rejected[code] = {"in_dsn_now_config_xml": in_cfg, "dsn_now_friendly_name": cfg_names.get(code),
                              "seen_in_dsn_xml": bool(seen),
                              "reason": "listed by DSN Now but never observed as a target in the live or archived dsn.xml copies checked"
                              if in_cfg else "not listed by DSN Now"}

    # live snapshot summary
    lunar_live = []
    dish_rows = []
    for d in dishes:
        tg = [t.get("name") for t in d["targets"]]
        downs = [{"spacecraft": s.get("spacecraft"), "active": s.get("active") == "true", "band": s.get("band"),
                  "dataRate": s.get("dataRate"), "power_dBm": s.get("power")} for s in d["down"]]
        ups = [{"spacecraft": s.get("spacecraft"), "active": s.get("active") == "true", "band": s.get("band"),
                "power_kW": s.get("power")} for s in d["up"]]
        dish_rows.append({"station": d["station"], "dish": d["dish"], "activity": d["activity"],
                          "targets": tg, "up": ups, "down": downs})
        for c in set(tg) | {s.get("spacecraft") for s in d["down"]} | {s.get("spacecraft") for s in d["up"]}:
            if c in lunar:
                lunar_live.append({"code": c, "station": d["station"], "dish": d["dish"], "activity": d["activity"],
                                   "downlink_active": any(s["spacecraft"] == c and s["active"] for s in downs),
                                   "uplink_active": any(s["spacecraft"] == c and s["active"] for s in ups),
                                   "down_signals": [s for s in downs if s["spacecraft"] == c]})

    doc = {
        "schema": "live-moon/dsn-config/v1",
        "endpoint": ENDPOINT,
        "cors_verified": cors_ok,
        "verified_utc": fetched,
        "cors_check": {
            "request": "GET with header Origin: %s" % ORIGIN,
            "http_status": status,
            "access_control_allow_origin": acao,
            "access_control_allow_methods": hdrs.get("access-control-allow-methods"),
            "content_type": hdrs.get("content-type"),
            "cache_control": hdrs.get("cache-control"),
            "last_modified": hdrs.get("last-modified"),
            "note": "A plain cross-origin GET is a 'simple' request, so the browser only needs Access-Control-Allow-Origin on the GET response. An OPTIONS preflight returned HTTP 403, which does not matter for a plain GET.",
        },
        "poll_interval_s": 60,
        "feed_notes": {
            "update_cadence_observed": "The XML <timestamp> advanced by ~20 s between successive fetches (23:18:28, 23:19:35, 23:19:55, 23:20:16 UTC).",
            "caching": "Responses carried Cache-Control: max-age=3600, must-revalidate. Browsers revalidate with the ETag, but a 60 s poll can still show data up to a few minutes old; show the XML timestamp in the UI.",
            "response_format": "XML (text/xml), ~6 KB",
        },
        "xml_schema": {
            "root": "<dsn>",
            "station": "<station name friendlyName timeUTC timeZoneOffset/>; self-closing sibling placed BEFORE the <dish> elements of that complex (Goldstone gdscc, Madrid mdscc, Canberra cdscc). timeUTC is epoch milliseconds.",
            "dish": "<dish name azimuthAngle elevationAngle windSpeed isMSPA isArray isDDOR activity>; contains 0..n upSignal, 0..n downSignal and 1..n target.",
            "target": "<target name id uplegRange downlegRange rtlt/>; name is the DSN spacecraft code (e.g. KPLO). 'DSN'/'DSS'/'TEST' with id 99 are non-spacecraft activities. rtlt = round-trip light time; -1 when not given.",
            "upSignal": "<upSignal active signalType dataRate frequency band power spacecraft spacecraftID/>; spacecraftID is negative (e.g. -155 for KPLO).",
            "downSignal": "<downSignal active signalType dataRate frequency band power spacecraft spacecraftID/>; a dish can carry several downSignals (e.g. KPLO S-band + X-band). active=\"true\" marks a signal actually flowing.",
            "timestamp": "<timestamp> epoch milliseconds of the snapshot.",
            "matching_rule": "Match lunar_targets keys case-insensitively against target/@name and upSignal|downSignal/@spacecraft.",
        },
        "lunar_targets": lunar,
        "lunar_targets_not_included": rejected,
        "other_lunar_related_codes_seen": {k: v for k, v in OTHER_LUNAR_CODES.items() if k in evidence},
        "target_code_evidence": {
            "dsn_now_config_xml": {"url": CONFIG_XML, "saved_as": "raw/dsn_now_config.xml", "last_modified": cfg_lm,
                                   "spacecraft_names_listed": len(cfg_names)},
            "archived_dsn_xml_copies_checked": n_arch,
            "archived_copies_containing_any_lunar_related_code": arch_with_lunar,
            "archive_source": "Internet Archive copies of https://eyes.nasa.gov/dsn/data/dsn.xml, saved in raw/dsn_archive/",
            "dsn_current_mission_set_pdf": "raw/dsn_cms_2020.pdf (NASA DSN Current Mission Set, July 2020) lists LRO, KPLO, CH2 and THB,C as DSN abbreviations.",
        },
        "idle_message": "No lunar spacecraft appears in the live DSN Now feed right now. That means no Deep Space Network dish is currently downlinking a tracked lunar mission: the DSN schedules passes for each spacecraft, so lunar orbiters show up only during their scheduled contacts. Orbiter positions on the globe still come from the pre-baked JPL Horizons ephemeris.",
        "active_message_template": "{dish} at {station} is in contact with {name} ({code}).",
        "sample_snapshot": {
            "snapshot_utc": snap_utc,
            "fetched_utc": fetched,
            "saved_as": "raw/" + snap_name,
            "bytes": len(body),
            "md5": hashlib.md5(body).hexdigest(),
            "lunar_contacts": lunar_live,
            "lunar_downlink_active": any(c["downlink_active"] for c in lunar_live),
            "dishes": dish_rows,
        },
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote", OUT, os.path.getsize(OUT), "bytes; cors_verified =", cors_ok, "; snapshot", snap_utc)
    print("lunar_targets:", {k: v["dsn_target_id"] for k, v in lunar.items()})
    print("not included:", rejected)
    print("lunar contacts in snapshot:", [(c["code"], c["dish"], c["downlink_active"]) for c in lunar_live])


if __name__ == "__main__":
    main()
