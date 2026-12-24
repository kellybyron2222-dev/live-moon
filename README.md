# Live Moon Model

Interactive 3D Moon for a static host. The globe shows the live terminator, phase, and libration from `astronomy-engine`, then lets you replay historic Apollo seismograms, open a subsurface cutaway, sample LOLA + GRAIL transects, and follow near-live orbiters.

**Live app:** [https://kellybyron2222-dev.github.io/live-moon/](https://kellybyron2222-dev.github.io/live-moon/)

## Showcase links

| Link | Opens |
|---|---|
| [`?event=a14_sivb`](https://kellybyron2222-dev.github.io/live-moon/?event=a14_sivb) | Apollo 14 S-IVB historic impact replay |
| [`?transect=imbrium`](https://kellybyron2222-dev.github.io/live-moon/?transect=imbrium) | Mare Imbrium mascon LOLA + GRAIL profile |
| [`?kaguya=1`](https://kellybyron2222-dev.github.io/live-moon/?kaguya=1) | Kaguya LRS 5 MHz subsurface curtains |
| [`?radar=1`](https://kellybyron2222-dev.github.io/live-moon/?radar=1) | Chang'e-4 / Yutu-2 LPR section |
| [`?radar=ce3`](https://kellybyron2222-dev.github.io/live-moon/?radar=ce3) | Chang'e-3 Yutu LPR curtain, Mare Imbrium |
| [`?radar=ce5`](https://kellybyron2222-dev.github.io/live-moon/?radar=ce5) | Chang'e-5 LRPR stationary array, Oceanus Procellarum |
| [`?ilsa=1`](https://kellybyron2222-dev.github.io/live-moon/?ilsa=1) | Chandrayaan-3 ILSA 2023 catalog metadata |
| [`?tour=1`](https://kellybyron2222-dev.github.io/live-moon/?tour=1) | Guided tour, stop 1 of 10 |

Other share parameters include `?event=apollo14-sivb`, `?cutaway=1`, `?view=spectrogram`, `?view=moveout`, `?view=traveltime`, `?missions=1`, and `?t=2026-12-26T08:30:00.000Z`. Press `H` for presentation mode. Preset transects are `imbrium`, `orientale`, `spa`, and `dichotomy`. Press `?` in the app for keyboard shortcuts. Geophysical profiles export CSV (`distance_km,lat_deg,lon_deg,lola_elevation_km,grail_bouguer_mgal,grail_moho_km`) and PNG; the seismic dock exports the active Waveform, STFT, Moveout, or T–Δ canvas, plus a `time_s,amplitude` CSV of the loaded Apollo trace.

## Live vs near-live vs historic

| Badge | Meaning |
|---|---|
| **Live** | Phase, terminator, libration, sub-Earth and sub-solar points computed in the browser for the current clock |
| **Near-live** | Spacecraft positions interpolated from pre-baked JPL Horizons vectors, labeled with the file timestamp |
| **Historic** | Apollo seismograms, GRAIL gravity and crust, LOLA topography samples, Chang'e-3/4/5 and Kaguya LRS radar sections, Chandrayaan-3 ILSA catalog metadata, landing-site pins |

No working seismometer is currently on the Moon. The Apollo network ended on 30 September 1977. The LIVE badge becomes TIME-SCRUB when the UTC clock is more than 60 s from real time.

## Verified datasets and provenance

Checksums live in [`public/data/provenance.json`](public/data/provenance.json) and open from **Audit & Provenance**. Schemas are in [DATA.md](DATA.md).

| Dataset | Role in the app | Provenance |
|---|---|---|
| Apollo PSE waveforms (network XA) | Historic seismograms, audio, STFT, moveout | EarthScope FDSN; DOI [10.7914/SN/XA_1969](https://doi.org/10.7914/SN/XA_1969) |
| LRO LOLA / LROC (CGI Moon Kit) | Globe color, LDEM_4 elevation, transect topography | [NASA SVS 4720](https://svs.gsfc.nasa.gov/4720/) |
| GRAIL Bouguer L600 | Gravity overlay and transect Bouguer | GRGM900C truncated to degree 600; PDS Geosciences |
| Wieczorek Model 1 | Crustal thickness overlay, Moho, cutaway crust | [Zenodo 997347](https://zenodo.org/records/997347); Wieczorek et al. 2013 |
| Chang'e-4 Yutu-2 LPR | Farside GPR section under Von Kármán | Zenodo [10.5281/zenodo.14590856](https://doi.org/10.5281/zenodo.14590856); Roncoroni et al. 2024 path |
| Chang'e-3 Yutu LPR | Mare Imbrium channel 2B curtain; depths approximate | Zenodo [10.5281/zenodo.3706705](https://doi.org/10.5281/zenodo.3706705); Ding et al. 2019, CC-BY-4.0 |
| Chang'e-5 LRPR | Oceanus Procellarum stationary 12-antenna array; antenna pairs vs two-way travel time, no uncalibrated depth axis | Level 2B GitHub mirror cross-checked to Zenodo [6581890](https://doi.org/10.5281/zenodo.6581890) |
| Chandrayaan-3 ILSA catalog | 236-event metadata browser and John et al. 2024 Table 1; no waveforms | John et al. 2024, *Icarus* 424; raw waveforms require ISRO PRADAN registration |
| Kaguya LRS 5 MHz SAR | Mare Crisium and Mare Serenitatis curtains | JAXA / SELENE DARTS; 2008 passes |
| JPL Horizons | Near-live LRO, Chandrayaan-2, Danuri, ARTEMIS P1/P2 | Pre-baked Moon-fixed MOON_ME vectors |
| NASA DSN Now | Optional downlink indicator | [DSN XML](https://eyes.nasa.gov/dsn/data/dsn.xml); idle when no lunar craft is tracked |
| Weber / Garcia interior model | Cutaway layers and predicted P/S rays | Weber et al. 2011; Garcia et al. 2011 — predicted times, not raw picks |
| NASA NSSDCA landing sites | Landing Sites & Missions pins | NSSDCA anthropogenic sites; LROC Apollo coordinates |

## Local development

```bash
npm install
npm run dev
```

```bash
npm test
npm run build
npm run preview
```

`npm test` runs Vitest SHA-256 checks against every shipped `public/data/` file listed in `provenance.json`, then the Node unit tests (astronomy, catalog, DSN, GRAIL/LOLA transect sampling, STFT, time scrubber, CSV export). `vite.config.ts` uses `base: './'` so the same `dist/` works on GitHub Pages project sites and other subpaths. Set `VITE_BASE=/` for a root host.

## Pipeline

The browser reads the verified files already in `public/data/`. Offline builders:

| Script | Role |
|---|---|
| `pipeline/fetch_ephem.py` | Refresh Horizons ephemerides |
| `pipeline/15_kaguya_lrs.py` | Build Kaguya LRS radargrams |
| `pipeline/15_dsn_config.py` | Verify NASA DSN Now CORS |
| `pipeline/16_build_provenance.py` | Write `provenance.json` with raw MD5 and shipped SHA-256 |

See [pipeline/README.md](pipeline/README.md) and the QC checklist in [docs/qc-checklist.md](docs/qc-checklist.md). Do not run the older `fetch_horizons.py` / `build_assets.py` demonstration builders against this tree.

## Deploy

`.github/workflows/deploy-pages.yml` builds and publishes `dist/` to GitHub Pages. `.github/workflows/refresh-ephem.yml` refreshes Horizons samples with `pipeline/fetch_ephem.py`.
