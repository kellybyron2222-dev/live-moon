import "./style.css";
import { computeLunarState } from "./astronomy";
import { ReplayAudio } from "./audio";
import { formatLat, formatLon } from "./coords";
import {
  dataUrl,
  loadCatalog,
  loadCredits,
  loadEphem,
  loadLegend,
  loadRadar,
  loadTour,
  loadTrace,
  resolveEventId,
} from "./data";
import { summarizeDsnXml } from "./dsn";
import { cameraDistanceForAltitude, MoonScene } from "./scene";
import { SeismogramView } from "./seismogram";
import type {
  CreditsFile,
  EventCatalog,
  GravityLegend,
  LayerId,
  MoonEvent,
  RadarSection,
  SpacecraftEphem,
  TourStop,
  TraceFile,
} from "./types";

const canvas = document.querySelector<HTMLCanvasElement>("#moon-canvas")!;
const labels = document.querySelector<HTMLElement>("#labels")!;
const scene = new MoonScene(canvas, labels);
const seismogram = new SeismogramView(document.querySelector<HTMLCanvasElement>("#seismogram")!);
const audio = new ReplayAudio();

let catalog: EventCatalog;
let ephem: SpacecraftEphem | null = null;
let radar: RadarSection | null = null;
let legend: GravityLegend | null = null;
let tour: TourStop[] = [];
let credits: CreditsFile | null = null;
let live = true;
let followEarth = true;
let currentTime = new Date();
let selected: MoonEvent | null = null;
let filter: string = "recorded";
let query = "";
let traces: TraceFile[] = [];
let replayT0 = 0;
let replayDuration = 19.5;
let replaying = false;
let radarOn = false;
let tourIndex = 0;
let tourActive = false;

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
  if (cut > 0) url.searchParams.set("cutaway", cut.toFixed(2));
  if (!live) url.searchParams.set("t", currentTime.toISOString());
  if (radarOn) url.searchParams.set("radar", "1");
  if (tourActive && tour[tourIndex]) url.searchParams.set("tour", tour[tourIndex].id);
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

function isMobileLayout(): boolean {
  return window.matchMedia("(max-width: 860px)").matches;
}

function setCatalogOpen(open: boolean): void {
  $("panel-right").classList.toggle("open", open);
  $("btn-mobile-catalog").classList.toggle("active", open);
}

function setLayersOpen(open: boolean): void {
  $("panel-left").classList.toggle("open", open);
  $("btn-mobile-layers").classList.toggle("active", open);
}

function visibleEvents(): MoonEvent[] {
  const q = query.trim().toLowerCase();
  return catalog.events.filter((event) => {
    if (filter === "recorded" && event.recordings.length === 0) return false;
    if (filter !== "all" && filter !== "recorded" && event.type !== filter) return false;
    if (!q) return true;
    return `${event.id} ${event.name} ${event.type} ${event.cluster ?? ""}`.toLowerCase().includes(q);
  });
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
    btn.innerHTML = `${event.name}<span class="meta">${when} · ${event.type.replaceAll("_", " ")} · ${where}</span>`;
    btn.addEventListener("click", () => {
      void selectEvent(event, true);
      if (isMobileLayout()) setCatalogOpen(false);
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

function updateAstroHud(): void {
  const state = computeLunarState(currentTime);
  setText("phase-readout", `${state.phaseName} · ${(state.phaseFraction * 100).toFixed(1)}% lit`);
  setText("clock-readout", `${currentTime.toISOString().replace(".000", "")} · ${live ? "Live" : "Scrubbed"}`);
  $("astro-kv").innerHTML = `
    <dt>Sub-solar</dt><dd>${formatLat(state.subSolarLat)} ${formatLon(state.subSolarLon)}</dd>
    <dt>Sub-Earth</dt><dd>${formatLat(state.subEarthLat)} ${formatLon(state.subEarthLon)}</dd>
    <dt>Libration</dt><dd>${state.librationLat.toFixed(2)}°, ${state.librationLon.toFixed(2)}°</dd>
    <dt>Distance</dt><dd>${state.distanceKm.toFixed(0)} km</dd>
    <dt>Textures</dt><dd>${scene.textureNote}</dd>
  `;
  setBadge(
    "badge-live",
    live ? "Live" : "Scrubbed",
    live ? "Live · astronomy-engine" : "Scrubbed · astronomy-engine",
  );
  scene.applyAstronomy(state, followEarth);
  scene.updateSpacecraft(currentTime);
}

function clearSelectedEvent(): void {
  selected = null;
  traces = [];
  replaying = false;
  audio.stop();
  scene.clearWavefront();
  seismogram.setTraces([]);
  seismogram.setProgress(0);
  setText("player-title", "No event selected");
  setText("player-kicker", "Historic replay");
  setText("trace-label", "Trace idle");
  setText("audio-label", "Audio idle");
  $("inspect").textContent = "Click a station, event, or orbiter.";
  renderCatalog();
}

async function selectEvent(event: MoonEvent, fly: boolean): Promise<void> {
  selected = event;
  renderCatalog();
  setText("player-title", event.name);
  setText("player-kicker", `Historic · ${event.type.replaceAll("_", " ")}`);
  const depth = event.depthKm == null ? "depth unpublished" : `Depth ${event.depthKm} km.`;
  $("inspect").textContent = `${event.notes} ${depth}`.trim();
  if (fly && event.lat != null && event.lon != null) {
    setFollowEarth(false);
    scene.flyToLatLon(event.lat, event.lon, (event.depthKm ?? 0) > 200 ? 2.4 : 2.05);
  }
  traces = [];
  if (event.recordings.length === 0) {
    seismogram.setTraces([]);
    setText("trace-label", "No archived waveform for this catalog event");
    setText("audio-label", "No recording");
  } else {
    for (const rec of event.recordings) {
      const trace = await loadTrace(rec.trace);
      if (trace) traces.push(trace);
    }
    seismogram.setTraces(traces);
    setText(
      "trace-label",
      traces.length
        ? `Historic PSE · ${traces.map((t) => `${t.station} ${t.channel}`).join(", ")}`
        : "Historic trace failed to load",
    );
    setText("audio-label", traces.length ? "Historic recording ready" : "Audio idle");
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
  replayT0 = performance.now();
  replayDuration = primary.audioDurationS || 19.5;
  setFollowEarth(false);
  if (selected.lat != null && selected.lon != null) {
    scene.flyToLatLon(selected.lat, selected.lon, 2.05);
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

function stopReplay(): void {
  replaying = false;
  audio.stop();
  if (selected) scene.showWavefront(selected, 0);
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

function renderRadarPanel(section: RadarSection | null, open: boolean): void {
  const panel = $("radar-panel");
  panel.hidden = !open || !section;
  if (!section || !open) return;
  const img = $("radar-image") as HTMLImageElement;
  img.src = dataUrl(section.annotated);
  img.alt = "Chang'e-4 low-frequency radargram";
  setText(
    "radar-caption",
    `${section.name}. Depth axis uses an assumed ${section.velocityMPerNs} m/ns (${section.depthMinM} to ${section.depthMaxM} m). Ground-track spacing along the Roncoroni et al. (2024) rover path is approximate. The globe fence is vertically and laterally exaggerated for visibility: true path length is ${section.pathLengthM.toFixed(0)} m. ${section.caveat}`,
  );
}

async function setRadarVisible(on: boolean, fly: boolean): Promise<void> {
  radarOn = on;
  ($("toggle-radar") as HTMLInputElement).checked = on;
  await scene.setRadar(radar, on);
  renderRadarPanel(radar, on);
  $("radar-scale-note").hidden = !on;
  if (on && fly && radar) {
    setFollowEarth(false);
    scene.flyToRadar(radar);
  }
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
  prev.disabled = tourActive && tourIndex <= 0;
  if (!tourActive) {
    next.disabled = false;
    next.textContent = "Start tour";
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
  const layerBtn = document.querySelector<HTMLButtonElement>(`#layer-switch button[data-layer="${stop.layer}"]`);
  layerBtn?.click();
  const cut = stop.cutaway ? 0.72 : 0;
  ($("cutaway") as HTMLInputElement).value = String(cut);
  scene.setCutaway(cut);
  setFollowEarth(false);
  live = true;
  if (stop.event_id) {
    const event = catalog.events.find((e) => e.id === stop.event_id);
    if (event) await selectEvent(event, false);
  } else {
    clearSelectedEvent();
  }
  await setRadarVisible(Boolean(stop.radar_id), Boolean(stop.radar_id));
  if (!(stop.radar_id && radar)) {
    scene.flyToLatLon(stop.lat, stop.lon, cameraDistanceForAltitude(stop.camera_alt_km));
  }
  history.replaceState(null, "", currentShareUrl());
}

function exitTour(): void {
  tourActive = false;
  renderTour();
  history.replaceState(null, "", currentShareUrl());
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
  try {
    const res = await fetch("https://eyes.nasa.gov/dsn/data/dsn.xml");
    if (!res.ok) throw new Error("dsn http");
    const text = await res.text();
    el.textContent = summarizeDsnXml(text);
  } catch {
    el.textContent = "DSN: live XML unavailable from this browser; indicator idle.";
  }
}

function bindUi(): void {
  $("btn-live").addEventListener("click", () => {
    live = true;
    setFollowEarth(true);
    $("btn-live").classList.add("active");
    $("btn-event-time").classList.remove("active");
  });
  $("btn-event-time").addEventListener("click", () => {
    if (!selected?.time) return;
    live = false;
    setFollowEarth(false);
    currentTime = new Date(selected.time);
    $("btn-event-time").classList.add("active");
    $("btn-live").classList.remove("active");
  });
  $("time-scrub").addEventListener("change", (ev) => {
    const value = (ev.target as HTMLInputElement).value;
    if (!value) return;
    live = false;
    setFollowEarth(false);
    currentTime = new Date(value);
    $("btn-live").classList.remove("active");
  });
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
    scene.setCutaway(Number((ev.target as HTMLInputElement).value));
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
  $("btn-radar-close").addEventListener("click", () => void setRadarVisible(false, false));
  $("btn-mobile-catalog").addEventListener("click", () => {
    const open = !$("panel-right").classList.contains("open");
    setCatalogOpen(open);
    if (open) setLayersOpen(false);
  });
  $("btn-mobile-layers").addEventListener("click", () => {
    const open = !$("panel-left").classList.contains("open");
    setLayersOpen(open);
    if (open) setCatalogOpen(false);
  });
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
  $("btn-credits").addEventListener("click", () => {
    renderCredits(credits);
    ($("credits") as HTMLDialogElement).showModal();
  });
  $("btn-tour-prev").addEventListener("click", () => {
    if (!tourActive) return;
    void applyTourStop(tourIndex - 1);
  });
  $("btn-tour-next").addEventListener("click", () => {
    if (!tourActive) {
      void applyTourStop(0);
      return;
    }
    if (tourIndex >= tour.length - 1) {
      exitTour();
      return;
    }
    void applyTourStop(tourIndex + 1);
  });
  $("btn-tour-exit").addEventListener("click", () => exitTour());
  $("btn-share").addEventListener("click", async () => {
    const link = currentShareUrl();
    try {
      await navigator.clipboard.writeText(link);
      setText("btn-share", "Copied");
      setTimeout(() => setText("btn-share", "Copy link"), 1200);
    } catch {
      window.prompt("Share link", link);
    }
  });
  for (const toggle of document.querySelectorAll<HTMLButtonElement>(".panel-toggle")) {
    toggle.addEventListener("click", () => {
      const panel = document.getElementById(toggle.dataset.panel ?? "");
      panel?.classList.toggle("collapsed");
    });
  }
  canvas.addEventListener("pointerdown", () => {
    setFollowEarth(false);
  });
  canvas.addEventListener("click", (ev) => {
    const pick = scene.pick(ev.clientX, ev.clientY, canvas);
    if (!pick) return;
    $("inspect").textContent = `${pick.label}: ${pick.detail}`;
    if (pick.kind === "event") {
      const event = catalog.events.find((e) => e.id === pick.id);
      if (event) void selectEvent(event, true);
    }
    if (pick.kind === "craft") {
      const craft = ephem?.craft.find((c) => c.key === pick.id);
      if (craft) $("inspect").textContent = `${craft.name} (${craft.id}): ${pick.detail}`;
    }
  });
  window.addEventListener("resize", () => {
    scene.resize();
    seismogram.resize();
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
    ($("cutaway") as HTMLInputElement).value = cut;
    scene.setCutaway(Number(cut));
  }
  const t = q.get("t");
  if (t) {
    live = false;
    setFollowEarth(true);
    currentTime = new Date(t);
  }
  const eventId = q.get("event");
  if (eventId) {
    const resolved = resolveEventId(eventId);
    const event = catalog.events.find((e) => e.id === resolved);
    if (event) await selectEvent(event, true);
  }
  if (q.get("play") === "1") void playSelected();
  if (q.get("radar") === "1") await setRadarVisible(true, true);
  const tourId = q.get("tour");
  if (tourId) {
    const idx = resolveTourIndex(tourId);
    if (idx >= 0) await applyTourStop(idx);
  }
}

function replayProgress(now: number): number {
  if (audio.playing && audio.duration > 0) return Math.min(1, audio.currentTime / audio.duration);
  return Math.min(1, (now - replayT0) / (replayDuration * 1000));
}

function frame(now: number): void {
  if (live) currentTime = new Date();
  updateAstroHud();
  if (replaying && selected) {
    const p = replayProgress(now);
    seismogram.setProgress(p);
    scene.showWavefront(selected, p);
    if (p >= 1) replaying = false;
  }
  scene.render();
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  bindUi();
  seismogram.resize();
  catalog = await loadCatalog();
  ephem = await loadEphem();
  radar = await loadRadar();
  legend = await loadLegend();
  tour = await loadTour();
  credits = await loadCredits();
  scene.setStations(catalog.stations);
  scene.setEvents(catalog.events);
  scene.setNests(catalog.deepNests);
  scene.setSpacecraft(ephem);
  await scene.loadTextures();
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
  requestAnimationFrame(frame);
  await applyQuery();
  void checkDsn();
  (window as unknown as { __MOON_READY__?: boolean }).__MOON_READY__ = true;
  (window as unknown as { __MOON__?: unknown }).__MOON__ = {
    craft: () => scene.craftFixes,
    counts: () => catalog.counts,
    selected: () => selected?.id ?? null,
    traces: () => traces.map((t) => ({ eventId: t.eventId, station: t.station, channel: t.channel, n: t.samples.length })),
    audio: () => ({ mode: audio.mode, label: audio.label }),
    camera: () => scene.camera.position.toArray(),
    followEarth: () => followEarth,
    radarOn: () => radarOn,
    tour: () => (tourActive ? tour[tourIndex]?.id ?? null : null),
  };
}

void boot();
