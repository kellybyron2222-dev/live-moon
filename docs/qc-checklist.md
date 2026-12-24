# Live Moon Model: QC acceptance checklist (Phases 1–6)

Inputs for a QC run: live URL (or commit) + the phase being checked. Output: PASS/FAIL plus exact fixes, 5 lines max.
Conventions: longitude east-positive 0–360°; Moon-fixed mean Earth/polar axis (DE421); Moon radius 1737.4 km.
Tour stops: `public/data/tour.json`. Credits: `public/data/credits.json`.

## Cross-cutting (every phase)
- [ ] Page loads on the live Pages URL; **0 console errors**, 0 uncaught exceptions, 0 failed requests (4xx/5xx) in the network log.
- [ ] All asset paths resolve under the project base path (`/live-moon/`); no absolute `/...` paths.
- [ ] **Asset budget:** total transferred ≤ 30 MB (MVP ≤ 5 MB). No raw archives (.zip, .img, .mat, miniSEED) shipped.
- [ ] **Mobile:** 390×844 viewport: globe renders, controls reachable, no horizontal scroll, audio starts on tap.
- [ ] **Honesty labels:** "Live" only on astronomy; spacecraft marked "Near-live" with the ephemeris generation time; Apollo/GRAIL/radar marked "Historic". Nowhere claims live seismic data.
- [ ] **Tour:** each `tour.json` stop sets its layer, cutaway and camera, and flies to its lat/lon. A stop whose data isn't built yet is hidden or disabled, never broken.

## Phase 1 (MVP): globe, live astronomy, one impact
- [ ] **Astronomy accuracy:** at a fixed UTC time, the lit fraction, sub-solar point and sub-Earth point/libration match JPL Horizons Moon (301) or Dial-a-Moon within ~0.1°. Watch for the ±360° longitude mix-up (Dial-a-Moon −163.155° = Horizons 196.845°).
- [ ] Terminator follows the sub-solar point; the lit side faces the Sun; libration shifts the visible face over days.
- [ ] **Longitude/UV alignment:** 0° longitude is at the texture centre (or the UV offset is applied consistently). Mare Crisium (~59°E) is on the eastern (right) limb as seen from Earth; Oceanus Procellarum is on the western (left) limb. LOLA relief lines up with the LROC features.
- [ ] Apollo stations plotted at the EarthScope coordinates: S12 3.01°S, 336.58°E; S14 3.64°S, 342.52°E; S15 26.13°N, 3.63°E; S16 8.98°S, 15.50°E.
- [ ] Apollo 14 S-IVB impact marker at 8.09°S, 333.98°E.
- [ ] **Audio + trace sync:** audio starts only after a click/tap. The playhead on the scrolling trace stays within ~0.1 s of the audio. The impact onset lines up with the wavefront start, and the speed-up factor (e.g. ×N) is displayed.
- [ ] MVP total < 5 MB.

## Phase 2: spacecraft
- [ ] **Altitude sanity:** LRO and Chandrayaan-2 stay roughly within ~40–130 km; Danuri ~45–220 km; ARTEMIS P1/P2 hundreds to ~17,600 km. No track passes through the globe.
- [ ] Position at a spot-check time matches a direct Horizons query (Moon-fixed) within interpolation error (< ~1 km for low orbiters).
- [ ] Interpolation is smooth (no corner-cutting on ~2 h polar orbits); ground tracks drift correctly with lunar rotation.
- [ ] "Near-live" label shows `generated_utc`; outside the ephemeris window the app degrades gracefully.

## Phase 3: full catalog replay
- [ ] All 8 artificial impacts selectable (Nakamura 1983 locations), e.g. Apollo 12 LM 3.94°S, 338.80°E; Apollo 17 LM 19.99°N, 30.51°E.
- [ ] Picking an event flies the camera to it and starts the replay and audio; multi-station traces are labeled by station.
- [ ] Wavefront ring expands from the source toward the stations in step with the replay clock.
- [ ] **Deep clusters in cutaway:** A1 at 15.7°S, 323.4°E, 867 km depth; markers sit inside the globe at the catalog depth.
- [ ] Events without a location or clean waveform are handled without errors.

## Phase 4: GRAIL + cutaway
- [ ] **Mascon alignment:** Bouguer highs sit on the basins: Orientale (~20°S, 265°E, ~+434 mGal), Imbrium (~35°N, 343°E, ~+619 mGal), Crisium (~17°N, 59°E). Farside (0°, 180°) is negative (~−284 mGal). A mirrored or 180°-shifted layer is a FAIL.
- [ ] **Crust layer:** thin under the basins (Imbrium ~10 km, Crisium ~4 km), nearside thinner than farside (~23 vs ~38 km, Model 1). Legend in km.
- [ ] Wieczorek grid starts at (90°N, 0°E) with 0.25° steps; check that it isn't flipped or offset.
- [ ] Cutaway clipping plane reveals the interior without z-fighting or see-through artifacts; deep clusters remain visible.
- [ ] Bouguer legend in mGal with a diverging color scale.

## Phase 5: radar sections
- [ ] **Section placement:** the Chang'e-4 LPR section hangs vertically under the Yutu-2 ground track at the Von Kármán site (45.4561°S, 177.5885°E, farside).
- [ ] Depth axis labeled (m), with the assumed radar velocity stated; the section isn't mirrored along the track.
- [ ] Kaguya LRS sections (if included) follow their orbit ground tracks.

## Phase 6: polish + share
- [ ] Guided tour runs through all 10 stops in order, with correct badge, caption and camera per stop.
- [ ] Time scrubber: clock button opens the UTC bar; Play/Pause and 1×/60×/3600×/86400× update terminator, libration, and all five orbiters; LIVE badge becomes amber TIME-SCRUB when |Δt| > 60 s and returns to green LIVE on Live Now.
- [ ] Landing Sites & Missions pins stay off by default, fly-to with Follow Earth off, and inspect cards show agency, date, and notes.
- [ ] Share links (`?event=…`, tour stop) reopen the same state; credits panel lists every dataset and library in `credits.json`.
- [ ] DSN indicator (if included) shows "idle" honestly when no lunar craft is tracked.
- [ ] Smooth on a laptop; usable on a phone.
