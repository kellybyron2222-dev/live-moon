import "./style.css";
import { computeLunarState } from "./astronomy";
import { ReplayAudio } from "./audio";
import { formatLat, formatLon } from "./coords";
import {
  dataUrl,
  loadCatalog,
  loadCe3Lpr,
  loadCe5Lrpr,
  loadCredits,
  loadDsnConfig,
  loadEphem,
  loadIlsaCatalog,
  loadKaguyaLrs,
  loadLegend,
  loadMissions,
  loadProvenance,
  loadRadar,
  loadTour,
  loadTrace,
  resolveEventId,
} from "./data";
import { summarizeDsnXml } from "./dsn";
import { canvasToPngBlob, downloadBlob, downloadText } from "./export/download";
import { seismicCsvFilename, serializeSeismicCsv } from "./export/seismicCsv";
import {
  serializeTransectCsv,
  transectCsvFilename,
  transectPngFilename,
} from "./export/transectCsv";
import { filterProvenanceCards, renderProvenanceDrawer } from "./provenance";
import { layerLegendRows } from "./geophysics/interior";
import { loadTransectRasters } from "./geophysics/rasters";
import {
  DEFAULT_TRANSECT_SAMPLES,
  greatCircleDistanceKm,
  interpolateGreatCircle,
  masconPeak,
  presetById,
  sampleTransect,
  type LatLon,
  type TransectPresetId,
  type TransectSample,
} from "./geophysics/transect";
import { cameraDistanceForAltitude, MoonScene } from "./scene";
import { eventFlyDistance } from "./ui/cameraFrame";
import { SeismogramView, type DockMode } from "./seismogram";
import { MobileShell, mobileTabNodes, type MobileTab } from "./ui/mobileShell";
import { isTypingTarget, renderShortcutsList } from "./ui/shortcuts";
import { catalogOnlyBadge, sortEventsRecordedFirst, stationInspectTitle } from "./ui/catalogView";
import { trapTabKey } from "./ui/focusTrap";
import { formatCraftTelemetry } from "./ui/craftKinematics";
import { isMobileLayout, isTapGesture } from "./ui/touchPick";
import { TransectPanel } from "./ui/transectPanel";
import {
  advancePlay,
  clampToWindow,
  liveBadgeCopy,
  parseEphemWindow,
  stepByMs,
  TimeScrubber,
  type EphemWindow,
  type PlaySpeed,
} from "./ui/timeScrubber";
import type {
  Ce3Lpr,
  Ce5Lrpr,
  CreditsFile,
  DsnConfig,
  EventCatalog,
  GravityLegend,
  IlsaCatalog,
  IlsaClass,
  KaguyaLrs,
  LayerId,
  LunarMission,
  MissionsFile,
  MoonEvent,
  ProvenanceFile,
  RadarPanelMode,
  RadarSection,
  SpacecraftEphem,
  TourStop,
  TraceFile,
} from "./types";

const canvas = document.querySelector<HTMLCanvasElement>("#moon-canvas")!;
const labels = document.querySelector<HTMLElement>("#labels")!;
const scene = new MoonScene(canvas, labels);
const seismogram = new SeismogramView(document.querySelector<HTMLCanvasElement>("#seismogram")!);
const transectPanel = new TransectPanel(document.querySelector<HTMLElement>("#transect-panel")!);
const audio = new ReplayAudio();

let catalog: EventCatalog = {
  generated: "",
  longitudeConvention: "east-positive-0-360",
  events: [],
  deepNests: [],
  stations: [],
  counts: { events: 0, located: 0, withRecordings: 0, deepClusters: 0 },
};
let catalogReady = false;
let ephem: SpacecraftEphem | null = null;
let radar: RadarSection | null = null;
let kaguya: KaguyaLrs | null = null;
let ce3: Ce3Lpr | null = null;
let ce5: Ce5Lrpr | null = null;
let ilsa: IlsaCatalog | null = null;
let dsnConfig: DsnConfig | null = null;
let provenance: ProvenanceFile | null = null;
let legend: GravityLegend | null = null;
let tour: TourStop[] = [];
let credits: CreditsFile | null = null;
let missionsFile: MissionsFile | null = null;
let missionsOn = false;
let selectedMission: LunarMission | null = null;
let live = true;
let followEarth = true;
let currentTime = new Date();
let ephemWindow: EphemWindow | null = null;
let scrubPlaying = false;
let playSpeed: PlaySpeed = 1;
let lastFrameMs = 0;
let timeScrubber: TimeScrubber | null = null;
let selected: MoonEvent | null = null;
let filter: string = "recorded";
let query = "";
let traces: TraceFile[] = [];
let replayT0 = 0;
let replayDuration = 19.5;
let replaying = false;
let replayPaused = false;
let pausedProgress = 0;
let shortcutsOpen = false;
let radarOn = false;
let kaguyaOn = false;
let ce3On = false;
let ce5On = false;
let ilsaOn = false;
let ilsaFilter: "all" | "john" | "rover" | "payload" | "uncorrelated" = "all";
let selectedIlsaId: string | null = null;
let radarPanelMode: RadarPanelMode = "ce4";
let radarPanelOpen = false;
let radarPanelCollapsed = false;
let tourIndex = 0;
let tourActive = false;
let dsnTimer = 0;
let dockMode: DockMode = "waveform";
let raysOn = true;
let presentationOn = false;
let playerCollapsed = true;
let playerUserCollapsed = false;
let mobileHintDismissed = false;
let pickToastTimer = 0;
let shortcutsReturnFocus: HTMLElement | null = null;
let hoveredPickId: string | null = null;
let selectedPickId: string | null = null;
let interiorHudCollapsed = false;
let radarLightboxOpen = false;
let railCollapsed = false;
let transectSliceOn = true;
let transectId: TransectPresetId | "custom" | null = null;
let transectStart: LatLon | null = null;
let transectEnd: LatLon | null = null;
let transectSamples: TransectSample[] = [];
let transectDrawArmed = false;
let transectDrawFirst: LatLon | null = null;
let transectCollapsed = false;
let librationOpen = false;
let shareToastTimer = 0;
let pointerDownAt: { x: number; y: number; t: number } | null = null;
let mobileShell: MobileShell | null = null;
let moreMenuOpen = false;
let rafHandle = 0;
let renderLoopActive = false;
let suppressCanvasClick = false;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setText(id: string, value: string): void {
  $(id).textContent = value;
}

function currentShareUrl(): string {
  const url = new URL(window.location.href);
  url.search = "";
  if (selected) url.searchParams.set("event", selected.id);
  const layer = document.querySelector<HTMLButtonElement>("#layer-switch button.active")?.dataset.layer;
  if (layer && layer !== "optical") url.searchParams.set("layer", layer);
  const cut = Number(($("cutaway") as HTMLInputElement).value);
  if (cut > 0) url.searchParams.set("cutaway", cut >= 0.995 ? "1" : cut.toFixed(2));
  if (!live) url.searchParams.set("t", currentTime.toISOString());
  if (radarPanelMode === "kaguya" && kaguyaOn) url.searchParams.set("kaguya", "1");
  else if (radarPanelMode === "ce3" && ce3On) url.searchParams.set("radar", "ce3");
  else if (radarPanelMode === "ce5" && ce5On) url.searchParams.set("radar", "ce5");
  else if (radarOn) url.searchParams.set("radar", "1");
  else if (kaguyaOn) url.searchParams.set("kaguya", "1");
  else if (ce3On) url.searchParams.set("radar", "ce3");
  else if (ce5On) url.searchParams.set("radar", "ce5");
  if (ilsaOn) url.searchParams.set("ilsa", "1");
  if (tourActive && tour[tourIndex]) url.searchParams.set("tour", tour[tourIndex].id);
  if (dockMode === "spectrogram" || dockMode === "moveout" || dockMode === "traveltime") {
    url.searchParams.set("view", dockMode);
  }
  if (transectId) url.searchParams.set("transect", transectId);
  if (transectId === "custom" && transectStart && transectEnd) {
    url.searchParams.set("a", `${transectStart.lat.toFixed(3)},${transectStart.lon.toFixed(3)}`);
    url.searchParams.set("b", `${transectEnd.lat.toFixed(3)},${transectEnd.lon.toFixed(3)}`);
  }
  if (missionsOn) url.searchParams.set("missions", "1");
  return url.toString();
}

function setFollowEarth(on: boolean): void {
  followEarth = on;
  const toggle = document.getElementById("toggle-follow-earth") as HTMLInputElement | null;
  if (toggle) toggle.checked = on;
}

function setBadge(id: string, short: string, long: string): void {
  const el = $(id);
  el.innerHTML = `<span class="badge-short">${escapeHtml(short)}</span><span class="badge-long">${escapeHtml(long)}</span>`;
}

function setMoreMenuOpen(open: boolean): void {
  moreMenuOpen = open;
  $("more-menu").hidden = !open;
  $("btn-more").setAttribute("aria-expanded", open ? "true" : "false");
}

function closeMobileConflicts(): void {
  setMoreMenuOpen(false);
  setLibrationOpen(false);
  timeScrubber?.setOpen(false);
  closeMissionCard();
  ($("audit") as HTMLDialogElement).close();
  ($("credits") as HTMLDialogElement).close();
  setShortcutsOpen(false);
}

function openMobileTab(tab: MobileTab): void {
  if (!isMobileLayout() || !mobileShell) return;
  closeMobileConflicts();
  if (tab === "time") timeScrubber?.setOpen(true);
  else timeScrubber?.setOpen(false);
  if (tab === "radar") {
    radarPanelOpen = radarOn || kaguyaOn || ce3On || ce5On || radarPanelOpen;
    renderRadarPanel();
    requestAnimationFrame(() => $("radar-panel").scrollIntoView({ block: "nearest" }));
  }
  if (tab === "seismic" && ilsaOn) {
    requestAnimationFrame(() => $("ilsa-panel").scrollIntoView({ block: "nearest" }));
  }
  if (tab === "gravity" && transectId) {
    transectCollapsed = false;
    transectPanel.setCollapsed(false);
    $("transect-panel").hidden = false;
  }
  mobileShell.open(tab, mobileTabNodes(tab));
  mobileShell.body.scrollTop = 0;
  seismogram.resize();
  transectPanel.resize();
}

function toggleMobileTab(tab: MobileTab): void {
  if (!mobileShell) return;
  if (tab === "tour") {
    mobileShell.close();
    if (tourActive) exitTour();
    else void applyTourStop(0);
    return;
  }
  if (mobileShell.activeTab() === tab) {
    mobileShell.close();
    if (tab === "time") timeScrubber?.setOpen(false);
    return;
  }
  openMobileTab(tab);
}

function syncMobileChrome(): void {
  const mobile = isMobileLayout();
  document.body.classList.toggle("mobile-ui", mobile);
  if (!mobile) {
    mobileShell?.restore();
    mobileShell?.close();
    setMoreMenuOpen(false);
    $("panel-left").classList.remove("open");
    $("panel-right").classList.remove("open");
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function settleMobileFlyViewport(): Promise<void> {
  if (!isMobileLayout()) return;
  await nextFrame();
  await nextFrame();
}

function uniqueStations(event: MoonEvent): string[] {
  return [...new Set(event.recordings.map((r) => r.station))];
}

function renderInteriorLegend(): void {
  const rows = layerLegendRows();
  const html = rows
    .map(
      (row) =>
        `<div class="row-item"><span class="swatch" style="background:${row.color}"></span><span><strong>${row.name}</strong> · ${row.depth}<br />${row.velocity}</span></div>`,
    )
    .join("");
  $("interior-legend").innerHTML = html;
  $("interior-hud-rows").innerHTML = html;
  const cut = Number(($("cutaway") as HTMLInputElement).value);
  const show = cut > 0.02;
  $("interior-legend").hidden = !show;
  $("interior-hud").hidden = !show;
  syncMobileColdOpen();
}

function setDockMode(mode: DockMode): void {
  dockMode = mode;
  seismogram.setMode(mode);
  const canvas = $("seismogram");
  canvas.classList.toggle("tall", mode !== "waveform");
  document.body.classList.toggle("dock-tall", mode !== "waveform");
  for (const btn of $("dock-modes").querySelectorAll("button")) {
    btn.classList.toggle("active", (btn as HTMLButtonElement).dataset.dock === mode);
  }
  const fullBtn = document.getElementById("btn-travel-full");
  if (fullBtn) fullBtn.hidden = mode !== "traveltime";
  seismogram.resize();
  if (mode === "spectrogram") void refreshSpectrogram();
  history.replaceState(null, "", currentShareUrl());
}

function renderLibrationPanel(state = computeLunarState(currentTime)): void {
  setText("libration-phase", `${state.phaseName} · ${(state.phaseFraction * 100).toFixed(1)}% lit`);
  $("libration-kv").innerHTML = `
    <dt>Illuminated</dt><dd>${(state.phaseFraction * 100).toFixed(1)}%</dd>
    <dt>Phase</dt><dd>${state.phaseName}</dd>
    <dt>Libration lon</dt><dd>${state.librationLon.toFixed(2)}°</dd>
    <dt>Libration lat</dt><dd>${state.librationLat.toFixed(2)}°</dd>
    <dt>Earth–Moon</dt><dd>${state.distanceKm.toFixed(0)} km</dd>
    <dt>Sub-solar</dt><dd>${formatLat(state.subSolarLat)} ${formatLon(state.subSolarLon)}</dd>
    <dt>Sub-Earth</dt><dd>${formatLat(state.subEarthLat)} ${formatLon(state.subEarthLon)}</dd>
  `;
}

function setLibrationOpen(open: boolean): void {
  librationOpen = open;
  $("libration-panel").hidden = !open;
  $("badge-live").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) renderLibrationPanel();
}

function showShareToast(message: string): void {
  const toast = $("share-toast");
  toast.hidden = false;
  toast.textContent = message;
  window.clearTimeout(shareToastTimer);
  shareToastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 1600);
}

function setTransectChrome(open: boolean): void {
  document.body.classList.toggle("transect-docked", open && !transectCollapsed);
  $("transect-chip").hidden = !(open && transectCollapsed);
  if (!open) {
    $("transect-panel").hidden = true;
    $("transect-chip").hidden = true;
    document.body.classList.remove("transect-docked");
  }
}

function parseLatLonPair(value: string | null): LatLon | null {
  if (!value) return null;
  const [latS, lonS] = value.split(",");
  const lat = Number(latS);
  const lon = Number(lonS);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

async function applyTransect(
  id: TransectPresetId | "custom",
  start: LatLon,
  end: LatLon,
  fly: boolean,
): Promise<void> {
  await loadTransectRasters();
  const samples = sampleTransect(start, end, DEFAULT_TRANSECT_SAMPLES);
  transectId = id;
  transectStart = start;
  transectEnd = end;
  transectSamples = samples;
  transectDrawArmed = false;
  transectDrawFirst = null;
  $("btn-draw-transect").classList.remove("active");
  const preset = id === "custom" ? null : presetById(id);
  const lengthKm = greatCircleDistanceKm(start, end);
  const peak = masconPeak(samples);
  const title = preset?.name ?? "Custom transect";
  const note =
    `${preset?.summary ?? "User-drawn great-circle profile."} ` +
    `Length ${lengthKm.toFixed(0)} km. Sampled from LOLA RG8, GRAIL Bouguer L600, and Wieczorek Model 1 crust. ` +
    (peak ? `Mascon peak ${peak.bouguerMgal.toFixed(0)} mGal at ${peak.distanceKm.toFixed(0)} km.` : "");
  transectCollapsed = false;
  transectPanel.setProfile(title, samples, note, { title, start, end });
  setTransectChrome(true);
  if (isMobileLayout()) openMobileTab("gravity");
  scene.setTransect(samples, start, end);
  scene.setTransectCurtainVisible(transectSliceOn);
  $("btn-transect-slice").classList.toggle("active", transectSliceOn);
  $("btn-transect-slice").setAttribute("aria-pressed", transectSliceOn ? "true" : "false");
  for (const btn of $("transect-presets").querySelectorAll("button")) {
    btn.classList.toggle("active", (btn as HTMLButtonElement).dataset.transect === id);
  }
  if (fly) {
    await settleMobileFlyViewport();
    setFollowEarth(false);
    const mid = interpolateGreatCircle(start, end, 0.5);
    scene.flyToTransect(start, end, mid, lengthKm);
  }
  history.replaceState(null, "", currentShareUrl());
}

function clearTransect(): void {
  transectId = null;
  transectStart = null;
  transectEnd = null;
  transectSamples = [];
  transectDrawArmed = false;
  transectDrawFirst = null;
  transectCollapsed = false;
  transectPanel.clear();
  scene.clearTransect();
  setTransectChrome(false);
  $("btn-draw-transect").classList.remove("active");
  for (const btn of $("transect-presets").querySelectorAll("button")) btn.classList.remove("active");
  history.replaceState(null, "", currentShareUrl());
}

async function decodeHistoricAudio(trace: TraceFile): Promise<{ samples: Float32Array; sampleRateHz: number } | null> {
  const paths = [trace.audioOpus, trace.audioMp3].filter((p): p is string => Boolean(p));
  for (const path of paths) {
    try {
      const res = await fetch(dataUrl(path));
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      await ctx.close();
      const ch0 = decoded.getChannelData(0);
      const samples = new Float32Array(ch0.length);
      if (decoded.numberOfChannels > 1) {
        const ch1 = decoded.getChannelData(1);
        for (let i = 0; i < ch0.length; i++) samples[i] = 0.5 * (ch0[i] + ch1[i]);
      } else {
        samples.set(ch0);
      }
      return { samples, sampleRateHz: decoded.sampleRate };
    } catch {
      /* try the next container */
    }
  }
  return null;
}

async function refreshSpectrogram(): Promise<void> {
  const trace = traces[0];
  if (!trace) {
    seismogram.setSpectrogramSource(null);
    return;
  }
  const decoded = await decodeHistoricAudio(trace);
  if (!decoded) {
    seismogram.setSpectrogramSource({
      samples: trace.samples,
      sampleRateHz: Math.max(0.2, (trace.samples.length - 1) / Math.max(1, trace.durationS)),
      durationS: trace.durationS,
      eventOffsetS: trace.eventOffsetS,
      label: `${trace.station} ${trace.channel}`,
      note: "Audio decode failed; STFT uses the shipped peak-preserving trace and cannot resolve 0.1–10 Hz.",
    });
    return;
  }
  const lunarRate = decoded.sampleRateHz / (trace.speedup || 200);
  seismogram.setSpectrogramSource({
    samples: decoded.samples,
    sampleRateHz: lunarRate,
    durationS: decoded.samples.length / lunarRate,
    eventOffsetS: 0,
    label: `${trace.station} ${trace.channel}`,
    note: `STFT of historic Apollo audio · lunar Hz = playback Hz / ${trace.speedup} · Hann/FFT`,
  });
}

function visibleEvents(): MoonEvent[] {
  const q = query.trim().toLowerCase();
  const matches = catalog.events.filter((event) => {
    if (filter === "recorded" && event.recordings.length === 0) return false;
    if (filter === "multistation" && uniqueStations(event).length < 2) return false;
    if (filter !== "all" && filter !== "recorded" && filter !== "multistation" && event.type !== filter) return false;
    if (!q) return true;
    return `${event.id} ${event.name} ${event.type} ${event.cluster ?? ""}`.toLowerCase().includes(q);
  });
  return sortEventsRecordedFirst(matches);
}

function renderCatalog(): void {
  const list = $("catalog");
  list.innerHTML = "";
  const matches = visibleEvents();
  const shown = matches.slice(0, 180);
  setText(
    "catalog-count",
    `${catalog.counts.events.toLocaleString()} catalog events · ${catalog.counts.located.toLocaleString()} located · ${catalog.counts.withRecordings} with recordings. Showing ${shown.length} of ${matches.length}.`,
  );
  for (const event of shown) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.event = event.id;
    if (selected?.id === event.id) btn.classList.add("active");
    const when = event.time ? event.time.replace("T", " ").replace("Z", " UTC") : "time unknown";
    const where = event.lat == null ? "unlocated" : `${event.lat.toFixed(2)}°, ${event.lon!.toFixed(2)}°E`;
    const multi = uniqueStations(event).length >= 2 ? ` · <span class="multi">${uniqueStations(event).length} stations</span>` : "";
    const catalogOnly = catalogOnlyBadge(event);
    const badge = catalogOnly ? ` <span class="catalog-only">${catalogOnly}</span>` : "";
    btn.innerHTML = `${event.name}${badge}<span class="meta">${when} · ${event.type.replaceAll("_", " ")} · ${where}${multi}</span>`;
    btn.addEventListener("click", () => {
      void selectEvent(event, true);
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
  const timeline = $("timeline");
  timeline.innerHTML = "";
  const recorded = catalog.events.filter((e) => e.recordings.length > 0);
  const times = recorded.map((e) => Date.parse(e.time)).filter((t) => Number.isFinite(t));
  const min = Math.min(...times);
  const max = Math.max(...times);
  for (const event of recorded) {
    const span = document.createElement("span");
    const u = (Date.parse(event.time) - min) / Math.max(1, max - min);
    span.style.height = `${30 + u * 70}%`;
    span.title = event.name;
    span.style.background = event.type === "deep_moonquake" ? "#c77dcc" : "#3d5c73";
    span.addEventListener("click", () => void selectEvent(event, true));
    timeline.appendChild(span);
  }
}

function applyHonestyBadge(): void {
  const copy = liveBadgeCopy(currentTime, new Date());
  setBadge("badge-live", copy.short, copy.long);
  $("badge-live").classList.toggle("live", !copy.scrub);
  $("badge-live").classList.toggle("scrub", copy.scrub);
}

function syncTimeUi(): void {
  timeScrubber?.sync(currentTime, scrubPlaying, playSpeed);
  const local = $("time-scrub") as HTMLInputElement | null;
  if (local && document.activeElement !== local) {
    local.value = currentTime.toISOString().slice(0, 16);
  }
  $("btn-live").classList.toggle("active", live);
  $("btn-event-time").classList.toggle("active", !live && Boolean(selected?.time) && currentTime.toISOString() === new Date(selected!.time).toISOString());
}

function setClock(date: Date, opts: { live?: boolean; follow?: boolean } = {}): void {
  currentTime = date;
  live = opts.live ?? false;
  if (opts.follow != null) setFollowEarth(opts.follow);
  else if (!live) setFollowEarth(false);
  if (live) scrubPlaying = false;
  syncTimeUi();
  history.replaceState(null, "", currentShareUrl());
}

function snapLiveNow(): void {
  scrubPlaying = false;
  live = true;
  currentTime = new Date();
  setFollowEarth(true);
  syncTimeUi();
  history.replaceState(null, "", currentShareUrl());
}

function scrubTo(date: Date): void {
  const ms = ephemWindow ? clampToWindow(date.getTime(), ephemWindow) : date.getTime();
  scrubPlaying = false;
  setClock(new Date(ms), { live: false, follow: false });
}

function updateAstroHud(): void {
  const state = computeLunarState(currentTime);
  const badge = liveBadgeCopy(currentTime, new Date());
  const phaseCopy = `${state.phaseName} · ${(state.phaseFraction * 100).toFixed(0)}% lit`;
  setText("phase-readout", `${state.phaseName} · ${(state.phaseFraction * 100).toFixed(1)}% lit`);
  const phasePill = document.getElementById("mobile-phase-pill");
  if (phasePill) {
    phasePill.hidden = !isMobileLayout();
    phasePill.textContent = phaseCopy;
  }
  setText(
    "clock-readout",
    `${currentTime.toISOString().replace(".000", "")} · ${badge.scrub ? "TIME-SCRUB" : "Live"}`,
  );
  $("astro-kv").innerHTML = `
    <dt>Sub-solar</dt><dd>${formatLat(state.subSolarLat)} ${formatLon(state.subSolarLon)}</dd>
    <dt>Sub-Earth</dt><dd>${formatLat(state.subEarthLat)} ${formatLon(state.subEarthLon)}</dd>
    <dt>Libration</dt><dd>${state.librationLat.toFixed(2)}°, ${state.librationLon.toFixed(2)}°</dd>
    <dt>Distance</dt><dd>${state.distanceKm.toFixed(0)} km</dd>
    <dt>Textures</dt><dd>${scene.textureNote}</dd>
  `;
  if (librationOpen) renderLibrationPanel(state);
  applyHonestyBadge();
  timeScrubber?.sync(currentTime, scrubPlaying, playSpeed);
  scene.applyAstronomy(state, followEarth);
  scene.updateSpacecraft(currentTime);
}

function clearSelectedEvent(): void {
  selected = null;
  traces = [];
  replaying = false;
  replayPaused = false;
  pausedProgress = 0;
  audio.stop();
  scene.clearWavefront();
  scene.setSelectedSeismic(null, []);
  seismogram.setEvent(null);
  seismogram.setTraces([]);
  seismogram.setSpectrogramSource(null);
  seismogram.setProgress(0);
  setText("player-title", "No event selected");
  setText("player-kicker", "Historic replay");
  setText("trace-label", "Trace idle");
  setText("audio-label", "Audio idle");
  $("inspect").textContent = "Click a station, event, or orbiter.";
  selectedPickId = null;
  playerUserCollapsed = false;
  syncPlayerChrome();
  renderCatalog();
}

async function selectEvent(event: MoonEvent, fly: boolean): Promise<void> {
  selected = event;
  playerUserCollapsed = false;
  setText("player-title", event.name);
  syncPlayerChrome();
  if (isMobileLayout() && !tourActive) openMobileTab("seismic");
  renderCatalog();
  setText("player-kicker", `Historic · ${event.type.replaceAll("_", " ")}`);
  const depth = event.depthKm == null ? "depth unpublished" : `Depth ${event.depthKm} km.`;
  $("inspect").textContent = `${event.notes} ${depth}`.trim();
  if (fly && event.lat != null && event.lon != null) {
    setFollowEarth(false);
    scene.flyToLatLon(event.lat, event.lon, eventFlyDistance(isMobileLayout(), (event.depthKm ?? 0) > 200));
  }
  traces = [];
  if (event.recordings.length === 0) {
    seismogram.setEvent(event);
    seismogram.setTraces([]);
    scheduleSeismogramResize();
    scene.setSelectedSeismic(event, []);
    setText("trace-label", "No archived waveform for this catalog event");
    setText("audio-label", "No recording");
  } else {
    for (const rec of event.recordings) {
      const trace = await loadTrace(rec.trace);
      if (trace) traces.push(trace);
    }
    seismogram.setEvent(event);
    seismogram.setStations(catalog.stations);
    seismogram.setTraces(traces);
    scheduleSeismogramResize();
    scene.setSelectedSeismic(event, traces);
    if (raysOn) scene.setRaysEnabled(true);
    void refreshSpectrogram();
    setText(
      "trace-label",
      traces.length
        ? `Historic PSE · ${traces.map((t) => `${t.station} ${t.channel}`).join(", ")}`
        : "Historic trace failed to load",
    );
    setText("audio-label", traces.length ? "Historic recording ready" : "Audio idle");
  }
  if (isMobileLayout() && mobileShell?.activeTab() === "seismic") {
    openMobileTab("seismic");
  }
  history.replaceState(null, "", currentShareUrl());
}

async function playSelected(): Promise<void> {
  if (!selected) {
    const fallback = catalog.events.find((e) => e.id === "a14_sivb");
    if (fallback) await selectEvent(fallback, true);
  }
  if (!selected || selected.recordings.length === 0) return;
  if (!traces.length) await selectEvent(selected, false);
  const primary = traces[0];
  if (!primary) return;
  replaying = true;
  replayPaused = false;
  pausedProgress = 0;
  replayT0 = performance.now();
  replayDuration = primary.audioDurationS || 19.5;
  setFollowEarth(false);
  if (selected.lat != null && selected.lon != null) {
    scene.flyToLatLon(selected.lat, selected.lon, eventFlyDistance(isMobileLayout(), (selected.depthKm ?? 0) > 200));
  }
  setText("audio-label", "Starting historic Apollo recording…");
  try {
    await audio.play({
      opus: primary.audioOpus,
      mp3: primary.audioMp3,
      speedup: primary.speedup,
    });
    setText("audio-label", audio.label);
  } catch {
    setText("audio-label", "Audio needs a click — waveform replay continues");
  }
}

function pauseReplay(): void {
  if (!replaying) return;
  pausedProgress = replayProgress(performance.now());
  replaying = false;
  replayPaused = true;
  audio.pause();
  setText("audio-label", audio.label || "Paused");
}

async function resumeReplay(): Promise<void> {
  if (!replayPaused || !selected) return;
  replaying = true;
  replayPaused = false;
  replayT0 = performance.now() - pausedProgress * replayDuration * 1000;
  try {
    await audio.resume();
    setText("audio-label", audio.label);
  } catch {
    setText("audio-label", "Audio needs a click — waveform replay continues");
  }
}

async function toggleSeismicPlayback(): Promise<void> {
  if (!selected?.recordings.length) return;
  if (replaying) {
    pauseReplay();
    return;
  }
  if (replayPaused) {
    await resumeReplay();
    return;
  }
  await playSelected();
}

function stopReplay(): void {
  replaying = false;
  replayPaused = false;
  pausedProgress = 0;
  audio.stop();
  if (selected) scene.showWavefront(selected, 0);
  scene.setReplayLunarTime(-1);
  seismogram.setProgress(0);
  setText("audio-label", "Audio idle");
}

function applyLayerLegend(layer: LayerId): void {
  const box = $("legend");
  if (!legend || layer === "optical") {
    box.hidden = true;
    return;
  }
  const spec = layer === "bouguer" ? legend.bouguer : legend.crust;
  box.hidden = false;
  setText("legend-title", `${spec.title} · ${spec.units}`);
  setText("legend-min", `${spec.min}`);
  setText("legend-max", `${spec.max}`);
  $("legend-bar").style.background = `linear-gradient(90deg, ${spec.stops.join(",")})`;
  const img = $("legend-image") as HTMLImageElement;
  img.src = dataUrl(spec.legendImage);
  img.alt = `${spec.title} colorbar`;
  img.hidden = false;
  setText("legend-source", spec.source);
}

function renderRadarPanel(): void {
  const panel = $("radar-panel");
  const chip = $("radar-chip");
  const showCe4 = radarPanelMode === "ce4" && radarOn && radar;
  const showKaguya = radarPanelMode === "kaguya" && kaguyaOn && kaguya;
  const showCe3 = radarPanelMode === "ce3" && ce3On && ce3;
  const showCe5 = radarPanelMode === "ce5" && ce5On && ce5;
  const available = Boolean(showCe4 || showKaguya || showCe3 || showCe5);
  const open = radarPanelOpen && available && !radarPanelCollapsed;
  panel.hidden = !open;
  chip.hidden = !(radarPanelOpen && available && radarPanelCollapsed);
  chip.textContent =
    radarPanelMode === "kaguya"
      ? "Kaguya radargram"
      : radarPanelMode === "ce3"
        ? "Chang'e-3 radargram"
        : radarPanelMode === "ce5"
          ? "Chang'e-5 radargram"
          : "Chang'e-4 radargram";
  panel.classList.toggle("kaguya", radarPanelMode === "kaguya");
  panel.classList.toggle("collapsed", radarPanelCollapsed);
  document.body.classList.toggle("radar-docked", open);
  document.body.classList.toggle("radar-chip-visible", !chip.hidden);
  for (const btn of $("radar-switch").querySelectorAll("button")) {
    btn.classList.toggle("active", (btn as HTMLButtonElement).dataset.radarMode === radarPanelMode);
  }
  const ce5Note = document.getElementById("radar-ce5-note");
  if (ce5Note) ce5Note.hidden = !(showCe5 && ce5);
  if (!open) return;
  const img = $("radar-image") as HTMLImageElement;
  if (showKaguya && kaguya) {
    setText("radar-kicker", "Historic · Kaguya LRS · 2008");
    img.src = dataUrl(kaguya.panel);
    img.alt = "Kaguya LRS radargrams for Mare Crisium and Mare Serenitatis";
    const lengths = kaguya.tracks.map((t) => `${t.region} ${t.lengthKm.toFixed(0)} km`).join("; ");
    setText(
      "radar-caption",
      `Historic 2008 data. ${kaguya.frequencyMhz} MHz SAR, ~75 m vacuum range resolution, ${kaguya.rangePixelM} m/pixel. Apparent depth is vacuum range (${kaguya.apparentDepthMinM} to ${kaguya.apparentDepthMaxM} m). Real depth assumes εr = ${kaguya.epsR.toFixed(1)} (${kaguya.realDepthFormula}). Vacuum apparent depth vs real depth is labeled on the panel. Tracks: ${lengths}. Curtains stand above the mare floors with labeled vertical exaggeration. ${kaguya.epsRNote}`,
    );
    return;
  }
  if (showCe3 && ce3) {
    setText("radar-kicker", "Historic · Chang'e-3 LPR · Mare Imbrium");
    img.src = dataUrl(ce3.panel);
    img.alt = "Chang'e-3 Yutu LPR channel 2B radargram";
    setText(
      "radar-caption",
      `${ce3.name} at 44.12°N, 19.51°W. Route distance ${ce3.distanceMinM.toFixed(1)}–${ce3.distanceMaxM.toFixed(1)} m; elevation ${ce3.elevationMinM.toFixed(2)} to ${ce3.elevationMaxM.toFixed(2)} m; ${ce3.nTraces} traces. Depths are approximate: the displayed apparent-depth axis assumes a dielectric εr and is not an independently verified depth scale (${ce3.apparentDepthMinM} to ${ce3.apparentDepthMaxM} m at εr = 1). ${ce3.caveat}`,
    );
    return;
  }
  if (showCe5 && ce5) {
    setText("radar-kicker", "Historic · Chang'e-5 LRPR · Oceanus Procellarum");
    img.src = dataUrl(ce5.panel);
    img.alt = "Chang'e-5 LRPR antenna-pair radargram";
    setText(
      "radar-caption",
      `${ce5.name} at 43.06°N, 51.92°W. Stationary 12-antenna array: columns are antenna pairs vs two-way travel time, with no uncalibrated depth axis. ${ce5.nTraces} Tx-Rx traces, sample interval ${ce5.sampleIntervalPs} ps, ${ce5.startUtc}. ${ce5.geometry} ${ce5.caveat}`,
    );
    return;
  }
  if (showCe4 && radar) {
    setText("radar-kicker", "Historic · Chang'e-4 LPR");
    img.src = dataUrl(radar.annotated);
    img.alt = "Chang'e-4 low-frequency radargram";
    setText(
      "radar-caption",
      `${radar.name}. Depth axis uses an assumed ${radar.velocityMPerNs} m/ns (${radar.depthMinM} to ${radar.depthMaxM} m). Ground-track spacing along the Roncoroni et al. (2024) rover path is approximate. The globe fence is vertically and laterally exaggerated for visibility: true path length is ${radar.pathLengthM.toFixed(0)} m. ${radar.caveat}`,
    );
  }
}

async function ensureRadarLoaded(): Promise<void> {
  if (!radar) radar = await loadRadar();
}

async function ensureKaguyaLoaded(): Promise<void> {
  if (!kaguya) kaguya = await loadKaguyaLrs();
}

async function ensureCe3Loaded(): Promise<void> {
  if (!ce3) ce3 = await loadCe3Lpr();
}

async function ensureCe5Loaded(): Promise<void> {
  if (!ce5) ce5 = await loadCe5Lrpr();
}

async function ensureIlsaLoaded(): Promise<void> {
  if (!ilsa) ilsa = await loadIlsaCatalog();
}

function fallbackRadarMode(): RadarPanelMode | null {
  if (radarOn) return "ce4";
  if (ce3On) return "ce3";
  if (ce5On) return "ce5";
  if (kaguyaOn) return "kaguya";
  return null;
}

async function setRadarVisible(on: boolean, fly: boolean): Promise<void> {
  if (on) await ensureRadarLoaded();
  radarOn = on;
  ($("toggle-radar") as HTMLInputElement).checked = on;
  await scene.setRadar(radar, on);
  $("radar-scale-note").hidden = !on;
  if (on) {
    radarPanelMode = "ce4";
    radarPanelOpen = true;
    radarPanelCollapsed = false;
  } else {
    const next = fallbackRadarMode();
    if (!next) {
      radarPanelOpen = false;
      radarPanelCollapsed = false;
    } else {
      radarPanelMode = next;
    }
  }
  renderRadarPanel();
  if (on && isMobileLayout()) openMobileTab("radar");
  if (on && fly && radar) {
    await settleMobileFlyViewport();
    setFollowEarth(false);
    scene.flyToRadar(radar);
  }
  history.replaceState(null, "", currentShareUrl());
}

async function setKaguyaVisible(on: boolean, flyTrackId?: string): Promise<void> {
  if (on) await ensureKaguyaLoaded();
  kaguyaOn = on;
  ($("toggle-kaguya") as HTMLInputElement).checked = on;
  await scene.setKaguyaRadar(kaguya, on);
  $("kaguya-scale-note").hidden = !on;
  if (on) {
    radarPanelMode = "kaguya";
    radarPanelOpen = true;
    radarPanelCollapsed = false;
  } else {
    const next = fallbackRadarMode();
    if (!next) {
      radarPanelOpen = false;
      radarPanelCollapsed = false;
    } else {
      radarPanelMode = next;
    }
  }
  renderRadarPanel();
  if (on && isMobileLayout()) openMobileTab("radar");
  if (on && flyTrackId && kaguya) {
    await settleMobileFlyViewport();
    setFollowEarth(false);
    if (flyTrackId === "crisium" || flyTrackId === "serenitatis") scene.flyToKaguyaOverview(flyTrackId);
    else scene.flyToKaguyaOverview();
  }
  history.replaceState(null, "", currentShareUrl());
}

async function setCe3Visible(on: boolean, fly: boolean): Promise<void> {
  if (on) await ensureCe3Loaded();
  ce3On = on;
  ($("toggle-ce3") as HTMLInputElement).checked = on;
  await scene.setCe3Radar(ce3, on);
  $("ce3-scale-note").hidden = !on;
  if (on) {
    radarPanelMode = "ce3";
    radarPanelOpen = true;
    radarPanelCollapsed = false;
  } else {
    const next = fallbackRadarMode();
    if (!next) {
      radarPanelOpen = false;
      radarPanelCollapsed = false;
    } else {
      radarPanelMode = next;
    }
  }
  renderRadarPanel();
  if (on && isMobileLayout()) openMobileTab("radar");
  if (on && fly && ce3) {
    await settleMobileFlyViewport();
    setFollowEarth(false);
    scene.flyToCe3(ce3);
  }
  history.replaceState(null, "", currentShareUrl());
}

async function setCe5Visible(on: boolean, fly: boolean): Promise<void> {
  if (on) await ensureCe5Loaded();
  ce5On = on;
  ($("toggle-ce5") as HTMLInputElement).checked = on;
  await scene.setCe5Radar(ce5, on);
  $("ce5-scale-note").hidden = !on;
  if (on) {
    radarPanelMode = "ce5";
    radarPanelOpen = true;
    radarPanelCollapsed = false;
  } else {
    const next = fallbackRadarMode();
    if (!next) {
      radarPanelOpen = false;
      radarPanelCollapsed = false;
    } else {
      radarPanelMode = next;
    }
  }
  renderRadarPanel();
  if (on && isMobileLayout()) openMobileTab("radar");
  if (on && fly && ce5) {
    await settleMobileFlyViewport();
    setFollowEarth(false);
    scene.flyToCe5(ce5);
  }
  history.replaceState(null, "", currentShareUrl());
}

function ilsaClassForFilter(filter: typeof ilsaFilter): IlsaClass | null {
  if (filter === "rover") return "Rover movement";
  if (filter === "payload") return "Payload";
  if (filter === "uncorrelated") return "Uncorrelated";
  return null;
}

function renderIlsaPanel(): void {
  const panel = $("ilsa-panel");
  const toggle = document.getElementById("toggle-ilsa") as HTMLInputElement | null;
  if (toggle) toggle.checked = ilsaOn;
  panel.hidden = !ilsaOn;
  for (const btn of $("ilsa-filters").querySelectorAll("button")) {
    btn.classList.toggle("active", (btn as HTMLButtonElement).dataset.ilsaFilter === ilsaFilter);
  }
  if (!ilsaOn || !ilsa) return;
  const johnList = $("ilsa-john");
  const catalogList = $("ilsa-catalog");
  johnList.replaceChildren();
  catalogList.replaceChildren();
  const classFilter = ilsaClassForFilter(ilsaFilter);
  const johnRows = ilsa.johnRecords.filter((row) => !classFilter || row.classification === classFilter);
  const showJohn = ilsaFilter === "all" || ilsaFilter === "john" || Boolean(classFilter);
  if (showJohn) {
    for (const row of johnRows) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "john";
      btn.dataset.ilsaId = row.eventId;
      btn.innerHTML = `<strong>${escapeHtml(row.utc)}</strong><span class="meta">${escapeHtml(row.classification)} · ${escapeHtml(row.durationS)} s · ${escapeHtml(row.event)}</span>`;
      li.appendChild(btn);
      johnList.appendChild(li);
    }
  }
  const events = ilsa.events.filter((row) => {
    if (ilsaFilter === "john") return row.inJohnTable1;
    if (classFilter) return row.classification === classFilter;
    return true;
  });
  setText("ilsa-count", `${events.length} catalog events shown · ${ilsa.johnRecords.length} John et al. (2024) Table 1 records`);
  const johnNote = document.getElementById("ilsa-john-note");
  if (johnNote) johnNote.hidden = ilsaFilter !== "john" && ilsaFilter !== "all";
  for (const row of events) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    if (row.inJohnTable1) btn.className = "john";
    btn.dataset.ilsaId = row.eventId;
    const duration = row.durationS == null ? "duration not listed" : `${row.durationS.toFixed(3)} s transcription`;
    btn.innerHTML = `<strong>${escapeHtml(row.timeUtc)}</strong><span class="meta">${escapeHtml(row.classification)} · ${escapeHtml(row.cls)} · ${escapeHtml(duration)}${row.inJohnTable1 ? " · John Table 1" : ""}</span>`;
    li.appendChild(btn);
    catalogList.appendChild(li);
  }
  if (selectedIlsaId) inspectIlsa(selectedIlsaId);
}

function inspectIlsa(id: string): void {
  if (!ilsa) return;
  selectedIlsaId = id;
  const john = ilsa.johnRecords.find((row) => row.eventId === id || row.eventId.replace(/[CU]$/, "") === id.replace(/_[CU]$/, ""));
  const event = ilsa.events.find((row) => row.eventId === id);
  if (john) {
    setText(
      "ilsa-inspect",
      `${john.utc}. Duration ${john.durationS} s. Classification: ${john.classification}. ${john.event}. ${john.crossCheck} ${ilsa.crossCheckNote}`,
    );
    return;
  }
  if (event) {
    const duration = event.durationS == null ? "Duration not listed in the transcription." : `Transcription duration ${event.durationS} s (author measurement, not an ISRO Table 1 value).`;
    setText(
      "ilsa-inspect",
      `${event.timeUtc}. Classification: ${event.classification} (${event.cls}). ${duration} Verdict: ${event.verdict}.`,
    );
  }
}

async function setIlsaVisible(on: boolean, fly: boolean): Promise<void> {
  if (on) await ensureIlsaLoaded();
  ilsaOn = on && Boolean(ilsa);
  if (ilsaOn) closeRadarPanel();
  renderIlsaPanel();
  if (ilsaOn) {
    if (!missionsOn) setMissionsVisible(true);
    if (isMobileLayout()) openMobileTab("seismic");
    if (fly && ilsa) {
      setFollowEarth(false);
      scene.flyToLatLon(ilsa.lat, ilsa.lon, 1.85);
    }
    requestAnimationFrame(() => {
      const heading = $("toggle-ilsa").closest("label")?.previousElementSibling;
      (heading ?? $("ilsa-panel")).scrollIntoView({ block: "start" });
    });
  }
  history.replaceState(null, "", currentShareUrl());
}

function closeRadarPanel(): void {
  radarPanelOpen = false;
  radarPanelCollapsed = false;
  renderRadarPanel();
}

function setMissionsVisible(on: boolean): void {
  missionsOn = on;
  const toggle = document.getElementById("toggle-missions") as HTMLInputElement | null;
  if (toggle) toggle.checked = on;
  scene.setMissionsVisible(on);
  if (!on) closeMissionCard();
  history.replaceState(null, "", currentShareUrl());
}

function closeMissionCard(): void {
  selectedMission = null;
  $("mission-card").hidden = true;
  $("btn-mission-ilsa").hidden = true;
}

function showMissionCard(mission: LunarMission, fly: boolean): void {
  selectedMission = mission;
  if (isMobileLayout()) mobileShell?.close();
  $("mission-card").hidden = false;
  setText("mission-kicker", mission.kind === "upcoming_geophysics" ? "Upcoming · planning pin" : "Historic landing site");
  setText("mission-title", mission.name);
  setText(
    "mission-meta",
    `${mission.agency} · ${mission.date} · ${mission.site} · ${mission.lat.toFixed(3)}°, ${mission.lon.toFixed(3)}°E`,
  );
  setText("mission-notes", mission.notes);
  $("inspect").textContent = `${mission.name}: ${mission.notes}`;
  $("btn-mission-ilsa").hidden = mission.id !== "chandrayaan3";
  if (fly) {
    setFollowEarth(false);
    scene.flyToLatLon(mission.lat, mission.lon, mission.lat < -70 ? 1.85 : 2.05);
  }
}

async function closeTourConflicts(stop: TourStop): Promise<void> {
  setLibrationOpen(false);
  timeScrubber?.setOpen(false);
  closeMissionCard();
  ($("audit") as HTMLDialogElement).close();
  ($("credits") as HTMLDialogElement).close();
  setShortcutsOpen(false);
  if (isMobileLayout()) mobileShell?.close();
  if (!stop.radar_id && radarOn) await setRadarVisible(false, false);
  if (!stop.kaguya_id && kaguyaOn) await setKaguyaVisible(false);
  if (ce3On) await setCe3Visible(false, false);
  if (ce5On) await setCe5Visible(false, false);
  if (!stop.transect_id && transectId) clearTransect();
  if (!stop.event_id) {
    setDockMode("waveform");
  }
}

function collapseRadarPanel(collapsed: boolean): void {
  radarPanelCollapsed = collapsed;
  renderRadarPanel();
  refitRadarCamera();
}

function refitRadarCamera(): void {
  if (radarPanelMode === "kaguya" && kaguyaOn && kaguya) {
    setFollowEarth(false);
    scene.flyToKaguyaOverview();
    return;
  }
  if (radarPanelMode === "ce3" && ce3On && ce3) {
    setFollowEarth(false);
    scene.flyToCe3(ce3);
    return;
  }
  if (radarPanelMode === "ce5" && ce5On && ce5) {
    setFollowEarth(false);
    scene.flyToCe5(ce5);
    return;
  }
  if (radarOn && radar) {
    setFollowEarth(false);
    scene.flyToRadar(radar);
  }
}

async function hideRadarMode(mode: RadarPanelMode): Promise<void> {
  if (mode === "ce4" && radarOn) {
    radarOn = false;
    ($("toggle-radar") as HTMLInputElement).checked = false;
    await scene.setRadar(radar, false);
    $("radar-scale-note").hidden = true;
  }
  if (mode === "kaguya" && kaguyaOn) {
    kaguyaOn = false;
    ($("toggle-kaguya") as HTMLInputElement).checked = false;
    await scene.setKaguyaRadar(kaguya, false);
    $("kaguya-scale-note").hidden = true;
  }
  if (mode === "ce3" && ce3On) {
    ce3On = false;
    ($("toggle-ce3") as HTMLInputElement).checked = false;
    await scene.setCe3Radar(ce3, false);
    $("ce3-scale-note").hidden = true;
  }
  if (mode === "ce5" && ce5On) {
    ce5On = false;
    ($("toggle-ce5") as HTMLInputElement).checked = false;
    await scene.setCe5Radar(ce5, false);
    $("ce5-scale-note").hidden = true;
  }
}

async function switchRadarTab(mode: RadarPanelMode): Promise<void> {
  radarPanelOpen = true;
  radarPanelCollapsed = false;
  for (const other of ["ce4", "kaguya", "ce3", "ce5"] as RadarPanelMode[]) {
    if (other !== mode) await hideRadarMode(other);
  }
  if (mode === "ce4") await setRadarVisible(true, true);
  else if (mode === "kaguya") await setKaguyaVisible(true, "1");
  else if (mode === "ce3") await setCe3Visible(true, true);
  else await setCe5Visible(true, true);
}

function renderTour(): void {
  const stop = tour[tourIndex];
  if (!stop) return;
  setText("tour-kicker", `${tourIndex + 1} / ${tour.length} · ${stop.badge}`);
  setText("tour-title", stop.title);
  setText("tour-sub", stop.subtitle);
  setText("tour-caption", stop.caption);
  const next = $("btn-tour-next") as HTMLButtonElement;
  const prev = $("btn-tour-prev") as HTMLButtonElement;
  const exit = $("btn-tour-exit") as HTMLButtonElement;
  const start = $("btn-tour-start") as HTMLButtonElement;
  const tourEl = $("tour");
  document.body.classList.toggle("tour-active", tourActive);
  tourEl.classList.toggle("collapsed", !tourActive);
  start.hidden = tourActive;
  prev.hidden = !tourActive;
  next.hidden = !tourActive;
  prev.disabled = tourActive && tourIndex <= 0;
  if (!tourActive) {
    next.disabled = false;
    next.textContent = "Next stop";
    exit.hidden = true;
  } else if (tourIndex >= tour.length - 1) {
    next.disabled = false;
    next.textContent = "Finish";
    exit.hidden = false;
  } else {
    next.disabled = false;
    next.textContent = "Next stop";
    exit.hidden = false;
  }
  syncMobileTourBar();
}

function syncMobileTourBar(): void {
  const bar = document.getElementById("mobile-tour-bar");
  if (!bar) return;
  const show = tourActive && isMobileLayout() && Boolean(tour[tourIndex]);
  bar.hidden = !show;
  if (!show) return;
  const stop = tour[tourIndex];
  setText("mobile-tour-kicker", `${tourIndex + 1} / ${tour.length}`);
  setText("mobile-tour-title", stop.title);
  const prev = $("btn-mobile-tour-prev") as HTMLButtonElement;
  const next = $("btn-mobile-tour-next") as HTMLButtonElement;
  prev.disabled = tourIndex <= 0;
  next.textContent = tourIndex >= tour.length - 1 ? "Finish" : "Next";
}

function resolveTourIndex(token: string): number {
  const byId = tour.findIndex((s) => s.id === token);
  if (byId >= 0) return byId;
  const numeric = Number(token);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= tour.length) return numeric - 1;
  return -1;
}

async function applyTourStop(index: number): Promise<void> {
  if (!tour.length) return;
  if (index < 0 || index >= tour.length) return;
  tourActive = true;
  tourIndex = index;
  const stop = tour[tourIndex];
  renderTour();
  await closeTourConflicts(stop);
  const layerBtn = document.querySelector<HTMLButtonElement>(`#layer-switch button[data-layer="${stop.layer}"]`);
  layerBtn?.click();
  const cut = stop.cutaway ? 0.72 : 0;
  ($("cutaway") as HTMLInputElement).value = String(cut);
  scene.setCutaway(cut);
  renderInteriorLegend();
  snapLiveNow();
  setFollowEarth(Boolean(stop.follow_earth));
  if (stop.event_id) {
    const event = catalog.events.find((e) => e.id === stop.event_id);
    if (event) await selectEvent(event, false);
  } else {
    clearSelectedEvent();
  }
  if (stop.dock === "spectrogram" || stop.dock === "moveout" || stop.dock === "waveform") {
    setDockMode(stop.dock);
  }
  if (stop.rays) {
    raysOn = true;
    ($("toggle-rays") as HTMLInputElement).checked = true;
    scene.setRaysEnabled(true);
  }
  setMissionsVisible(Boolean(stop.missions));
  if (stop.radar_id) await setRadarVisible(true, true);
  else if (stop.kaguya_id) await setKaguyaVisible(true, stop.kaguya_id);
  if (stop.transect_id === "imbrium" || stop.transect_id === "orientale" || stop.transect_id === "spa" || stop.transect_id === "dichotomy") {
    const preset = presetById(stop.transect_id);
    if (preset) await applyTransect(preset.id, preset.start, preset.end, true);
  } else if (!stop.radar_id && !stop.kaguya_id) {
    scene.flyToLatLon(stop.lat, stop.lon, cameraDistanceForAltitude(stop.camera_alt_km));
  }
  if (stop.missions) {
    const fss = missionsFile?.missions.find((m) => m.id === "fss");
    if (fss) showMissionCard(fss, false);
  }
  if (isMobileLayout()) mobileShell?.close();
  history.replaceState(null, "", currentShareUrl());
}

function exitTour(): void {
  tourActive = false;
  document.body.classList.remove("tour-active");
  closeMissionCard();
  renderTour();
  history.replaceState(null, "", currentShareUrl());
}

function tourPrev(): void {
  if (!tourActive) return;
  void applyTourStop(tourIndex - 1);
}

function tourNext(): void {
  if (!tourActive) {
    void applyTourStop(0);
    return;
  }
  if (tourIndex >= tour.length - 1) {
    exitTour();
    return;
  }
  void applyTourStop(tourIndex + 1);
}

function renderCredits(file: CreditsFile | null): void {
  const body = $("credits-body");
  if (!file) {
    body.textContent = "credits.json could not be loaded.";
    return;
  }
  const lines: string[] = [];
  if (file.honesty) lines.push(`<p>${escapeHtml(file.honesty)}</p>`);
  if (file.badges) {
    lines.push("<h3>Badges</h3><ul>");
    for (const [name, text] of Object.entries(file.badges)) {
      lines.push(`<li><strong>${escapeHtml(name)}.</strong> ${escapeHtml(text)}</li>`);
    }
    lines.push("</ul>");
  }
  lines.push("<h3>Datasets</h3><ul>");
  for (const ds of file.datasets) {
    const name = String(ds.name ?? ds.id ?? "Dataset");
    const credit = String(ds.credit ?? "");
    const license = String(ds.license ?? "");
    const url = typeof ds.url === "string" ? ds.url : "";
    const status = typeof ds.status === "string" ? ` ${ds.status}` : "";
    lines.push(
      `<li><strong>${escapeHtml(name)}.</strong> ${escapeHtml(credit)} License: ${escapeHtml(license)}.${escapeHtml(status)}${url ? ` <a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">source</a>` : ""}</li>`,
    );
  }
  lines.push("</ul><h3>Libraries</h3><ul>");
  for (const lib of file.libraries) {
    lines.push(
      `<li><strong>${escapeHtml(String(lib.name ?? ""))}.</strong> ${escapeHtml(String(lib.used_for ?? ""))} License: ${escapeHtml(String(lib.license ?? ""))}.</li>`,
    );
  }
  lines.push("</ul>");
  lines.push(
    "<p>Kaguya LRS subsurface curtains for Mare Crisium (2008) and Mare Serenitatis (2008) are available from the Layers overlay. Open Audit &amp; Provenance for checksums and verification checks.</p>",
  );
  if (file.conventions) {
    lines.push(
      `<p>Longitude: ${escapeHtml(String(file.conventions.longitude ?? ""))}. Frame: ${escapeHtml(String(file.conventions.frame ?? ""))}.</p>`,
    );
  }
  body.innerHTML = lines.join("");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function checkDsn(): Promise<void> {
  const el = $("dsn-status");
  const endpoint = dsnConfig?.endpoint ?? "https://eyes.nasa.gov/dsn/data/dsn.xml";
  try {
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error("dsn http");
    const text = await res.text();
    el.textContent = summarizeDsnXml(text, dsnConfig);
  } catch {
    el.textContent = dsnConfig
      ? `DSN: live XML unavailable from this browser. ${dsnConfig.idleMessage}`
      : "DSN: live XML unavailable from this browser; indicator idle.";
  }
}

function startDsnPolling(): void {
  void checkDsn();
  const intervalMs = Math.max(15, dsnConfig?.pollIntervalS ?? 60) * 1000;
  window.clearInterval(dsnTimer);
  dsnTimer = window.setInterval(() => void checkDsn(), intervalMs);
}

function openAuditDrawer(): void {
  const body = $("audit-body");
  body.innerHTML = renderProvenanceDrawer(provenance);
  const search = document.getElementById("audit-search") as HTMLInputElement | null;
  search?.addEventListener("input", () => filterProvenanceCards(search.value));
  ($("audit") as HTMLDialogElement).showModal();
}

function setShortcutsOpen(open: boolean): void {
  shortcutsOpen = open;
  const dialog = $("shortcuts") as HTMLDialogElement;
  if (open) {
    shortcutsReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : $("btn-shortcuts");
    $("shortcuts-body").innerHTML = renderShortcutsList();
    if (!dialog.open) dialog.showModal();
    ($("btn-shortcuts-close") as HTMLButtonElement).focus();
  } else if (dialog.open) {
    dialog.close();
    shortcutsReturnFocus?.focus();
    shortcutsReturnFocus = null;
  }
}

function syncPlayerChrome(): void {
  const mobile = isMobileLayout();
  const collapsed = !mobile && (playerUserCollapsed || !selected);
  playerCollapsed = collapsed;
  $("player").classList.toggle("collapsed", collapsed);
  document.body.classList.toggle("player-collapsed", collapsed);
  const chip = document.getElementById("player-chip");
  if (chip) chip.hidden = !collapsed;
  if (!collapsed) scheduleSeismogramResize();
}

function scheduleSeismogramResize(): void {
  requestAnimationFrame(() => {
    seismogram.resize();
    requestAnimationFrame(() => seismogram.resize());
  });
}

function showPickToast(message: string): void {
  const toast = $("pick-toast");
  toast.hidden = false;
  toast.textContent = message;
  window.clearTimeout(pickToastTimer);
  pickToastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function dismissMobileHint(): void {
  if (mobileHintDismissed) return;
  mobileHintDismissed = true;
  const hint = document.getElementById("mobile-hint");
  if (!hint) return;
  hint.classList.add("faded");
  window.setTimeout(() => {
    hint.hidden = true;
  }, 360);
}

function syncMobileColdOpen(): void {
  const mobile = isMobileLayout();
  const hint = document.getElementById("mobile-hint");
  const pill = document.getElementById("mobile-phase-pill");
  if (pill) pill.hidden = !mobile;
  const hud = document.getElementById("interior-hud");
  const hudVisible = !!hud && !hud.hidden;
  if (hint) hint.hidden = !mobile || mobileHintDismissed || hudVisible;
}

function openRadarLightbox(): void {
  const src = ($("radar-image") as HTMLImageElement).src;
  if (!src) return;
  const dialog = $("radar-lightbox") as HTMLDialogElement;
  const img = $("radar-lightbox-image") as HTMLImageElement;
  img.src = src;
  img.alt = ($("radar-image") as HTMLImageElement).alt;
  setText("radar-lightbox-caption", $("radar-caption").textContent ?? "");
  radarLightboxOpen = true;
  if (!dialog.open) dialog.showModal();
}

function closeRadarLightbox(): void {
  const dialog = $("radar-lightbox") as HTMLDialogElement;
  radarLightboxOpen = false;
  if (dialog.open) dialog.close();
}

function labelIdForPick(kind: string, id: string): string | null {
  if (kind === "station") return `station-${id}`;
  if (kind === "craft") return `craft-${id}`;
  if (kind === "mission") return `mission-${id}`;
  return null;
}

function closeOpenOverlays(): void {
  setShortcutsOpen(false);
  ($("credits") as HTMLDialogElement).close();
  ($("audit") as HTMLDialogElement).close();
  setLibrationOpen(false);
  timeScrubber?.setOpen(false);
  closeMissionCard();
  if (isMobileLayout()) mobileShell?.close();
  setMoreMenuOpen(false);
}

function cycleSurfaceLayer(): void {
  const order: LayerId[] = ["optical", "bouguer", "crust"];
  const current =
    (document.querySelector<HTMLButtonElement>("#layer-switch button.active")?.dataset.layer as LayerId | undefined) ??
    "optical";
  const next = order[(Math.max(0, order.indexOf(current)) + 1) % order.length];
  document.querySelector<HTMLButtonElement>(`#layer-switch button[data-layer="${next}"]`)?.click();
}

function toggleCutaway(): void {
  const input = $("cutaway") as HTMLInputElement;
  const next = Number(input.value) > 0.02 ? 0 : 0.72;
  input.value = String(next);
  input.dispatchEvent(new Event("input"));
}

function toggleTour(): void {
  if (tourActive) exitTour();
  else void applyTourStop(0);
}

async function exportTransectCsv(): Promise<void> {
  if (!transectId || !transectStart || !transectEnd || transectSamples.length < 2) {
    showShareToast("Open a transect to export CSV");
    return;
  }
  const preset = transectId === "custom" ? null : presetById(transectId);
  const csv = serializeTransectCsv(transectSamples, {
    id: transectId,
    title: preset?.name ?? "Custom transect",
    start: transectStart,
    end: transectEnd,
  });
  downloadText(transectCsvFilename(transectId), csv);
}

async function exportTransectPng(): Promise<void> {
  const canvas = transectPanel.renderExportCanvas();
  if (!canvas || !transectId) {
    showShareToast("Open a transect to export PNG");
    return;
  }
  downloadBlob(transectPngFilename(transectId), await canvasToPngBlob(canvas));
}

async function exportSeismicPng(): Promise<void> {
  const stations = traces.length
    ? [...new Set(traces.map((trace) => `${trace.station} ${trace.channel}`))].join(", ")
    : "none loaded";
  const modeLabel =
    dockMode === "spectrogram"
      ? "STFT Spectrogram"
      : dockMode === "moveout"
        ? "Multi-Station Moveout"
        : dockMode === "traveltime"
          ? "Travel-Time (T–Δ)"
          : "Waveform";
  const origin = selected?.time ? selected.time.replace(".000", "") : "origin unpublished";
  const canvas = seismogram.renderExportCanvas({
    title: selected?.name ?? "No event selected",
    originUtc: origin,
    stations,
    modeLabel,
  });
  if (!canvas) {
    showShareToast("Seismic PNG export failed");
    return;
  }
  const slug = selected?.id ?? "idle";
  downloadBlob(`live-moon-seismic-${slug}-${dockMode}.png`, await canvasToPngBlob(canvas));
}

function exportSeismicCsv(): void {
  const trace = traces[0];
  if (!selected || !trace) {
    showShareToast("Select a recorded event to export CSV");
    return;
  }
  const csv = serializeSeismicCsv(trace, {
    eventId: selected.id,
    eventName: selected.name,
    station: trace.station,
    channel: trace.channel,
    originUtc: selected.time || trace.eventUtc,
    startUtc: trace.startUtc,
    sampleRateHz: trace.sampleRateHz,
    source: trace.source,
  });
  downloadText(seismicCsvFilename(selected.id, trace.station), csv);
}

function setPresentation(on: boolean): void {
  if (on) {
    closeOpenOverlays();
    mobileShell?.close();
  }
  presentationOn = on;
  document.body.classList.toggle("presentation", on);
  $("btn-presentation-exit").hidden = !on;
  $("btn-presentation")?.classList.toggle("active", on);
}

function setRailCollapsed(collapsed: boolean): void {
  railCollapsed = collapsed;
  document.body.classList.toggle("rail-collapsed", collapsed);
  $("btn-rail-collapse").setAttribute("aria-expanded", collapsed ? "false" : "true");
  $("btn-rail-collapse").title = collapsed ? "Expand left rail" : "Collapse left rail";
  $("btn-rail-collapse").textContent = collapsed ? "⟩" : "⟨";
}

function onGlobalKeydown(ev: KeyboardEvent): void {
  if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (isTypingTarget(ev.target)) return;
  if (ev.key === "Escape") {
    if (presentationOn) {
      setPresentation(false);
      return;
    }
    if (radarLightboxOpen) {
      closeRadarLightbox();
      return;
    }
    closeOpenOverlays();
    return;
  }
  if (shortcutsOpen && ev.key === "Tab") {
    trapTabKey(ev, $("shortcuts"));
    return;
  }
  if (ev.key === "?" || (ev.key === "/" && ev.shiftKey)) {
    ev.preventDefault();
    setShortcutsOpen(!shortcutsOpen);
    return;
  }
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (key === " " || ev.code === "Space") {
    if (!selected?.recordings.length) return;
    ev.preventDefault();
    void toggleSeismicPlayback();
    return;
  }
  if (key === "t") {
    ev.preventDefault();
    toggleTour();
    return;
  }
  if (key === "c") {
    ev.preventDefault();
    toggleCutaway();
    return;
  }
  if (key === "l") {
    ev.preventDefault();
    setLibrationOpen(!librationOpen);
    return;
  }
  if (key === "g") {
    ev.preventDefault();
    cycleSurfaceLayer();
    return;
  }
  if (key === "r") {
    ev.preventDefault();
    snapLiveNow();
    return;
  }
  if (key === "h") {
    ev.preventDefault();
    setPresentation(!presentationOn);
    return;
  }
  if (tourActive && (ev.key === "ArrowRight" || ev.key === "ArrowLeft")) {
    ev.preventDefault();
    if (ev.key === "ArrowRight") tourNext();
    else tourPrev();
  }
}

function resetViewAndCutaway(): void {
  const input = $("cutaway") as HTMLInputElement;
  input.value = "0";
  scene.setCutaway(0);
  renderInteriorLegend();
  scene.resetView();
  history.replaceState(null, "", currentShareUrl());
}

function inspectCraft(id: string, fallbackLabel = id, fallbackDetail = ""): void {
  const craft = ephem?.craft.find((c) => c.key === id);
  const fix = scene.craftFixes.find((item) => item.key === id);
  const detail = fix ? formatCraftTelemetry(fix.altKm, fix.speedKmS) : fallbackDetail;
  const text = craft ? `${craft.name} (${craft.id}): ${detail}` : `${fallbackLabel}: ${detail}`;
  selectedPickId = `craft-${id}`;
  scene.setLabelFocus(hoveredPickId, selectedPickId);
  $("inspect").textContent = text;
  showPickToast(text);
}

function bindUi(): void {
  timeScrubber = new TimeScrubber($("time-scrubber"), {
    onScrub: (date) => scrubTo(date),
    onLiveNow: () => snapLiveNow(),
    onPlayToggle: () => {
      if (live) {
        live = false;
        if (ephemWindow) currentTime = new Date(clampToWindow(currentTime.getTime(), ephemWindow));
      }
      scrubPlaying = !scrubPlaying;
      setFollowEarth(false);
      syncTimeUi();
    },
    onSpeed: (speed) => {
      playSpeed = speed;
      syncTimeUi();
    },
    onStepHours: (hours) => {
      if (!ephemWindow) return;
      const base = clampToWindow(currentTime.getTime(), ephemWindow);
      scrubTo(new Date(stepByMs(base, hours * 3600 * 1000, ephemWindow)));
    },
  });
  $("btn-time").addEventListener("click", () => {
    const open = !timeScrubber?.isOpen();
    timeScrubber?.setOpen(open);
    if (open) timeScrubber?.sync(currentTime, scrubPlaying, playSpeed);
  });
  $("btn-live").addEventListener("click", () => snapLiveNow());
  $("btn-event-time").addEventListener("click", () => {
    if (!selected?.time) return;
    scrubPlaying = false;
    setClock(new Date(selected.time), { live: false, follow: false });
  });
  $("time-scrub").addEventListener("change", (ev) => {
    const value = (ev.target as HTMLInputElement).value;
    if (!value) return;
    scrubPlaying = false;
    setClock(new Date(value), { live: false, follow: false });
  });
  $("toggle-missions").addEventListener("change", (ev) => {
    setMissionsVisible((ev.target as HTMLInputElement).checked);
  });
  $("btn-mission-close").addEventListener("click", () => closeMissionCard());
  $("layer-switch").addEventListener("click", async (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    if (!btn?.dataset.layer) return;
    for (const b of $("layer-switch").querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    const layer = btn.dataset.layer as LayerId;
    await scene.setLayer(layer);
    applyLayerLegend(layer);
    history.replaceState(null, "", currentShareUrl());
  });
  $("cutaway").addEventListener("input", (ev) => {
    const amount = Number((ev.target as HTMLInputElement).value);
    scene.setCutaway(amount);
    $("interior-legend").hidden = amount <= 0.02 && !selected;
    renderInteriorLegend();
    if (amount > 0.02 && selected && raysOn) {
      ($("toggle-rays") as HTMLInputElement).checked = true;
      scene.setRaysEnabled(true);
    }
    history.replaceState(null, "", currentShareUrl());
  });
  $("toggle-rays").addEventListener("change", (ev) => {
    raysOn = (ev.target as HTMLInputElement).checked;
    scene.setRaysEnabled(raysOn);
  });
  $("dock-modes").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    const mode = btn?.dataset.dock as DockMode | undefined;
    if (mode !== "waveform" && mode !== "spectrogram" && mode !== "moveout" && mode !== "traveltime") return;
    setDockMode(mode);
    history.replaceState(null, "", currentShareUrl());
  });
  $("toggle-craft").addEventListener("change", (ev) => {
    scene.setSpacecraftVisible((ev.target as HTMLInputElement).checked);
  });
  $("toggle-follow-earth").addEventListener("change", (ev) => {
    setFollowEarth((ev.target as HTMLInputElement).checked);
  });
  $("toggle-radar").addEventListener("change", (ev) => {
    void setRadarVisible((ev.target as HTMLInputElement).checked, false);
  });
  $("btn-fly-radar").addEventListener("click", () => void setRadarVisible(true, true));
  $("toggle-ce3").addEventListener("change", (ev) => {
    void setCe3Visible((ev.target as HTMLInputElement).checked, false);
  });
  $("btn-fly-ce3").addEventListener("click", () => void setCe3Visible(true, true));
  $("toggle-ce5").addEventListener("change", (ev) => {
    void setCe5Visible((ev.target as HTMLInputElement).checked, false);
  });
  $("btn-fly-ce5").addEventListener("click", () => void setCe5Visible(true, true));
  $("toggle-kaguya").addEventListener("change", (ev) => {
    void setKaguyaVisible((ev.target as HTMLInputElement).checked);
  });
  $("btn-fly-crisium").addEventListener("click", () => void setKaguyaVisible(true, "crisium"));
  $("btn-fly-serenitatis").addEventListener("click", () => void setKaguyaVisible(true, "serenitatis"));
  $("toggle-ilsa").addEventListener("change", (ev) => {
    void setIlsaVisible((ev.target as HTMLInputElement).checked, false);
  });
  $("btn-mission-ilsa").addEventListener("click", () => {
    closeMissionCard();
    void setIlsaVisible(true, true);
  });
  $("ilsa-filters").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    const filter = btn?.dataset.ilsaFilter;
    if (filter !== "all" && filter !== "john" && filter !== "rover" && filter !== "payload" && filter !== "uncorrelated") return;
    ilsaFilter = filter;
    renderIlsaPanel();
    if (ilsaFilter === "john") {
      requestAnimationFrame(() => $("ilsa-john-note").scrollIntoView({ block: "center" }));
    }
  });
  $("ilsa-john").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    if (btn?.dataset.ilsaId) inspectIlsa(btn.dataset.ilsaId);
  });
  $("ilsa-catalog").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    if (btn?.dataset.ilsaId) inspectIlsa(btn.dataset.ilsaId);
  });
  $("radar-switch").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    const mode = btn?.dataset.radarMode;
    if (mode !== "ce4" && mode !== "kaguya" && mode !== "ce3" && mode !== "ce5") return;
    void switchRadarTab(mode);
  });
  $("btn-radar-close").addEventListener("click", () => closeRadarPanel());
  $("btn-radar-collapse").addEventListener("click", () => collapseRadarPanel(true));
  $("radar-chip").addEventListener("click", () => collapseRadarPanel(false));
  mobileShell = new MobileShell($("mobile-sheet"), (tab) => {
    if (!tab) timeScrubber?.setOpen(false);
    seismogram.resize();
    transectPanel.resize();
  });
  $("mobile-bar").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    const tab = btn?.dataset.mobileTab as MobileTab | undefined;
    if (tab === "layers" || tab === "seismic" || tab === "gravity" || tab === "radar" || tab === "tour") {
      toggleMobileTab(tab);
    }
  });
  $("btn-more").addEventListener("click", () => {
    const open = !moreMenuOpen;
    if (open) {
      mobileShell?.close();
      closeMissionCard();
    }
    setMoreMenuOpen(open);
  });
  $("btn-more-audit").addEventListener("click", () => {
    setMoreMenuOpen(false);
    openAuditDrawer();
  });
  $("btn-more-shortcuts").addEventListener("click", () => {
    setMoreMenuOpen(false);
    setShortcutsOpen(true);
  });
  $("btn-more-reset").addEventListener("click", () => {
    setMoreMenuOpen(false);
    resetViewAndCutaway();
  });
  $("btn-more-credits").addEventListener("click", () => {
    setMoreMenuOpen(false);
    renderCredits(credits);
    ($("credits") as HTMLDialogElement).showModal();
  });
  $("btn-reset-view").addEventListener("click", () => resetViewAndCutaway());
  $("type-filters").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    if (!btn?.dataset.type) return;
    filter = btn.dataset.type;
    for (const b of $("type-filters").querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    renderCatalog();
  });
  $("catalog-search").addEventListener("input", (ev) => {
    query = (ev.target as HTMLInputElement).value;
    renderCatalog();
  });
  $("btn-play").addEventListener("click", () => void playSelected());
  $("btn-stop").addEventListener("click", stopReplay);
  $("btn-export-seismic-png").addEventListener("click", () => void exportSeismicPng());
  $("btn-export-seismic-csv").addEventListener("click", () => exportSeismicCsv());
  $("toggle-predicted-arrivals").addEventListener("change", (ev) => {
    seismogram.setPredictedArrivalsVisible((ev.target as HTMLInputElement).checked);
  });
  $("btn-presentation").addEventListener("click", () => setPresentation(!presentationOn));
  $("btn-presentation-exit").addEventListener("click", () => setPresentation(false));
  $("btn-more-presentation").addEventListener("click", () => {
    setMoreMenuOpen(false);
    setPresentation(true);
  });
  $("btn-rail-collapse").addEventListener("click", () => setRailCollapsed(!railCollapsed));
  $("btn-transect-slice").addEventListener("click", () => {
    transectSliceOn = !transectSliceOn;
    scene.setTransectCurtainVisible(transectSliceOn);
    $("btn-transect-slice").classList.toggle("active", transectSliceOn);
    $("btn-transect-slice").setAttribute("aria-pressed", transectSliceOn ? "true" : "false");
  });
  $("btn-export-transect-csv").addEventListener("click", () => void exportTransectCsv());
  $("btn-export-transect-png").addEventListener("click", () => void exportTransectPng());
  $("btn-shortcuts").addEventListener("click", () => setShortcutsOpen(!shortcutsOpen));
  $("btn-shortcuts-close").addEventListener("click", () => setShortcutsOpen(false));
  $("shortcuts").addEventListener("close", () => {
    shortcutsOpen = false;
    shortcutsReturnFocus?.focus();
    shortcutsReturnFocus = null;
  });
  window.addEventListener("keydown", onGlobalKeydown);
  $("btn-credits").addEventListener("click", () => {
    renderCredits(credits);
    ($("credits") as HTMLDialogElement).showModal();
  });
  $("btn-audit").addEventListener("click", () => openAuditDrawer());
  $("btn-audit-close").addEventListener("click", () => ($("audit") as HTMLDialogElement).close());
  $("btn-tour-start").addEventListener("click", () => void applyTourStop(0));
  $("btn-tour-prev").addEventListener("click", () => tourPrev());
  $("btn-tour-next").addEventListener("click", () => tourNext());
  $("btn-tour-exit").addEventListener("click", () => exitTour());
  $("btn-mobile-tour-prev").addEventListener("click", () => tourPrev());
  $("btn-mobile-tour-next").addEventListener("click", () => tourNext());
  $("btn-mobile-tour-exit").addEventListener("click", () => exitTour());
  $("btn-player-close").addEventListener("click", () => {
    playerUserCollapsed = true;
    syncPlayerChrome();
  });
  $("player-chip").addEventListener("click", () => {
    if (!selected) {
      $("catalog").scrollIntoView({ block: "nearest" });
      return;
    }
    playerUserCollapsed = false;
    syncPlayerChrome();
    scheduleSeismogramResize();
  });
  $("mobile-hint")?.addEventListener("click", () => dismissMobileHint());
  $("btn-travel-full").addEventListener("click", () => {
    const next = !seismogram.travelFull180Visible();
    seismogram.setTravelFull180(next);
    $("btn-travel-full").classList.toggle("active", next);
    $("btn-travel-full").setAttribute("aria-pressed", next ? "true" : "false");
  });
  $("btn-radar-enlarge").addEventListener("click", () => openRadarLightbox());
  $("btn-radar-lightbox-close").addEventListener("click", () => closeRadarLightbox());
  $("radar-lightbox").addEventListener("click", (ev) => {
    if (ev.target === $("radar-lightbox")) closeRadarLightbox();
  });
  $("btn-interior-hud-toggle").addEventListener("click", () => {
    interiorHudCollapsed = !interiorHudCollapsed;
    $("interior-hud").classList.toggle("collapsed", interiorHudCollapsed);
    $("btn-interior-hud-toggle").textContent = interiorHudCollapsed ? "Show" : "Hide";
    $("btn-interior-hud-toggle").setAttribute("aria-expanded", interiorHudCollapsed ? "false" : "true");
  });
  $("btn-more-astronomy")?.addEventListener("click", () => {
    setMoreMenuOpen(false);
    if (isMobileLayout()) toggleMobileTab("time");
    else setLibrationOpen(!librationOpen);
  });
  $("shortcuts").addEventListener("keydown", (ev) => {
    if ((ev as KeyboardEvent).key === "Tab") trapTabKey(ev as KeyboardEvent, $("shortcuts"));
  });
  $("btn-share").addEventListener("click", async () => {
    const link = currentShareUrl();
    try {
      await navigator.clipboard.writeText(link);
      showShareToast("Share link copied");
    } catch {
      window.prompt("Share link", link);
    }
  });
  $("badge-live").addEventListener("click", () => {
    if (isMobileLayout()) {
      toggleMobileTab("time");
      return;
    }
    setLibrationOpen(!librationOpen);
  });
  $("btn-libration-close").addEventListener("click", () => setLibrationOpen(false));
  $("transect-presets").addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    const id = btn?.dataset.transect as TransectPresetId | undefined;
    const preset = id ? presetById(id) : null;
    if (!preset) return;
    void applyTransect(preset.id, preset.start, preset.end, true);
  });
  $("btn-draw-transect").addEventListener("click", () => {
    transectDrawArmed = !transectDrawArmed;
    transectDrawFirst = null;
    $("btn-draw-transect").classList.toggle("active", transectDrawArmed);
    setText(
      "transect-draw-hint",
      transectDrawArmed
        ? "Click point A on the Moon, then point B."
        : "Historic LOLA + GRAIL profiles. Draw Transect, then click two points on the Moon.",
    );
  });
  $("btn-clear-transect").addEventListener("click", () => clearTransect());
  $("btn-transect-collapse").addEventListener("click", () => {
    transectCollapsed = true;
    transectPanel.setCollapsed(true);
    setTransectChrome(true);
  });
  $("transect-chip").addEventListener("click", () => {
    transectCollapsed = false;
    transectPanel.setCollapsed(false);
    setTransectChrome(true);
  });
  $("btn-transect-close").addEventListener("click", () => clearTransect());
  transectPanel.setHoverHandler((hover) => {
    if (!hover) scene.setTransectHover(null, null);
    else scene.setTransectHover(hover.sample.lat, hover.sample.lon);
  });
  for (const toggle of document.querySelectorAll<HTMLButtonElement>(".panel-toggle")) {
    toggle.addEventListener("click", () => {
      const panel = document.getElementById(toggle.dataset.panel ?? "");
      panel?.classList.toggle("collapsed");
    });
  }
  canvas.addEventListener("pointerdown", (ev) => {
    pointerDownAt = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    setFollowEarth(false);
    dismissMobileHint();
  });
  canvas.addEventListener("pointermove", (ev) => {
    const pick = scene.pick(ev.clientX, ev.clientY, canvas);
    hoveredPickId = pick && pick.kind !== "surface" ? labelIdForPick(pick.kind, pick.id) : null;
    scene.setLabelFocus(hoveredPickId, selectedPickId);
  });
  const handleCanvasPick = (clientX: number, clientY: number) => {
    const pick = scene.pick(clientX, clientY, canvas);
    if (transectDrawArmed) {
      const ll = scene.pickLatLon(clientX, clientY, canvas);
      if (!ll) return;
      if (!transectDrawFirst) {
        transectDrawFirst = ll;
        setText("transect-draw-hint", `A ${formatLat(ll.lat)} ${formatLon(ll.lon)}. Click point B.`);
        $("inspect").textContent = `Transect A: ${formatLat(ll.lat)} ${formatLon(ll.lon)}`;
        return;
      }
      void applyTransect("custom", transectDrawFirst, ll, true);
      setText("transect-draw-hint", "Historic LOLA + GRAIL profiles. Draw Transect, then click two points on the Moon.");
      return;
    }
    if (!pick) return;
    dismissMobileHint();
    selectedPickId = labelIdForPick(pick.kind, pick.id);
    scene.setLabelFocus(hoveredPickId, selectedPickId);
    $("inspect").textContent = `${pick.label}: ${pick.detail}`;
    if (pick.kind === "station") {
      const title = stationInspectTitle(pick.id);
      $("inspect").textContent = `${title}: ${pick.detail}`;
      showPickToast(title);
    }
    if (pick.kind === "event") {
      const event = catalog.events.find((e) => e.id === pick.id);
      if (event) void selectEvent(event, true);
    }
    if (pick.kind === "craft") {
      inspectCraft(pick.id, pick.label, pick.detail);
    }
    if (pick.kind === "mission") {
      const mission = missionsFile?.missions.find((m) => m.id === pick.id);
      if (mission) {
        showMissionCard(mission, true);
        if (mission.id === "chandrayaan3") void setIlsaVisible(true, false);
      }
    }
  };
  canvas.addEventListener("pointerup", (ev) => {
    if (!pointerDownAt) return;
    const dx = ev.clientX - pointerDownAt.x;
    const dy = ev.clientY - pointerDownAt.y;
    const dt = performance.now() - pointerDownAt.t;
    pointerDownAt = null;
    suppressCanvasClick = true;
    if (!isTapGesture(dx, dy, dt)) return;
    handleCanvasPick(ev.clientX, ev.clientY);
  });
  canvas.addEventListener("pointercancel", () => {
    pointerDownAt = null;
    suppressCanvasClick = true;
  });
  canvas.addEventListener("click", (ev) => {
    if (suppressCanvasClick) {
      suppressCanvasClick = false;
      return;
    }
    handleCanvasPick(ev.clientX, ev.clientY);
  });
  window.addEventListener("resize", () => {
    syncMobileChrome();
    syncPlayerChrome();
    syncMobileColdOpen();
    scene.resize();
    seismogram.resize();
    transectPanel.resize();
    syncMobileTourBar();
  });
  const waveformHost = $("player");
  const waveformObserver = new ResizeObserver(() => {
    if (waveformHost.classList.contains("collapsed")) return;
    seismogram.resize();
  });
  waveformObserver.observe(waveformHost);
  waveformObserver.observe($("seismogram"));
  labels.addEventListener("click", (ev) => {
    const label = (ev.target as HTMLElement | null)?.closest<HTMLElement>(".map-label.craft");
    const id = label?.dataset.labelId?.replace(/^craft-/, "");
    if (!id) return;
    ev.preventDefault();
    ev.stopPropagation();
    inspectCraft(id, label?.textContent ?? id);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      renderLoopActive = false;
      if (rafHandle) cancelAnimationFrame(rafHandle);
      rafHandle = 0;
      return;
    }
    startRenderLoop();
  });
}

async function applyQuery(): Promise<void> {
  const q = new URLSearchParams(window.location.search);
  const layer = q.get("layer") as LayerId | null;
  if (layer === "bouguer" || layer === "crust" || layer === "optical") {
    const btn = document.querySelector<HTMLButtonElement>(`#layer-switch button[data-layer="${layer}"]`);
    btn?.click();
  }
  const cut = q.get("cutaway");
  if (cut) {
    const amount = cut === "1" || cut === "true" ? 1 : Number(cut);
    ($("cutaway") as HTMLInputElement).value = String(amount);
    scene.setCutaway(amount);
    renderInteriorLegend();
  }
  const t = q.get("t");
  if (t) {
    scrubPlaying = false;
    live = false;
    setFollowEarth(true);
    currentTime = new Date(t);
  }
  if (q.get("missions") === "1") setMissionsVisible(true);
  const eventId = q.get("event");
  if (eventId) {
    const resolved = resolveEventId(eventId);
    const event = catalog.events.find((e) => e.id === resolved);
    if (event) await selectEvent(event, true);
  }
  const dock = (q.get("view") ?? q.get("dock")) as DockMode | null;
  if (dock === "spectrogram" || dock === "moveout" || dock === "waveform" || dock === "traveltime") setDockMode(dock);
  if (q.get("play") === "1") void playSelected();
  const radarQ = q.get("radar");
  if (radarQ === "1") await setRadarVisible(true, true);
  else if (radarQ === "ce3") await setCe3Visible(true, true);
  else if (radarQ === "ce5") await setCe5Visible(true, true);
  const kaguyaQ = q.get("kaguya");
  if (kaguyaQ === "1" || kaguyaQ === "crisium" || kaguyaQ === "serenitatis") {
    await setKaguyaVisible(true, kaguyaQ);
  }
  if (q.get("ilsa") === "1") await setIlsaVisible(true, true);
  const tourId = q.get("tour");
  if (tourId) {
    const idx = resolveTourIndex(tourId);
    if (idx >= 0) await applyTourStop(idx);
  }
  const transectQ = q.get("transect");
  if (transectQ === "imbrium" || transectQ === "orientale" || transectQ === "spa" || transectQ === "dichotomy") {
    const preset = presetById(transectQ);
    if (preset) await applyTransect(preset.id, preset.start, preset.end, true);
  } else if (transectQ === "custom") {
    const a = parseLatLonPair(q.get("a"));
    const b = parseLatLonPair(q.get("b"));
    if (a && b) await applyTransect("custom", a, b, true);
  }
  if (isMobileLayout()) {
    if (q.get("tour")) mobileShell?.close();
    else if (transectQ) openMobileTab("gravity");
    else if (q.get("radar") === "1" || q.get("radar") === "ce3" || q.get("radar") === "ce5" || q.get("kaguya")) openMobileTab("radar");
    else if (q.get("ilsa") === "1" || q.get("event")) openMobileTab("seismic");
  }
}

function replayProgress(now: number): number {
  if (audio.playing && audio.duration > 0) return Math.min(1, audio.currentTime / audio.duration);
  return Math.min(1, (now - replayT0) / (replayDuration * 1000));
}

function frame(now: number): void {
  const dt = lastFrameMs ? now - lastFrameMs : 0;
  lastFrameMs = now;
  if (live) currentTime = new Date();
  else if (scrubPlaying && ephemWindow) {
    const inside =
      currentTime.getTime() >= ephemWindow.startMs - 1000 && currentTime.getTime() <= ephemWindow.endMs + 1000;
    if (!inside) {
      scrubPlaying = false;
    } else {
      const next = advancePlay(currentTime.getTime(), dt, playSpeed, ephemWindow);
      currentTime = new Date(next.ms);
      if (next.hitEnd) scrubPlaying = false;
    }
  }
  updateAstroHud();
  if (replaying && selected) {
    const p = replayProgress(now);
    seismogram.setProgress(p);
    scene.showWavefront(selected, p);
    const primary = traces[0];
    const lunar = primary ? p * primary.durationS - primary.eventOffsetS : 0;
    scene.setReplayLunarTime(lunar);
    if (p >= 1) replaying = false;
  }
  scene.render();
  if (!document.hidden) rafHandle = requestAnimationFrame(frame);
  else renderLoopActive = false;
}

function startRenderLoop(): void {
  if (renderLoopActive || document.hidden) return;
  renderLoopActive = true;
  lastFrameMs = 0;
  rafHandle = requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  bindUi();
  syncMobileChrome();
  syncPlayerChrome();
  syncMobileColdOpen();
  scene.resetView();
  seismogram.resize();
  renderInteriorLegend();
  startRenderLoop();
  const catalogPromise = loadCatalog();
  ephem = await loadEphem();
  dsnConfig = await loadDsnConfig();
  provenance = await loadProvenance();
  legend = await loadLegend();
  tour = await loadTour();
  credits = await loadCredits();
  missionsFile = await loadMissions();
  if (missionsFile) scene.setMissions(missionsFile.missions);
  scene.setMissionsVisible(false);
  scene.setSpacecraft(ephem);
  if (ephem) {
    ephemWindow = parseEphemWindow(ephem.window);
    timeScrubber?.setWindow(ephemWindow);
  }
  await scene.loadTextures();
  catalog = await catalogPromise;
  catalogReady = true;
  scene.setStations(catalog.stations);
  scene.setEvents(catalog.events);
  scene.setNests(catalog.deepNests);
  seismogram.setStations(catalog.stations);
  if (ephem) {
    const stamp = ephem.generated.replace("T", " ").replace("Z", " UTC");
    setBadge(
      "badge-ephem",
      "Near-live",
      ephem.nearLive ? `Near-live · Horizons ${stamp}` : `Ephemeris · ${stamp}`,
    );
  } else {
    setBadge("badge-ephem", "Near-live", "Near-live · ephemeris missing");
  }
  renderCatalog();
  renderTour();
  await applyQuery();
  startDsnPolling();
  (window as unknown as { __MOON_READY__?: boolean }).__MOON_READY__ = true;
  (window as unknown as { __MOON__?: unknown }).__MOON__ = {
    craft: () => scene.craftFixes,
    counts: () => catalog.counts,
    selected: () => selected?.id ?? null,
    traces: () => traces.map((t) => ({ eventId: t.eventId, station: t.station, channel: t.channel, n: t.samples.length })),
    audio: () => ({ mode: audio.mode, label: audio.label }),
    camera: () => scene.camera.position.toArray(),
    followEarth: () => followEarth,
    catalogReady: () => catalogReady,
    dockMode: () => dockMode,
    rays: () => scene.rayPathCount,
    cutaway: () => scene.cutawayAmount,
    controlsTarget: () => scene.controls.target.toArray(),
    radarOn: () => radarOn,
    kaguyaOn: () => kaguyaOn,
    ce3On: () => ce3On,
    ce5On: () => ce5On,
    ilsaOn: () => ilsaOn,
    radarMode: () => radarPanelMode,
    radarCollapsed: () => radarPanelCollapsed,
    radarScreen: () => scene.radarScreenState(),
    tour: () => (tourActive ? tour[tourIndex]?.id ?? null : null),
    transect: () => transectId,
    transectSamples: () => transectSamples.length,
    librationOpen: () => librationOpen,
    missionsOn: () => missionsOn,
    timeScrub: () => liveBadgeCopy(currentTime, new Date()).scrub,
    clock: () => currentTime.toISOString(),
    live: () => live,
    badge: () => liveBadgeCopy(currentTime, new Date()).long,
    mission: () => selectedMission?.id ?? null,
    shortcutsOpen: () => shortcutsOpen,
    replaying: () => replaying,
    replayPaused: () => replayPaused,
    layer: () => document.querySelector<HTMLButtonElement>("#layer-switch button.active")?.dataset.layer ?? "optical",
    presentation: () => presentationOn,
    railCollapsed: () => railCollapsed,
    curtain: () => scene.transectCurtainVisible(),
    playerCollapsed: () => playerCollapsed,
    tourActive: () => tourActive,
    minDistance: () => scene.controls.minDistance,
    stationScreen: (id: string) => scene.screenOfStation(id),
    craftScreen: (key: string) => scene.screenOfCraft(key),
  };
}

void boot();
