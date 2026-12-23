#!/usr/bin/env python3
"""Kaguya (SELENE) Lunar Radar Sounder (LRS) subsurface radargrams -> web assets.

Source: JAXA DARTS PDS3 archive, dataset SLN-L-LRS-5-SNDR-SS-SAR05-POWER-V1.0
("SELENE MOON LRS 5 SOUNDER SUBSURFACE SAR 05KM POWER V1.0", L2DB id SDR_Bscan_SAR05km):
processed subsurface B-scan (SAR, 5 km synthetic aperture) images, 8-bit DN, 25 m/pixel in range,
with a per-trace header (time, delay, sub-spacecraft lat/lon, altitude, distance to range 0).

Tracks used (selected by screening 6 mare-crossing passes; see README notes):
  * LRS_SAR05KM_20080318114859  Mare Crisium   (~59 E, descending)
  * LRS_SAR05KM_20080709001025  Mare Serenitatis (~17 E, ascending)

Processing (all derived from the real JAXA files; no synthetic data):
  1. DN -> echo power: P[dB] = (255-DN)*(Pmax-Pmin)/255 + Pmin   (label NOTE)
  2. Surface pick per trace = row of maximum power after 9-trace along-track smoothing;
     picks > 12 rows from the 101-trace median are replaced by that median (dropout/clutter guards);
     parabolic sub-row refinement.
  3. Surface flattening: each trace shifted so the picked surface is at a common row (linear interpolation).
  4. Along-track power averaging of DEC traces (linear power) for display.
  5. Mild depth gain (subtract 0.6 x smoothed row-median profile), percentile stretch, warm-white palette.

Depth axis: APPARENT depth (vacuum), d_app = (row - surface_row) * 25 m. Real depth = d_app / sqrt(eps_r).

Outputs:
  ../raw/kaguya_lrs/                         raw .img/.lbl + MD5SUMS
  ../public/data/radar/kaguya_lrs.json
  ../public/data/radar/kaguya_lrs_radargram.webp        data panels only (texture use)
  ../public/data/radar/kaguya_lrs_radargram_panel.webp  annotated (distance, apparent depth, reflector zones)
  qc/kaguya_lrs_qc.png
"""
import datetime as dt
import hashlib
import json
import os
import re
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import map_coordinates, median_filter, uniform_filter1d

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
RAW = os.path.join(ROOT, "raw", "kaguya_lrs")
DST = os.path.join(ROOT, "public", "data", "radar")
QC = os.path.join(HERE, "qc")
BASE = "https://data.darts.isas.jaxa.jp/pub/pds3/sln-l-lrs-5-sndr-ss-sar05-power-v1.0/"
DATASET_PAGE = "https://darts.isas.jaxa.jp/en/datasets/darts:sln-l-lrs-5-sndr-ss-sar05-power-v1.0/"
FORMAT_DOC = BASE + "20080501/document/LRS_Format_en_V01.pdf"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONTB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MOON_R_KM = 1737.4
RANGE_PIXEL_M = 25.0          # from label: "The range resolution is 25 m/pixel" (sampling; LRS vacuum range resolution ~75 m)
EPS_R_ASSUMED = 4.0           # ASSUMED bulk relative permittivity for the illustrative real-depth scale
BUDGET = 3 * 1024 * 1024

TRACKS = [
    dict(id="crisium", product="LRS_SAR05KM_20080318114859", day="20080318", region="Mare Crisium",
         disp_lat=(-2.0, 36.0), mare_lat=(9.0, 25.0)),
    dict(id="serenitatis", product="LRS_SAR05KM_20080709001025", day="20080709", region="Mare Serenitatis",
         disp_lat=(4.0, 46.0), mare_lat=(17.0, 36.0)),
]
UP_M, DOWN_M = 150.0, 2500.0   # displayed apparent-depth window relative to picked surface
DEC = 8                        # traces averaged per display column
PANEL_W = 1800


def md5(p):
    h = hashlib.md5()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    tmp = path + ".part"
    with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    os.replace(tmp, path)


def read_lbl(p):
    t = open(p).read()
    d = {}
    for k in ["RECORD_BYTES", "FILE_RECORDS", "LINE_SAMPLES", "LINES", "START_TIME", "STOP_TIME", "PRODUCT_ID",
              "DATA_SET_ID", "INSTRUMENT_MODE_ID"]:
        d[k] = re.search(r"^\s*" + k + r"\s*=\s*\"?([^\"\n]+)\"?", t, re.M).group(1).strip()
    m = re.search(r"Pmax\s*=\s*([-\d.]+),\s*Pmin\s*=\s*([-\d.]+)", t)
    d["Pmax"], d["Pmin"] = float(m.group(1)), float(m.group(2))
    d["range_pixel_m"] = float(re.search(r"range resolution is\s*([\d.]+)\s*m/pixel", t).group(1))
    d["image_record"] = int(re.search(r"\^IMAGE\s*=\s*\(\"[^\"]+\",\s*(\d+)\)", t).group(1))
    for k in ["RECORD_BYTES", "FILE_RECORDS", "LINE_SAMPLES", "LINES"]:
        d[k] = int(d[k])
    return d


def read_sar(img_path, lbl_path):
    L = read_lbl(lbl_path)
    b = open(img_path, "rb").read()
    rb, ns, nl = L["RECORD_BYTES"], L["LINE_SAMPLES"], L["LINES"]
    assert len(b) == rb * L["FILE_RECORDS"], (len(b), rb * L["FILE_RECORDS"])
    hbytes = (L["image_record"] - 1) * rb
    assert hbytes == 55 * ns, (hbytes, ns)
    dtype = np.dtype([("t", "S23"), ("delay", "<f4"), ("step", "<u2"), ("lat", "<f4"), ("lon", "<f4"),
                      ("alt", "<f4"), ("d0", "<f4"), ("ti", "S10")])
    H = np.frombuffer(b[:hbytes], dtype=dtype, count=ns)
    img = np.frombuffer(b[hbytes:], dtype=np.uint8).reshape(nl, ns)
    assert abs(L["range_pixel_m"] - RANGE_PIXEL_M) < 1e-6
    return L, H, img


def pick_surface(pdb):
    ps = uniform_filter1d(pdb, 9, axis=1)
    s = ps.argmax(axis=0)
    sm = median_filter(s, 101)
    replaced = np.abs(s - sm) > 12
    s = np.where(replaced, sm, s)
    nl = pdb.shape[0]
    sj = np.clip(s, 1, nl - 2)
    cols = np.arange(len(sj))
    y0, y1, y2 = ps[sj - 1, cols], ps[sj, cols], ps[sj + 1, cols]
    den = y0 - 2 * y1 + y2
    off = np.where(np.abs(den) > 1e-6, 0.5 * (y0 - y2) / np.where(np.abs(den) > 1e-6, den, 1.0), 0.0)
    return sj + np.clip(off, -1, 1), replaced


def flatten(pdb, s, up_rows, down_rows):
    nl = pdb.shape[0]
    rows = np.arange(-up_rows, down_rows)
    base = np.floor(s).astype(int)
    frac = (s - base)[None, :]
    i0 = np.clip(base[None, :] + rows[:, None], 0, nl - 1)
    i1 = np.clip(i0 + 1, 0, nl - 1)
    a = np.take_along_axis(pdb, i0, axis=0)
    b = np.take_along_axis(pdb, i1, axis=0)
    return a * (1 - frac) + b * frac


def cumulative_km(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    dla, dlo = np.diff(la), np.diff(lo)
    h = np.sin(dla / 2) ** 2 + np.cos(la[:-1]) * np.cos(la[1:]) * np.sin(dlo / 2) ** 2
    seg = 2 * MOON_R_KM * np.arcsin(np.sqrt(h))
    return np.concatenate([[0.0], np.cumsum(seg)])


def warm_palette(g):
    """g in [0,1] -> RGB uint8, black -> warm white (dark-theme friendly)."""
    t = np.clip(g, 0, 1)[..., None]
    stops_t = np.array([0.0, 0.35, 0.7, 1.0])
    stops_c = np.array([[4, 6, 12], [70, 62, 60], [190, 170, 140], [255, 248, 230]], dtype=float)
    out = np.stack([np.interp(t[..., 0], stops_t, stops_c[:, k]) for k in range(3)], axis=-1)
    return out.astype(np.uint8)


def lola_sampler():
    dem = np.array(Image.open(os.path.join(ROOT, "raw", "lmm3", "ldem_4_uint.tif"))).astype(float) * 0.5 - 10000.0
    Hh, Ww = dem.shape

    def f(lat, lon):
        x = ((np.asarray(lon) + 180.0) % 360.0) / 360.0 * Ww - 0.5
        y = (90.0 - np.asarray(lat)) / 180.0 * Hh - 0.5
        return map_coordinates(dem, [y, x], order=1, mode="wrap")
    return f, dem


def process_track(tr):
    img_url = f"{BASE}{tr['day']}/data/{tr['product']}.img"
    lbl_url = f"{BASE}{tr['day']}/data/{tr['product']}.lbl"
    img_p = os.path.join(RAW, tr["product"] + ".img")
    lbl_p = os.path.join(RAW, tr["product"] + ".lbl")
    fetch(img_url, img_p)
    fetch(lbl_url, lbl_p)
    L, H, img = read_sar(img_p, lbl_p)
    pdb = (255 - img.astype(np.float32)) * (L["Pmax"] - L["Pmin"]) / 255.0 + L["Pmin"]
    surf, replaced = pick_surface(pdb)
    lat = H["lat"].astype(np.float64)
    lon = np.mod(H["lon"].astype(np.float64), 360.0)
    up_rows, down_rows = int(round(UP_M / RANGE_PIXEL_M)), int(round(DOWN_M / RANGE_PIXEL_M))
    fl = flatten(pdb, surf, up_rows, down_rows)

    lo_lat, hi_lat = tr["disp_lat"]
    sel = np.where((lat >= lo_lat) & (lat <= hi_lat))[0]
    a, b = int(sel.min()), int(sel.max()) + 1
    seg = fl[:, a:b]
    ncol = seg.shape[1] // DEC
    lin = 10 ** (seg[:, :ncol * DEC] / 10.0)
    disp = 10 * np.log10(lin.reshape(seg.shape[0], ncol, DEC).mean(axis=2))
    # mild depth gain
    prof = np.median(disp, axis=1)
    prof_s = np.convolve(prof, np.ones(5) / 5, mode="same")
    gained = disp - 0.6 * (prof_s[:, None] - np.median(prof_s))
    p_lo, p_hi = np.percentile(gained, [25, 99.7])
    g = np.clip((gained - p_lo) / (p_hi - p_lo), 0, 1) ** 0.75
    rgb = warm_palette(g)
    panel = Image.fromarray(rgb).resize((PANEL_W, rgb.shape[0] * 4), Image.BILINEAR)

    dist_full = cumulative_km(lat, lon)
    dist = dist_full[a:b] - dist_full[a]
    # display column -> source trace (centre of the DEC-trace average)
    col_trace = a + (np.arange(ncol) * DEC + (DEC - 1) / 2.0)

    lola, _ = lola_sampler()
    e_lola = lola(lat, lon)
    rough = uniform_filter1d(np.abs(np.diff(median_filter(surf, 5), prepend=surf[0])), 51) * RANGE_PIXEL_M

    return dict(tr=tr, L=L, H=H, img_url=img_url, lbl_url=lbl_url, img_p=img_p, lbl_p=lbl_p,
                lat=lat, lon=lon, surf=surf, replaced=replaced, a=a, b=b, ncol=ncol, panel=panel,
                dist=dist, dist_full=dist_full, col_trace=col_trace, up_rows=up_rows, down_rows=down_rows,
                e_lola=e_lola, rough=rough, stretch=[float(p_lo), float(p_hi)], pdb=pdb)


def detect_mare_from_roughness(r):
    """Informational: mare floor = smooth surface. Returns lat range where smoothed surface roughness is low."""
    lat = r["lat"]
    rough = r["rough"]
    lo, hi = r["tr"]["disp_lat"]
    m = (lat >= lo) & (lat <= hi)
    thr = np.nanpercentile(rough[m], 40)
    return float(thr)


def fmt_lat(v):
    return f"{abs(v):.0f}°{'N' if v >= 0 else 'S'}"


def build_images(results):
    os.makedirs(DST, exist_ok=True)
    # ---------- data-only texture image: panels stacked vertically, full width ----------
    panels = [r["panel"] for r in results]
    gap = 6
    Wt = PANEL_W
    Ht = sum(p.height for p in panels) + gap * (len(panels) - 1)
    tex = Image.new("RGB", (Wt, Ht), (4, 6, 12))
    y = 0
    tex_layout = []
    for r, p in zip(results, panels):
        tex.paste(p, (0, y))
        tex_layout.append(dict(track=r["tr"]["id"], y0_px=y, y1_px=y + p.height - 1))
        y += p.height + gap
    tex_path = os.path.join(DST, "kaguya_lrs_radargram.webp")
    tex.save(tex_path, "WEBP", quality=80, method=6)

    # ---------- annotated panel ----------
    left, right, top, bottom_gap = 120, 150, 78, 70
    ph = panels[0].height
    Wp = left + PANEL_W + right
    Hp = top + len(panels) * (ph + bottom_gap) + 30
    cv = Image.new("RGB", (Wp, Hp), (8, 10, 16))
    d = ImageDraw.Draw(cv)
    f_title = ImageFont.truetype(FONTB, 26)
    f_sub = ImageFont.truetype(FONT, 17)
    f_ax = ImageFont.truetype(FONT, 15)
    f_lab = ImageFont.truetype(FONTB, 16)
    d.text((left, 14), "Kaguya (SELENE) Lunar Radar Sounder: subsurface radargrams, 5 MHz, 5 km SAR", font=f_title, fill=(240, 236, 225))
    d.text((left, 48), "JAXA DARTS  SLN-L-LRS-5-SNDR-SS-SAR05-POWER-V1.0   |   vertical axis = APPARENT depth (vacuum, 25 m/pixel)   |   historic 2008 data",
           font=f_sub, fill=(170, 176, 190))
    up_rows = results[0]["up_rows"]
    scale_y = 4.0  # panel vertical scale (rows -> px)
    ann_layout = []
    y = top
    for r, p in zip(results, panels):
        tr = r["tr"]
        x0 = left
        cv.paste(p, (x0, y))
        lat, lon, dist = r["lat"], r["lon"], r["dist"]
        a, b = r["a"], r["b"]
        # surface line
        ys = y + up_rows * scale_y
        d.line([(x0, ys), (x0 + PANEL_W, ys)], fill=(120, 220, 255), width=1)
        # depth gridlines (apparent depth)
        for dep in [500, 1000, 1500, 2000, 2500]:
            yy = y + (up_rows + dep / RANGE_PIXEL_M) * scale_y
            if yy > y + ph - 1:
                continue
            for xx in range(x0, x0 + PANEL_W, 14):
                d.line([(xx, yy), (xx + 6, yy)], fill=(90, 110, 140), width=1)
            d.text((x0 - 8, yy), f"{dep}", font=f_ax, fill=(200, 205, 215), anchor="rm")
            real = dep / np.sqrt(EPS_R_ASSUMED)
            d.text((x0 + PANEL_W + 8, yy), f"{real:.0f}", font=f_ax, fill=(230, 200, 140), anchor="lm")
        d.text((x0 - 8, ys), "0", font=f_ax, fill=(120, 220, 255), anchor="rm")
        d.text((x0 - 112, y + ph / 2 - 30), "Apparent", font=f_ax, fill=(200, 205, 215))
        d.text((x0 - 112, y + ph / 2 - 12), "depth (m)", font=f_ax, fill=(200, 205, 215))
        hx = x0 + PANEL_W + 62
        for k, txt in enumerate(["Depth", "(m) if", f"eps_r={EPS_R_ASSUMED:.0f}", "(assumed)"]):
            d.text((hx, y + 8 + 18 * k), txt, font=f_ax, fill=(230, 200, 140))
        # horizontal axis: distance ticks + lat/lon
        yb = y + ph
        total = dist[-1]
        step = 100.0
        for dk in np.arange(0, total + 1e-6, step):
            i = int(np.argmin(np.abs(dist - dk)))
            xx = x0 + (i / (b - a)) * PANEL_W
            d.line([(xx, yb), (xx, yb + 6)], fill=(200, 205, 215), width=1)
            d.text((xx, yb + 8), f"{dk:.0f}", font=f_ax, fill=(200, 205, 215), anchor="mt")
            d.text((xx, yb + 26), f"{fmt_lat(lat[a + i])} {lon[a + i]:.1f}°E", font=f_ax, fill=(150, 156, 170), anchor="mt")
        d.text((x0 + PANEL_W / 2, yb + 46), "Distance along ground track (km), with selenographic latitude / east longitude",
               font=f_ax, fill=(170, 176, 190), anchor="mt")
        # title per track
        dirn = "descending (N->S)" if lat[a] > lat[b - 1] else "ascending (S->N)"
        d.text((x0 + 6, y + 6), f"{tr['region']}  |  {tr['product']}  |  {r['L']['START_TIME']} UTC  |  {dirn}",
               font=f_lab, fill=(255, 240, 200))
        # reflector zone highlight: mare floor latitude band, apparent depth 150-1300 m
        m_lo, m_hi = tr["mare_lat"]
        ia = int(np.argmin(np.abs(lat[a:b] - m_hi)))
        ib = int(np.argmin(np.abs(lat[a:b] - m_lo)))
        xa = x0 + ia / (b - a) * PANEL_W
        xb = x0 + ib / (b - a) * PANEL_W
        ya = y + (up_rows + 150 / RANGE_PIXEL_M) * scale_y
        ybb = y + (up_rows + 1300 / RANGE_PIXEL_M) * scale_y
        col = (255, 170, 60)
        dash = 12
        for xx in np.arange(xa, xb, dash * 2):
            d.line([(xx, ya), (min(xx + dash, xb), ya)], fill=col, width=2)
            d.line([(xx, ybb), (min(xx + dash, xb), ybb)], fill=col, width=2)
        for yy in np.arange(ya, ybb, dash * 2):
            d.line([(xa, yy), (xa, min(yy + dash, ybb))], fill=col, width=2)
            d.line([(xb, yy), (xb, min(yy + dash, ybb))], fill=col, width=2)
        lab = "mare floor: zone where subsurface reflectors are expected (150-1300 m apparent)"
        lx = min(xa, xb) + 8
        tw = d.textlength(lab, font=f_ax)
        d.rectangle([lx - 3, ybb + 4, lx + tw + 3, ybb + 22], fill=(8, 10, 16))
        d.text((lx, ybb + 6), lab, font=f_ax, fill=col)
        ann_layout.append(dict(track=tr["id"], x0_px=x0, y0_px=y, width_px=PANEL_W, height_px=ph,
                               surface_y_px=float(ys),
                               reflector_zone=dict(lat_range=list(m_lo_hi(tr)), apparent_depth_m=[150, 1300],
                                                   x_px=[float(min(xa, xb)), float(max(xa, xb))], y_px=[float(ya), float(ybb)])))
        y += ph + bottom_gap
    ann_path = os.path.join(DST, "kaguya_lrs_radargram_panel.webp")
    cv.save(ann_path, "WEBP", quality=82, method=6)
    return tex_path, ann_path, tex_layout, ann_layout, dict(up_rows=up_rows, scale_y=scale_y)


def m_lo_hi(tr):
    return tr["mare_lat"]


def qc_plot(results, path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    lola, dem = lola_sampler()
    fig = plt.figure(figsize=(16, 12), facecolor="#080a10")
    gs = fig.add_gridspec(len(results), 2, width_ratios=[2.3, 1.0], hspace=0.35, wspace=0.15)
    for k, r in enumerate(results):
        tr = r["tr"]
        ax = fig.add_subplot(gs[k, 0])
        ax.imshow(np.asarray(r["panel"]), aspect="auto", extent=[0, r["dist"][-1],
                  (r["down_rows"]) * RANGE_PIXEL_M, -r["up_rows"] * RANGE_PIXEL_M])
        ax.axhline(0, color="#78dcff", lw=0.6)
        ax.set_title(f"{tr['region']}  {tr['product']}  (surface-flattened; depth = apparent/vacuum)", color="w", fontsize=11)
        ax.set_xlabel("distance along ground track (km)", color="w")
        ax.set_ylabel("apparent depth (m)", color="w")
        ax.tick_params(colors="w")
        for s in ax.spines.values():
            s.set_color("#666")
        ax.set_facecolor("#080a10")
        # secondary top axis: latitude
        a, b = r["a"], r["b"]
        ticks = np.linspace(0, r["dist"][-1], 8)
        ax2 = ax.twiny()
        ax2.set_xlim(ax.get_xlim())
        ax2.set_xticks(ticks)
        ax2.set_xticklabels([fmt_lat(r["lat"][a + int(np.argmin(np.abs(r["dist"] - t)))]) for t in ticks], color="#bbb")
        ax2.tick_params(colors="#bbb")

        axm = fig.add_subplot(gs[k, 1])
        lat, lon = r["lat"], r["lon"]
        lat_c, lon_c = lat.mean(), lon.mean()
        half = 22
        la0, la1 = max(-90, lat.min() - 4), min(90, lat.max() + 4)
        lo0, lo1 = lon.min() - 14, lon.max() + 14
        sub_lat = np.linspace(la1, la0, 400)
        sub_lon = np.linspace(lo0, lo1, 400)
        g = lola(*np.meshgrid(sub_lat, sub_lon, indexing="ij"))
        shade = np.gradient(g, axis=1)
        axm.imshow(g, cmap="gray", extent=[lo0, lo1, la0, la1], aspect="auto", vmin=np.percentile(g, 1), vmax=np.percentile(g, 99))
        axm.plot(lon, lat, color="#ff5555", lw=1.0, label="full SAR product")
        axm.plot(lon[a:b], lat[a:b], color="#ffd24a", lw=2.5, label="displayed segment")
        axm.plot(lon[a], lat[a], "o", color="#78dcff", ms=6)
        axm.text(lon[a] + 0.4, lat[a], "start", color="#78dcff", fontsize=9)
        axm.set_xlim(lo0, lo1)
        axm.set_ylim(la0, la1)
        axm.set_xlabel("east longitude (0-360°)", color="w")
        axm.set_ylabel("latitude (°)", color="w")
        axm.tick_params(colors="w")
        axm.set_title(f"Ground track on LOLA elevation (SVS ldem_4)", color="w", fontsize=10)
        lg = axm.legend(loc="lower right", fontsize=8)
    fig.suptitle("Kaguya LRS QC: surface-flattened subsurface SAR radargrams + ground tracks", color="w", fontsize=14)
    fig.savefig(path, dpi=100, facecolor=fig.get_facecolor())
    plt.close(fig)


def main():
    os.makedirs(RAW, exist_ok=True)
    os.makedirs(QC, exist_ok=True)
    results = [process_track(tr) for tr in TRACKS]
    tex_path, ann_path, tex_layout, ann_layout, geo = build_images(results)
    qc_path = os.path.join(QC, "kaguya_lrs_qc.png")
    qc_plot(results, qc_path)

    # raw checksums
    raw_files = []
    for r in results:
        for p, u in [(r["img_p"], r["img_url"]), (r["lbl_p"], r["lbl_url"])]:
            raw_files.append(dict(file=os.path.relpath(p, ROOT), url=u, bytes=os.path.getsize(p), md5=md5(p)))
    with open(os.path.join(RAW, "MD5SUMS"), "w") as f:
        for e in raw_files:
            f.write(f"{e['md5']}  {os.path.basename(e['file'])}\n")

    tracks_json = []
    for r, tl, al in zip(results, tex_layout, ann_layout):
        tr = r["tr"]
        a, b = r["a"], r["b"]
        lat, lon, dist = r["lat"], r["lon"], r["dist"]
        gt = [[round(float(lat[i]), 4), round(float(lon[i]), 4), round(float(dist[i - a]), 3)] for i in range(a, b)]
        # LOLA check of surface shape: compare radar surface row topography (relative) is not attempted in absolute elevation.
        e = r["e_lola"][a:b]
        tracks_json.append(dict(
            id=tr["id"], region=tr["region"], product_id=tr["product"],
            observation_start_utc=r["L"]["START_TIME"], observation_stop_utc=r["L"]["STOP_TIME"],
            direction="descending (north to south)" if lat[0] > lat[-1] else "ascending (south to north)",
            source=dict(img_url=r["img_url"], lbl_url=r["lbl_url"],
                        img_md5=md5(r["img_p"]), lbl_md5=md5(r["lbl_p"]),
                        img_bytes=os.path.getsize(r["img_p"]), lbl_bytes=os.path.getsize(r["lbl_p"]),
                        label=dict(data_set_id=r["L"]["DATA_SET_ID"], instrument_mode=r["L"]["INSTRUMENT_MODE_ID"],
                                   lines=r["L"]["LINES"], line_samples=r["L"]["LINE_SAMPLES"],
                                   pmax_db=r["L"]["Pmax"], pmin_db=r["L"]["Pmin"], range_pixel_m=r["L"]["range_pixel_m"])),
            full_product=dict(n_traces=int(len(lat)), lat_start=round(float(lat[0]), 3), lat_stop=round(float(lat[-1]), 3),
                              lon_start=round(float(lon[0]), 3), lon_stop=round(float(lon[-1]), 3),
                              length_km=round(float(r["dist_full"][-1]), 2),
                              median_trace_spacing_m=round(float(np.median(np.diff(r["dist_full"])) * 1000), 1)),
            displayed_segment=dict(first_trace=a, last_trace=b - 1, n_traces=b - a,
                                   lat_range=[round(float(min(lat[a:b])), 3), round(float(max(lat[a:b])), 3)],
                                   lon_range=[round(float(lon[a:b].min()), 3), round(float(lon[a:b].max()), 3)],
                                   length_km=round(float(dist[-1]), 2),
                                   start=dict(lat=round(float(lat[a]), 4), lon_east_0_360=round(float(lon[a]), 4)),
                                   end=dict(lat=round(float(lat[b - 1]), 4), lon_east_0_360=round(float(lon[b - 1]), 4)),
                                   mare_floor_lat_range_approx=list(tr["mare_lat"]),
                                   lola_elevation_m_range=[round(float(e.min()), 1), round(float(e.max()), 1)]),
            ground_track_format="[lat_deg, lon_east_0_360_deg, dist_km_from_segment_start]; one entry per source trace of the displayed segment, in file order",
            ground_track=gt,
            surface_pick=dict(method="row of max echo power after 9-trace smoothing; outliers >12 rows from 101-trace median replaced; parabolic sub-row refinement",
                              replaced_fraction=round(float(r["replaced"][a:b].mean()), 4),
                              row_range=[round(float(r["surf"][a:b].min()), 2), round(float(r["surf"][a:b].max()), 2)]),
            images=dict(
                texture=dict(file=os.path.basename(tex_path), y0_px=tl["y0_px"], y1_px=tl["y1_px"], width_px=PANEL_W,
                             note="row y0 = apparent depth -150 m (above surface), surface at y0 + 6 rows*4 px; bottom = +2500 m apparent"),
                annotated=al,
                display_columns=r["ncol"], traces_per_display_column=DEC,
                column_to_trace="trace = first_trace + (x_px / width_px) * n_traces_in_segment",
                row_to_apparent_depth_m="apparent_depth_m = ((y_px - y0_px) / 4 - up_rows) * 25, up_rows = 6"),
        ))

    out = dict(
        schema="live-moon/radar/kaguya-lrs/v1",
        generated_utc=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        dataset="JAXA SELENE (Kaguya) LRS Sounder Subsurface SAR 5 km Power V1.0, PDS3 SLN-L-LRS-5-SNDR-SS-SAR05-POWER-V1.0",
        dataset_page=DATASET_PAGE,
        archive_directory=BASE,
        format_document=FORMAT_DOC,
        status="Historic (Kaguya LRS sounder observations, 2007-2008). Not live.",
        instrument=dict(name="Lunar Radar Sounder (LRS), SELENE main orbiter", center_frequency_mhz=5.0,
                        note="LRS sounder swept 4-6 MHz; ~75 m range resolution in vacuum (JAXA LRS format description / literature)."),
        coordinate_convention="selenographic latitude -90..+90, east-positive longitude 0..360 (as stored in the per-trace product header SUB_SPACECRAFT_LONGITUDE). East-positive verified by comparing LOLA elevation along the track under east-positive vs west-positive assumptions (mare floors at ~59E Crisium / ~17E Serenitatis are low only with east-positive).",
        depth=dict(
            range_pixel_m=RANGE_PIXEL_M,
            range_pixel_source="product label: 'The range resolution is 25 m/pixel' (this is the vertical sampling; the instrument range resolution in vacuum is ~75 m)",
            vertical_axis="APPARENT depth (vacuum): apparent_depth_m = (row - surface_row) * 25 m, measured from the picked nadir surface echo",
            displayed_apparent_depth_range_m=[-UP_M, DOWN_M],
            real_depth_formula="depth_m = apparent_depth_m / sqrt(eps_r)",
            eps_r_assumed=EPS_R_ASSUMED,
            eps_r_note="ASSUMED bulk relative permittivity 4.0 for the illustrative 'real depth' scale only; the data product does not contain a permittivity. Depths in metres on the right axis of the annotated panel use this assumption. With eps_r = 6 the real depths would be sqrt(4/6) = 0.82 times smaller than shown.",
            surface_reference="picked surface echo per trace (see surface_pick); flattening removes surface topography, so depths are below local surface",
        ),
        processing=[
            "DN -> echo power (dB) using the label NOTE formula with per-product Pmax/Pmin",
            "surface pick per trace (max power after 9-trace along-track smoothing, median-filter outlier guard, parabolic refinement)",
            "surface flattening by shifting each trace to a common surface row (linear interpolation)",
            f"along-track averaging of {DEC} traces in linear power (~{DEC * 77:.0f} m per display column)",
            "mild depth gain: subtract 0.6 x smoothed row-median profile",
            "percentile stretch (25-99.7%), gamma 0.75, black-to-warm-white palette",
            "crop to the mare-crossing latitude window; vertical window -150..+2500 m apparent depth",
        ],
        tracks=tracks_json,
        interpretation_notes=[
            "Kaguya LRS revealed subsurface reflectors at apparent depths of several hundred metres beneath nearside maria, interpreted as buried regolith layers formed during hiatuses in mare basalt emplacement (Ono et al. 2009, Science 323, 909-912, doi:10.1126/science.1165988). Oshigami et al. 2009 (GRL, doi:10.1029/2009GL039835) report continuous reflectors in only ~10% of the western nearside maria, at apparent depths from hundreds to >1000 m.",
            "Reflectors in these products are not migrated in this pipeline beyond JAXA's SAR processing; off-nadir surface clutter (hyperbolae/tails from crater walls and rim topography) can mimic subsurface echoes, especially near mare margins.",
            "Depth depends on the assumed permittivity; quote apparent depth or state eps_r when giving metres.",
            "Surface flattening uses an automatic pick; in rough terrain (crater rims, highlands) the pick can jump to clutter and locally distort the section.",
        ],
        attribution="SELENE/Kaguya LRS data: JAXA. Archived in JAXA DARTS PDS3.",
    )
    jp = os.path.join(DST, "kaguya_lrs.json")
    with open(jp, "w") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)

    # ---------- verification ----------
    print("RAW FILES")
    for e in raw_files:
        print(f"  {e['file']}  {e['bytes']} B  md5 {e['md5']}")
    total = 0
    print("OUTPUTS")
    for p in [jp, tex_path, ann_path]:
        sz = os.path.getsize(p)
        total += sz
        assert sz > 0
        if p.endswith(".webp"):
            im = Image.open(p)
            im.load()
            print(f"  {os.path.relpath(p, ROOT)}  {sz} B  {im.size} {im.mode}")
        else:
            j = json.load(open(p))
            for t in j["tracks"]:
                arr = np.array(t["ground_track"])
                assert arr.shape[1] == 3 and len(arr) == t["displayed_segment"]["n_traces"]
                assert np.all((arr[:, 1] >= 0) & (arr[:, 1] < 360)), "longitude outside 0..360"
                assert np.all((arr[:, 0] >= -90) & (arr[:, 0] <= 90))
                assert np.all(np.diff(arr[:, 2]) >= -1e-9)
                print(f"  track {t['id']}: {len(arr)} traces, lat {arr[:,0].min():.2f}..{arr[:,0].max():.2f}, lon {arr[:,1].min():.2f}..{arr[:,1].max():.2f}, len {arr[-1,2]:.1f} km, replaced frac {t['surface_pick']['replaced_fraction']}")
            print(f"  {os.path.relpath(p, ROOT)}  {sz} B  JSON OK")
    im = Image.open(qc_path)
    im.load()
    print(f"  {os.path.relpath(qc_path, ROOT)}  {os.path.getsize(qc_path)} B  {im.size}")
    print(f"SERVED TOTAL {total} B ({total / 1024 / 1024:.2f} MiB) budget {BUDGET} B -> {'OK' if total <= BUDGET else 'OVER BUDGET'}")
    assert total <= BUDGET


if __name__ == "__main__":
    main()
