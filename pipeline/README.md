# Offline pipeline

The browser app reads the verified files already in `public/data/`. It does not call Horizons or EarthScope.

| Script | Role |
|---|---|
| `fetch_ephem.py` | Pull Moon-fixed MOON_ME ephemerides and write `public/data/ephem/spacecraft.json` |
| `15_kaguya_lrs.py` | Build Kaguya LRS Mare Crisium and Mare Serenitatis radargrams from JAXA DARTS PDS3 |
| `15_dsn_config.py` | Verify NASA DSN Now CORS and write `public/data/dsn_config.json` |
| `16_build_provenance.py` | Write `public/data/provenance.json` with raw MD5 and shipped SHA-256 checksums |

Longitude convention everywhere: east-positive, stored as 0–360°.

`fetch_horizons.py` and `build_assets.py` are the earlier demonstration builders. Do not run them against this tree: they write the old placeholder filenames and would replace the verified products.
