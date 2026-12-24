# `public/data` contract

These files are the verified pipeline products. Longitude is east-positive, stored as 0–360°. Texture and GRAIL maps use the NASA CGI Moon Kit layout: equirectangular, north at the top, **0° at the image center** (`u = 0` → −180°, `u = 0.5` → 0°, `u = 1` → +180°).

Scene axes are in `src/coords.ts`. Moon-fixed MOON_ME is Z-up kilometres; the renderer maps that to Three.js Y-up.

## Textures

| Path | Meaning |
|---|---|
| `textures/lroc_color_2k.webp` | LROC color, 2048×1024 |
| `textures/ldem_4_rg8.webp` | LOLA elevation packed as RG8: `uint16 = R*256 + G`, `elevation_m = uint16 * 0.5 - 10000` |
| `textures/ldem_4_8bit_preview.webp` | 8-bit preview of the same DEM |
| `textures/meta.json` | UV convention, decode formula, spot checks |

The globe shader decodes the RG8 map. Display relief is exaggerated ×6 so craters stay readable; the decode itself is the LOLA formula. Geophysical transects bilinear-sample the same RG8 grid.

## `events.json`

Columnar catalog, schema version 1.

- `events.columns` + `events.rows`. Reconstruct with `Object.fromEntries(columns.map((c, i) => [c, row[i] ?? null]))`. Trailing nulls may be omitted.
- 13,057 events; located rows have numeric `lat` and `lon`.
- `stations[]` uses `station` (`S11`…`S16`), `lat`, `lon` (0–360).
- `deep_moonquake_clusters[]` uses `cluster`, `lat`, `lon`, `depth_km`.
- `recordings[]` paths are site-root relative, for example `data/traces/a14_sivb_S12.json`, `data/audio/a14_sivb_S12.opus`, `data/audio/a14_sivb_S12.mp3`.
- `primary_recording` names the preferred trace.

Share id `a14_sivb`. The alias `apollo14-sivb` resolves to the same event.

## `traces/*.json`

Each visually QC'd trace includes `event_id`, `station`, `channel`, `sample_rate_hz`, `start_utc`, `duration_s`, `speedup_factor` (200), `event_offset_s`, `t_offsets_s[]`, `samples[]`, and `audio.opus` / `audio.mp3`.

The player draws the trace against `t_offsets_s` and plays the Opus file, falling back to MP3. Recorded events do not use synthesized audio.

## Gravity

| Path | Meaning |
|---|---|
| `gravity/grail_bouguer_l600.webp` | GRAIL Bouguer disturbance, degree 600, mGal |
| `gravity/grail_crust_thickness_m1.webp` | Wieczorek Model 1 crustal thickness, km |
| `gravity/grail_bouguer_l600_legend.png` | Bouguer colorbar |
| `gravity/grail_crust_thickness_m1_legend.png` | Crust colorbar |
| `gravity/grail_crust_thickness_m1_u8.png` | Thickness index: `km = idx / 255 * 70` |
| `gravity/meta.json` | Colorbar stops, sources, spot checks |

Transect Bouguer values are inverted from `grail_bouguer_l600.webp` with the metadata colorbar (−750 to +750 mGal). Crust / Moho depth is read from `grail_crust_thickness_m1_u8.png` (`km = idx / 255 * 70`).

## `ephem/spacecraft.json`

Schema `live-moon/spacecraft-ephem/v1`.

- `spacecraft` is an object keyed by `lro`, `ch2`, `danuri`, `artemis_p1`, `artemis_p2`.
- Each craft has `t_start`, `step_s`, and `samples` as `[x_km, y_km, z_km]` on the uniform grid `t_start + i * step_s`.
- Frame is Moon-fixed MOON_ME, Z-up, kilometres.
- The app interpolates with cubic Catmull-Rom and maps Z-up to Three.js Y-up.

Refresh with `python3 pipeline/fetch_ephem.py`.

## Radar

`radar/ce4_lpr.json` plus:

- `radar/ce4_lpr_radargram.webp` — annotated section
- `radar/ce4_lpr_radargram_panel.webp` — panel image used on the 3D curtain

Ground track points are `[distance_m, lat, lon_0_360, north_m, east_m]`. Depth uses the stated assumption of 0.16 m/ns. Spacing along the Roncoroni et al. (2024) rover path is approximate; the UI shows that caveat.

`radar/kaguya_lrs.json` plus:

- `radar/kaguya_lrs_radargram.webp` — stacked 3D curtain texture (Crisium then Serenitatis)
- `radar/kaguya_lrs_radargram_panel.webp` — annotated panel with distance, apparent depth, and εr = 4.0 real-depth scale

Kaguya tracks are `[lat_deg, lon_east_0_360_deg, dist_km_from_segment_start]`. Displayed segments are the 2008 Mare Crisium (~1,152 km) and Mare Serenitatis (~1,277 km) 5 MHz SAR passes. Apparent depth is vacuum range at 25 m/pixel; real depth = apparent / sqrt(εr) with εr = 4.0 assumed.

`radar/ce3_lpr.json` plus:

- `radar/ce3_lpr_radargram.webp` — annotated Chang'e-3 channel 2B section
- `radar/ce3_lpr_radargram_panel.webp` — panel image

The Ding et al. record stores route distance and elevation for N105–N208. It has no per-trace latitude/longitude, so the globe curtain is placed at 44.12°N, 19.51°W. Depths are approximate and depend on the assumed dielectric εr.

`radar/ce5_lrpr.json` plus:

- `radar/ce5_lrpr_radargram.webp` — annotated Chang'e-5 LRPR section
- `radar/ce5_lrpr_radargram_panel.webp` — panel image

Chang'e-5 LRPR is a stationary 12-antenna array. Columns are antenna pairs versus two-way travel time. No uncalibrated depth axis is shipped.

## Seismic catalog metadata

`seismic/ilsa_events.json` — Chandrayaan-3 ILSA catalog metadata only: 236 transcribed ISRO events plus John et al. (2024, *Icarus*) Table 1. Raw waveforms are not shipped.

## DSN, provenance, tour, and credits

- `dsn_config.json` — CORS-verified NASA DSN Now endpoint, 60 s poll, idle message, and the six lunar target codes `LRO`, `KPLO`, `THB`, `THC`, `CAPS`, `CH2O`.
- `provenance.json` — machine-verifiable provenance for 16 dataset families, with raw MD5 and shipped SHA-256 checksums. Includes the Weber et al. (2011) / Garcia et al. (2011) velocity model used for cutaway layers and predicted P/S travel times (not raw seismic picks).
- `missions.json` — schema `live-moon/missions/v1`. Historic surface landings and upcoming geophysics pins. Latitude planetocentric; longitude east-positive 0–360°. Toggle from Layers: Landing Sites & Missions.
- `tour.json` — ten guided stops covering Sprints 1–5. `event_id` values match catalog ids. Radar uses `radar_id` `ce4_lpr`; Kaguya uses `kaguya_id`; GRAIL profiles use `transect_id`.
- `credits.json` — datasets, libraries, badges, and the honesty note rendered in the Credits modal.
