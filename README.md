# Live Moon Model

Interactive 3D Moon for a static host. The globe shows the live terminator, phase, and libration from `astronomy-engine`, then lets you replay historic Apollo seismograms, open a subsurface cutaway, and follow near-live orbiters.

## Run

```bash
npm install
npm run dev
```

```bash
npm test
npm run build
npm run preview
```

`vite.config.ts` uses `base: './'` so the same `dist/` works on GitHub Pages project sites and other subpaths. Set `VITE_BASE=/` for a root host.

## What is live

| Badge | Meaning |
|---|---|
| Live | Phase, terminator, libration, sub-Earth and sub-solar points computed in the browser |
| Near-live | Spacecraft positions interpolated from pre-baked JPL Horizons vectors, labeled with the file timestamp |
| Historic | Apollo seismograms, GRAIL gravity and crust, Chang'e-4 and Kaguya LRS radar sections |

No working seismometer is currently on the Moon. The Apollo network ended on 30 September 1977.

## Data

See [DATA.md](DATA.md) for every `public/data/` path and JSON schema. The QC checklist is [docs/qc-checklist.md](docs/qc-checklist.md). Pipeline notes are in [pipeline/README.md](pipeline/README.md).

Share links use query parameters, for example `?event=a14_sivb`, `?event=apollo14-sivb`, `?radar=1`, `?kaguya=crisium`, `?cutaway=1`, `?view=spectrogram`, `?view=moveout`, `?transect=imbrium`, `?missions=1`, or `?t=2026-12-26T08:30:00.000Z`. Preset transects are `imbrium`, `orientale`, `spa`, and `dichotomy`. The topbar Time button opens a UTC scrubber across the shipped Horizons window; when the clock is more than 60 s from real time the LIVE badge becomes TIME-SCRUB. Audit & Provenance opens the checksum manifest in `public/data/provenance.json`. Interior cutaway layers and predicted P/S travel times use the published Weber et al. (2011) / Garcia et al. (2011) reference model. Geophysical profiles sample the shipped LOLA RG8, GRAIL Bouguer, and Wieczorek Model 1 crust rasters.

## Deploy

`.github/workflows/deploy-pages.yml` builds and publishes `dist/` to GitHub Pages. `.github/workflows/refresh-ephem.yml` refreshes Horizons samples with `pipeline/fetch_ephem.py`.
