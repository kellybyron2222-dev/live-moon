#!/usr/bin/env python3
"""
Fetch Moon-centered, Moon-fixed (MOON_ME) ephemerides for lunar orbiters from the
JPL Horizons API and write compact JSON for the Live Moon Model web app.

Output: public/data/ephem/spacecraft.json   (standard library only; no pip needed)

Why two query styles
--------------------
Horizons vector tables are inertial only (ICRF / ecliptic), never body-fixed.
For LRO, Chandrayaan-2 and Danuri, Horizons accepts the spacecraft as the
observing center, so an OBSERVER table of the Moon (301) seen from the craft
gives the sub-spacecraft point directly in the lunar cartographic frame:

    COMMAND='301'  CENTER='@-85'  EPHEM_TYPE='OBSERVER'  QUANTITIES='14,20'
    -> ObsSub-LON, ObsSub-LAT (east-positive, MOON_ME), delta (AU)

ARTEMIS P1/P2 (-192/-193) are rejected as observing centers ("cannot find
station file OBSCODE.-192"), so for them we take Moon-centered ICRF geometric
vectors (TIME_TYPE='UT') and rotate them into MOON_ME with a rotation built
from Horizons itself (triad method):
    * lunar north pole direction in ICRF: OBSERVER table, geocenter -> Moon,
      quantity 32 (N.Pole-RA, N.Pole-DC)
    * Moon->Earth direction in ICRF: geometric vector, COMMAND='399',
      CENTER='500@301', with the sub-Earth selenographic lon/lat from the same
      OBSERVER table (quantity 14).
  Verified against the direct sub-spacecraft method for LRO: agreement
  ~0.007 deg (~0.2 km at LRO altitude).

Moon-fixed axes: x = (lon 0, lat 0, mean-Earth direction), y = (lon 90 E),
z = north pole. r = |xyz|, altitude = r - 1737.4 km (Horizons' spherical Moon).

Observer-table quantities are "apparent" (light-time). Spacecraft-Moon light
time is milliseconds for low orbiters and < 0.3 s for ARTEMIS: << 1 km.

If any craft fails, or a spot check disagrees with an independent Horizons
query, the previous output file is left untouched and the script exits non-zero.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request

HORIZONS = "https://ssd.jpl.nasa.gov/api/horizons.api"
AU_KM = 149597870.7
MOON_RADIUS_KM = 1737.4
POS_DECIMALS = 2  # 10 m; far below Horizons/prediction accuracy and display needs
ORIENT_STEP_MIN = 4  # cadence of the ICRF->MOON_ME orientation samples (ARTEMIS path)

# method: "subpoint" = direct sub-spacecraft lon/lat/range; "rotate" = ICRF vectors + rotation
CRAFTS = [
    {"key": "lro", "id": "-85", "name": "LRO", "agency": "NASA",
     "step_min": 2, "method": "subpoint", "alt_band": (10.0, 400.0)},
    {"key": "ch2", "id": "-152", "name": "Chandrayaan-2 Orbiter", "agency": "ISRO",
     "step_min": 2, "method": "subpoint", "alt_band": (10.0, 400.0)},
    {"key": "danuri", "id": "-155", "name": "Danuri (KPLO)", "agency": "KARI",
     "step_min": 2, "method": "subpoint", "alt_band": (10.0, 400.0)},
    {"key": "artemis_p1", "id": "-192", "name": "ARTEMIS P1 (THEMIS-B)", "agency": "NASA",
     "step_min": 4, "method": "rotate", "alt_band": (5.0, 120000.0)},
    {"key": "artemis_p2", "id": "-193", "name": "ARTEMIS P2 (THEMIS-C)", "agency": "NASA",
     "step_min": 4, "method": "rotate", "alt_band": (5.0, 120000.0)},
]

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.normpath(os.path.join(HERE, "..", "public", "data", "ephem", "spacecraft.json"))

MONTHS = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}


# ---------------------------------------------------------------- Horizons I/O
def horizons_get(params: dict, retries: int = 4, timeout: int = 180) -> str:
    url = HORIZONS + "?" + urllib.parse.urlencode(dict(params, format="text", MAKE_EPHEM="YES"))
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "live-moon-model-ephem/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:  # Horizons puts error text in the body
            body = exc.read().decode("utf-8", errors="replace")
            last = f"HTTP {exc.code}: {body.strip()[:300]}"
            if exc.code < 500:
                break
        except Exception as exc:
            last = repr(exc)
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"Horizons request failed: {last}")


def header_value(text: str, key: str) -> str | None:
    for line in text.splitlines():
        if line.startswith(key):
            return line.split(":", 1)[1].strip()
    return None


def table_lines(text: str) -> list[str]:
    if "$$SOE" not in text or "$$EOE" not in text:
        msg = " ".join(l.strip() for l in text.splitlines() if l.strip())[:400]
        raise RuntimeError(f"no ephemeris table in Horizons reply: {msg}")
    block = text.split("$$SOE", 1)[1].split("$$EOE", 1)[0]
    return [l.strip() for l in block.splitlines() if l.strip()]


def parse_calendar(date_part: str, time_part: str) -> int:
    """'2026-Dec-23', '12:00:00' (UTC) -> unix seconds."""
    y, mon, d = date_part.replace("A.D.", "").strip().split("-")
    parts = time_part.split(":")
    hh, mm = parts[0], parts[1]
    ss = parts[2] if len(parts) > 2 else "0"  # Horizons omits seconds on round-minute steps
    t = dt.datetime(int(y), MONTHS[mon], int(d), int(hh), int(mm), int(float(ss)), tzinfo=dt.timezone.utc)
    return int(round(t.timestamp()))


def parse_observer_rows(text: str) -> list[tuple[int, list[float]]]:
    rows = []
    for line in table_lines(text):
        p = line.split()
        rows.append((parse_calendar(p[0], p[1]), [float(v) for v in p[2:]]))
    return rows


def parse_vector_rows(text: str) -> list[tuple[int, list[float]]]:
    """VEC_TABLE=1 default layout: 'JD = A.D. YYYY-Mon-DD HH:MM:SS TDB/UT' then 'X = .. Y = .. Z = ..'."""
    rows, pending = [], None
    num = r"([-+]?\d\.\d+E[-+]\d+)"
    for line in table_lines(text):
        if "=" in line and "X" not in line.split("=")[0][-3:]:
            m = re.search(r"A\.D\.\s+(\S+)\s+(\S+)", line)
            if m:
                pending = parse_calendar(m.group(1), m.group(2))
                continue
        if re.match(r"^\s*X\s*=", line):
            vals = [float(v) for v in re.findall(r"[XYZ]\s*=\s*" + num, line)]
            if pending is None or len(vals) != 3:
                raise RuntimeError(f"unexpected vector row: {line!r}")
            rows.append((pending, vals))
            pending = None
    if not rows:
        raise RuntimeError("no vector rows parsed")
    return rows


def span(start: dt.datetime, stop: dt.datetime, step_min: int) -> dict:
    return {"START_TIME": f"'{fmt_time(start)}'", "STOP_TIME": f"'{fmt_time(stop)}'",
            "STEP_SIZE": f"'{step_min} min'"}


def fmt_time(t: dt.datetime) -> str:
    return t.strftime("%Y-%m-%d %H:%M")


# ------------------------------------------------------------------- geometry
def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def radec_to_vec(ra_deg, dec_deg):
    ra, dec = math.radians(ra_deg), math.radians(dec_deg)
    return [math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)]


def lonlat_to_unit(lon_deg, lat_deg):
    lo, la = math.radians(lon_deg), math.radians(lat_deg)
    return [math.cos(la) * math.cos(lo), math.cos(la) * math.sin(lo), math.sin(la)]


def unit_to_lonlat(v):
    u = unit(v)
    lat = math.degrees(math.asin(max(-1.0, min(1.0, u[2]))))
    lon = math.degrees(math.atan2(u[1], u[0])) % 360.0
    return lon, lat


def triad(pairs):
    """Rotation matrix M with v_body = M v_inertial, from two (inertial, body) direction pairs."""
    (a_i, a_b), (b_i, b_b) = pairs

    def basis(a, b):
        t1 = unit(a)
        t2 = unit(cross(a, b))
        return [t1, t2, cross(t1, t2)]

    T, R = basis(a_b, b_b), basis(a_i, b_i)
    return [[sum(T[k][i] * R[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def matvec(m, v):
    return [dot(r, v) for r in m]


def slerp_matrix_apply(orient, t_unix, v):
    """Rotate v by the orientation interpolated (via quaternion slerp) between bracketing samples."""
    ts = [o[0] for o in orient]
    if t_unix <= ts[0]:
        return matvec(orient[0][1], v)
    if t_unix >= ts[-1]:
        return matvec(orient[-1][1], v)
    j = max(i for i in range(len(ts)) if ts[i] <= t_unix)
    if ts[j] == t_unix:
        return matvec(orient[j][1], v)
    f = (t_unix - ts[j]) / (ts[j + 1] - ts[j])
    q0, q1 = mat_to_quat(orient[j][1]), mat_to_quat(orient[j + 1][1])
    return matvec(quat_to_mat(quat_slerp(q0, q1, f)), v)


def mat_to_quat(m):
    tr = m[0][0] + m[1][1] + m[2][2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        q = [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, 0.25 * s]
    elif m[0][0] > m[1][1] and m[0][0] > m[2][2]:
        s = math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2
        q = [0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s]
    elif m[1][1] > m[2][2]:
        s = math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2
        q = [(m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s]
    else:
        s = math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2
        q = [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s, (m[1][0] - m[0][1]) / s]
    return unit(q)


def quat_to_mat(q):
    x, y, z, w = q
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]


def quat_slerp(a, b, f):
    d = dot(a, b)
    if d < 0:
        b, d = [-c for c in b], -d
    if d > 0.9995:
        return unit([x + f * (y - x) for x, y in zip(a, b)])
    th = math.acos(max(-1.0, min(1.0, d)))
    s = math.sin(th)
    return [(math.sin((1 - f) * th) * x + math.sin(f * th) * y) / s for x, y in zip(a, b)]


# ---------------------------------------------------------------- fetch paths
def fetch_subpoint(craft, start, stop, at_unix: int | None = None):
    """Direct sub-spacecraft lon/lat/range. Returns (rows[(unix, x, y, z)], frame_header)."""
    p = {"EPHEM_TYPE": "OBSERVER", "COMMAND": "'301'", "CENTER": f"'@{craft['id']}'",
         "QUANTITIES": "'14,20'", "ANG_FORMAT": "'DEG'", "EXTRA_PREC": "'YES'", "TIME_DIGITS": "'SECONDS'"}
    if at_unix is None:
        p.update(span(start, stop, craft["step_min"]))
    else:
        t = dt.datetime.fromtimestamp(at_unix, dt.timezone.utc)
        p["TLIST"] = f"'{t.strftime('%Y-%m-%d %H:%M:%S')}'"
    text = horizons_get(p)
    out = []
    for t, vals in parse_observer_rows(text):
        lon, lat, delta_au = vals[0] % 360.0, vals[1], vals[2]
        r = delta_au * AU_KM
        out.append((t, [r * c for c in lonlat_to_unit(lon, lat)]))
    return out, header_value(text, "Target pole/equ")


def fetch_orientation(start, stop):
    """ICRF -> MOON_ME rotation matrices sampled every ORIENT_STEP_MIN minutes."""
    obs = horizons_get({"EPHEM_TYPE": "OBSERVER", "COMMAND": "'301'", "CENTER": "'500@399'",
                        "QUANTITIES": "'14,32'", "ANG_FORMAT": "'DEG'", "EXTRA_PREC": "'YES'",
                        "TIME_DIGITS": "'SECONDS'", **span(start, stop, ORIENT_STEP_MIN)})
    earth = parse_vector_rows(horizons_get({
        "EPHEM_TYPE": "VECTORS", "COMMAND": "'399'", "CENTER": "'500@301'", "OUT_UNITS": "'KM-S'",
        "REF_PLANE": "'FRAME'", "REF_SYSTEM": "'ICRF'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'1'",
        "TIME_TYPE": "'UT'", **span(start, stop, ORIENT_STEP_MIN)}))
    orows = parse_observer_rows(obs)
    if [r[0] for r in orows] != [r[0] for r in earth]:
        raise RuntimeError("orientation tables have mismatched time tags")
    orient = []
    for (t, vals), (_, e_vec) in zip(orows, earth):
        sub_lon, sub_lat, pole_ra, pole_dec = vals[0], vals[1], vals[2], vals[3]
        pole = radec_to_vec(pole_ra, pole_dec)
        orient.append((t, triad([(pole, [0.0, 0.0, 1.0]), (e_vec, lonlat_to_unit(sub_lon, sub_lat))])))
    return orient, header_value(obs, "Target pole/equ")


def fetch_rotated(craft, start, stop, orient):
    rows = parse_vector_rows(horizons_get({
        "EPHEM_TYPE": "VECTORS", "COMMAND": f"'{craft['id']}'", "CENTER": "'500@301'", "OUT_UNITS": "'KM-S'",
        "REF_PLANE": "'FRAME'", "REF_SYSTEM": "'ICRF'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'1'",
        "TIME_TYPE": "'UT'", **span(start, stop, craft["step_min"])}))
    return [(t, slerp_matrix_apply(orient, t, v)) for t, v in rows]


def build_craft(craft, rows, frame):
    step_s = craft["step_min"] * 60
    samples, alts = [], []
    for a, b in zip(rows, rows[1:]):
        if b[0] - a[0] != step_s:
            raise RuntimeError(f"unexpected time step {b[0] - a[0]} s (expected {step_s})")
    for t, xyz in rows:
        r = math.sqrt(sum(c * c for c in xyz))
        alts.append(r - MOON_RADIUS_KM)
        # Uniform grid: time is implicit (t_start + i*step_s), which keeps the file well under 1 MB.
        samples.append([round(xyz[0], POS_DECIMALS), round(xyz[1], POS_DECIMALS), round(xyz[2], POS_DECIMALS)])
    lo, hi = craft["alt_band"]
    bad = [a for a in alts if not (lo <= a <= hi)]
    if bad:
        raise RuntimeError(f"{len(bad)} samples outside plausible altitude band {craft['alt_band']} km "
                           f"(min {min(alts):.1f}, max {max(alts):.1f})")
    return {"id": craft["id"], "name": craft["name"], "agency": craft["agency"],
            "method": ("Horizons sub-spacecraft point (Moon seen from spacecraft)" if craft["method"] == "subpoint"
                       else "Horizons Moon-centered ICRF vectors rotated to MOON_ME"),
            "step_s": step_s, "frame_header": frame, "n": len(samples),
            "t_start": rows[0][0], "t_end": rows[-1][0],
            "alt_km_min": round(min(alts), 3), "alt_km_max": round(max(alts), 3),
            "samples": samples}


def raw_reference(craft, t_unix, orient_at):
    """Independent reference Moon-fixed position at t_unix from fresh Horizons queries."""
    if craft["method"] == "subpoint":
        rows, _ = fetch_subpoint(craft, None, None, at_unix=t_unix)
        return rows[0][1], "direct sub-spacecraft point"
    t = dt.datetime.fromtimestamp(t_unix, dt.timezone.utc)
    tl = {"TLIST": f"'{t.strftime('%Y-%m-%d %H:%M:%S')}'"}
    v = parse_vector_rows(horizons_get({
        "EPHEM_TYPE": "VECTORS", "COMMAND": f"'{craft['id']}'", "CENTER": "'500@301'", "OUT_UNITS": "'KM-S'",
        "REF_PLANE": "'FRAME'", "REF_SYSTEM": "'ICRF'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'1'",
        "TIME_TYPE": "'UT'", **tl}))[0][1]
    return matvec(orient_at(t_unix), v), "ICRF vector rotated with orientation recomputed at that time"


def orientation_at_time(t_unix):
    t = dt.datetime.fromtimestamp(t_unix, dt.timezone.utc)
    tl = {"TLIST": f"'{t.strftime('%Y-%m-%d %H:%M:%S')}'"}
    vals = parse_observer_rows(horizons_get({
        "EPHEM_TYPE": "OBSERVER", "COMMAND": "'301'", "CENTER": "'500@399'", "QUANTITIES": "'14,32'",
        "ANG_FORMAT": "'DEG'", "EXTRA_PREC": "'YES'", **tl}))[0][1]
    e = parse_vector_rows(horizons_get({
        "EPHEM_TYPE": "VECTORS", "COMMAND": "'399'", "CENTER": "'500@301'", "OUT_UNITS": "'KM-S'",
        "REF_PLANE": "'FRAME'", "REF_SYSTEM": "'ICRF'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'1'",
        "TIME_TYPE": "'UT'", **tl}))[0][1]
    return triad([(radec_to_vec(vals[2], vals[3]), [0.0, 0.0, 1.0]), (e, lonlat_to_unit(vals[0], vals[1]))])


# --------------------------------------------------------------------- output
def dumps_compact(doc: dict) -> str:
    """Header fields one per line, one sample row per line: compact and git-diff friendly."""
    out = ["{"]
    for k, v in doc.items():
        if k != "spacecraft":
            out.append(f" {json.dumps(k)}: {json.dumps(v, separators=(',', ':'))},")
    out.append(' "spacecraft": {')
    keys = list(doc["spacecraft"].keys())
    for i, key in enumerate(keys):
        sc = doc["spacecraft"][key]
        out.append(f"  {json.dumps(key)}: {{")
        for k, v in sc.items():
            if k != "samples":
                out.append(f"   {json.dumps(k)}: {json.dumps(v)},")
        out.append('   "samples": [')
        out.append(",\n".join("    " + json.dumps(s, separators=(",", ":")) for s in sc["samples"]))
        out.append("   ]")
        out.append("  }" + ("," if i < len(keys) - 1 else ""))
    out.append(" }")
    out.append("}")
    return "\n".join(out) + "\n"


def strip_volatile(doc):
    return {k: v for k, v in doc.items() if k != "generated_utc"}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--days-back", type=float, default=2.0)
    ap.add_argument("--days-forward", type=float, default=7.0)
    ap.add_argument("--now", help="override 'now' (UTC, 'YYYY-MM-DD HH:MM'), for testing")
    ap.add_argument("--no-spot-check", action="store_true")
    ap.add_argument("--max-bytes", type=int, default=1_000_000)
    args = ap.parse_args()

    now = (dt.datetime.strptime(args.now, "%Y-%m-%d %H:%M").replace(tzinfo=dt.timezone.utc)
           if args.now else dt.datetime.now(dt.timezone.utc))
    # Snap 'now' down to the 30-min orientation grid so every craft shares identical time tags.
    grid = math.lcm(*(c["step_min"] for c in CRAFTS), ORIENT_STEP_MIN)
    now = now.replace(minute=now.minute - now.minute % grid, second=0, microsecond=0)
    start = now - dt.timedelta(days=args.days_back)
    stop = now + dt.timedelta(days=args.days_forward)
    print(f"Window (UTC): {fmt_time(start)} -> {fmt_time(stop)}  (now snapped to {fmt_time(now)})")

    results, failures, orient = {}, {}, None
    if any(c["method"] == "rotate" for c in CRAFTS):
        try:
            orient, _ = fetch_orientation(start, stop)
            print(f"  orientation ICRF->MOON_ME: {len(orient)} samples @ {ORIENT_STEP_MIN} min")
        except Exception as exc:
            print(f"  FAIL orientation: {exc}", file=sys.stderr)
            failures["orientation"] = str(exc)

    for craft in CRAFTS:
        try:
            if craft["method"] == "subpoint":
                rows, frame = fetch_subpoint(craft, start, stop)
            else:
                if orient is None:
                    raise RuntimeError("orientation unavailable")
                rows, frame = fetch_rotated(craft, start, stop, orient), "MOON_ME (derived)"
            results[craft["key"]] = build_craft(craft, rows, frame)
            d = results[craft["key"]]
            print(f"  OK   {craft['key']:11s} ({craft['id']:>5s}) {d['n']:5d} samples @ {craft['step_min']:>2d} min, "
                  f"alt {d['alt_km_min']:.1f}..{d['alt_km_max']:.1f} km")
        except Exception as exc:
            failures[craft["key"]] = str(exc)
            print(f"  FAIL {craft['key']:11s} ({craft['id']:>5s}) {exc}", file=sys.stderr)

    if failures:
        print(f"{len(failures)} failure(s); leaving previous {args.out} untouched", file=sys.stderr)
        return 1

    if not args.no_spot_check:
        print("Spot checks: stored sample vs independent fresh Horizons query at the sample nearest now")
        ok = True
        for craft in CRAFTS:
            d = results[craft["key"]]
            i = int(round((now.timestamp() - d["t_start"]) / d["step_s"]))
            t_s = d["t_start"] + i * d["step_s"]
            xyz = d["samples"][i]
            ref, how = raw_reference(craft, t_s, orientation_at_time)
            r_s, r_r = math.sqrt(sum(c * c for c in xyz)), math.sqrt(sum(c * c for c in ref))
            lon_s, lat_s = unit_to_lonlat(xyz)
            lon_r, lat_r = unit_to_lonlat(ref)
            dist = math.sqrt(sum((a - b) ** 2 for a, b in zip(xyz, ref)))
            good = dist < 1.0
            ok &= good
            ts = dt.datetime.fromtimestamp(t_s, dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            print(f"  {'OK ' if good else 'BAD'} {craft['key']:11s} {ts} UTC  stored XYZ {[round(c, 3) for c in xyz]} "
                  f"lat {lat_s:.4f} lon {lon_s:.4f} alt {r_s - MOON_RADIUS_KM:.3f} km | ref ({how}) "
                  f"lat {lat_r:.4f} lon {lon_r:.4f} alt {r_r - MOON_RADIUS_KM:.3f} km | |diff| {dist:.4f} km")
        # rotation self-check: apply the rotation path to LRO and compare with its direct sub-point
        try:
            lro = next(c for c in CRAFTS if c["key"] == "lro")
            dl = results["lro"]
            i = int(round((now.timestamp() - dl["t_start"]) / dl["step_s"]))
            t_unix = dl["t_start"] + i * dl["step_s"]
            direct = dl["samples"][i]
            t = dt.datetime.fromtimestamp(t_unix, dt.timezone.utc)
            v = parse_vector_rows(horizons_get({
                "EPHEM_TYPE": "VECTORS", "COMMAND": "'-85'", "CENTER": "'500@301'", "OUT_UNITS": "'KM-S'",
                "REF_PLANE": "'FRAME'", "REF_SYSTEM": "'ICRF'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'1'",
                "TIME_TYPE": "'UT'", "TLIST": f"'{t.strftime('%Y-%m-%d %H:%M:%S')}'"}))[0][1]
            rot = slerp_matrix_apply(orient, t_unix, v)
            dist = math.sqrt(sum((a - b) ** 2 for a, b in zip(direct, rot)))
            ang = math.degrees(math.acos(max(-1, min(1, dot(unit(direct), unit(rot))))))
            good = dist < 2.0
            ok &= good
            print(f"  {'OK ' if good else 'BAD'} rotation cross-check on LRO at "
                  f"{t.strftime('%Y-%m-%d %H:%M:%S')} UTC: direct vs rotated differ by {dist:.3f} km ({ang:.5f} deg)")
        except Exception as exc:
            ok = False
            print(f"  BAD rotation cross-check failed: {exc}")
        if not ok:
            print("spot check failed; leaving previous output untouched", file=sys.stderr)
            return 2

    doc = {
        "schema": "live-moon/spacecraft-ephem/v1",
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "NASA/JPL Horizons API https://ssd.jpl.nasa.gov/api/horizons.api",
        "status": "near-live: tracking-fitted trajectory solutions plus Horizons predictions; not real-time telemetry",
        "frame": "Moon body-fixed MOON_ME (DE421 mean-Earth/polar-axis lunar cartographic frame used by Horizons; east-positive)",
        "axes": "x: lon 0 lat 0 (mean-Earth direction); y: lon 90E lat 0; z: north pole; right-handed; km",
        "longitude": "east-positive, 0-360 deg",
        "units": {"position": "km", "time": "unix seconds (UTC)", "altitude": "km above sphere of radius moon_radius_km"},
        "moon_radius_km": MOON_RADIUS_KM,
        "window_utc": {"start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "end": stop.strftime("%Y-%m-%dT%H:%M:%SZ")},
        "sample_columns": ["x_km", "y_km", "z_km"],
        "sample_time": "samples are on a uniform grid: unix_s of sample i = t_start + i * step_s",
        "derived_columns": "r_km = sqrt(x^2+y^2+z^2); alt_km = r_km - moon_radius_km; lat = asin(z/r); lon = atan2(y,x) mod 360",
        "interpolation": "Moon-fixed positions; 2 min steps for LRO/Chandrayaan-2/Danuri, 4 min for ARTEMIS (low perilune passes). Use cubic (Catmull-Rom/Hermite) interpolation; linear cuts corners.",
        "spacecraft": {c["key"]: results[c["key"]] for c in CRAFTS},
    }
    text = dumps_compact(doc)
    json.loads(text)
    size = len(text.encode("utf-8"))
    if size > args.max_bytes:
        print(f"output {size} bytes exceeds budget {args.max_bytes}; not writing", file=sys.stderr)
        return 3

    out = os.path.abspath(args.out)
    if os.path.exists(out):
        try:
            with open(out, encoding="utf-8") as f:
                old = json.load(f)
            if strip_volatile(old) == strip_volatile(json.loads(text)):
                print(f"No data change vs existing {args.out}; leaving it untouched")
                return 0
        except Exception:
            pass
    os.makedirs(os.path.dirname(out), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(out), suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.chmod(tmp, 0o644)
    os.replace(tmp, out)
    print(f"Wrote {args.out} ({size} bytes, {size / 1024:.1f} KiB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
