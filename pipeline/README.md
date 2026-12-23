# Offline pipeline

The browser app reads the verified files already in `public/data/`. It does not call Horizons or EarthScope.

| Script | Role |
|---|---|
| `fetch_ephem.py` | Pull Moon-fixed MOON_ME ephemerides and write `public/data/ephem/spacecraft.json` |

Longitude convention everywhere: east-positive, stored as 0–360°.

`fetch_horizons.py` and `build_assets.py` are the earlier demonstration builders. Do not run them against this tree: they write the old placeholder filenames and would replace the verified products.
