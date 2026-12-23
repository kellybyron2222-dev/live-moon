import type {
  CreditsFile,
  DeepNest,
  EventCatalog,
  GravityLegend,
  LegendSpec,
  MoonEvent,
  RadarSection,
  Recording,
  SpacecraftEphem,
  Station,
  TourStop,
  TraceFile,
} from "./types";

const DATA_ROOT = `${import.meta.env.BASE_URL}data/`;

/** Catalog paths are site-root relative (`data/traces/...`). Loaders want `traces/...`. */
export function assetPath(path: string): string {
  return path.replace(/^\/+/, "").replace(/^data\//, "");
}

export function dataUrl(path: string): string {
  return `${DATA_ROOT}${assetPath(path)}`;
}

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(dataUrl(path));
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface RawCatalog {
  generated_utc?: string;
  coordinate_convention?: { longitude?: string };
  stations?: Array<{
    station: string;
    name: string;
    lat: number;
    lon: number;
    network?: string;
  }>;
  deep_moonquake_clusters?: Array<{
    cluster: string;
    lat: number;
    lon: number;
    depth_km: number;
    n_events?: number;
    depth_assumed?: boolean;
  }>;
  events?: { columns: string[]; rows: Array<Array<string | number | null | RecordingRaw[]>> };
  counts?: { events?: number; deep_clusters?: number; events_with_recordings?: number };
}

interface RecordingRaw {
  station: string;
  channel: string;
  trace: string;
  audio_opus?: string;
  audio_mp3?: string;
  speedup_factor?: number;
  duration_s?: number;
  audio_duration_s?: number;
  snr?: number;
  tier?: string;
}

export function reconstructRow(columns: string[], row: unknown[]): Record<string, unknown> {
  return Object.fromEntries(columns.map((c, i) => [c, row[i] ?? null]));
}

function asRecordings(value: unknown): Recording[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const rec = raw as RecordingRaw;
    return {
      station: rec.station,
      channel: rec.channel,
      trace: assetPath(rec.trace),
      audioOpus: rec.audio_opus ? assetPath(rec.audio_opus) : undefined,
      audioMp3: rec.audio_mp3 ? assetPath(rec.audio_mp3) : undefined,
      speedup: rec.speedup_factor ?? 200,
      durationS: rec.duration_s,
      audioDurationS: rec.audio_duration_s,
      snr: rec.snr,
      tier: rec.tier,
    };
  });
}

function eventName(row: Record<string, unknown>): string {
  if (typeof row.label === "string" && row.label) return row.label;
  const type = String(row.type ?? "event").replaceAll("_", " ");
  const cluster = row.cluster ? ` ${row.cluster}` : "";
  return `${type}${cluster} · ${row.id}`;
}

function eventNotes(row: Record<string, unknown>): string {
  const parts = [row.note, row.comment, row.location_note, row.location_source, row.impactor]
    .filter((v) => typeof v === "string" && v)
    .map(String);
  if (row.lat == null || row.lon == null) parts.push("No published epicenter; listed in the catalog only.");
  return parts.join(" ");
}

export async function loadCatalog(): Promise<EventCatalog> {
  const raw = await fetchJson<RawCatalog>("events.json");
  if (!raw?.events?.columns || !raw.events.rows) {
    throw new Error("events.json is missing the columnar catalog");
  }
  const columns = raw.events.columns;
  const events: MoonEvent[] = raw.events.rows.map((row) => {
    const obj = reconstructRow(columns, row as unknown[]);
    const recordings = asRecordings(obj.recordings);
    const primary = typeof obj.primary_recording === "string" ? assetPath(obj.primary_recording) : null;
    if (primary) {
      recordings.sort((a, b) => Number(b.trace === primary) - Number(a.trace === primary));
    }
    const stations = [...new Set(recordings.map((r) => r.station))];
    return {
      id: String(obj.id),
      name: eventName(obj),
      type: String(obj.type ?? "unclassified"),
      time: String(obj.time_utc ?? ""),
      lat: typeof obj.lat === "number" ? obj.lat : null,
      lon: typeof obj.lon === "number" ? obj.lon : null,
      depthKm: typeof obj.depth_km === "number" ? obj.depth_km : null,
      cluster: typeof obj.cluster === "string" ? obj.cluster : null,
      historic: true,
      stations,
      recordings,
      primaryRecording: primary,
      notes: eventNotes(obj),
      label: typeof obj.label === "string" ? obj.label : null,
    };
  });
  const stations: Station[] = (raw.stations ?? []).map((s) => ({
    id: s.station,
    name: s.name,
    lat: s.lat,
    lon: s.lon,
    network: s.network,
  }));
  const deepNests: DeepNest[] = (raw.deep_moonquake_clusters ?? []).map((c) => ({
    id: c.cluster,
    lat: c.lat,
    lon: c.lon,
    depthKm: c.depth_km,
    nEvents: c.n_events,
    depthAssumed: c.depth_assumed,
  }));
  const located = events.filter((e) => e.lat != null && e.lon != null).length;
  return {
    generated: raw.generated_utc ?? "",
    longitudeConvention: raw.coordinate_convention?.longitude ?? "east-positive-0-360",
    events,
    deepNests,
    stations,
    counts: {
      events: events.length,
      located,
      withRecordings: events.filter((e) => e.recordings.length > 0).length,
      deepClusters: deepNests.length,
    },
  };
}

interface RawTrace {
  event_id: string;
  event_label?: string;
  station: string;
  channel: string;
  sample_rate_hz: number;
  start_utc: string;
  event_utc: string;
  duration_s: number;
  speedup_factor: number;
  event_offset_s: number;
  t_offsets_s: number[];
  samples: number[];
  amplitude_units?: string;
  source?: string;
  audio?: { opus?: string; mp3?: string; audio_duration_s?: number };
}

export async function loadTrace(path: string): Promise<TraceFile | null> {
  const raw = await fetchJson<RawTrace>(path);
  if (!raw?.samples?.length || !raw.t_offsets_s?.length) return null;
  return {
    eventId: raw.event_id,
    eventLabel: raw.event_label ?? raw.event_id,
    station: raw.station,
    channel: raw.channel,
    sampleRateHz: raw.sample_rate_hz,
    startUtc: raw.start_utc,
    eventUtc: raw.event_utc,
    durationS: raw.duration_s,
    speedup: raw.speedup_factor,
    eventOffsetS: raw.event_offset_s,
    tOffsetsS: raw.t_offsets_s,
    samples: raw.samples,
    units: raw.amplitude_units ?? "",
    source: raw.source ?? "EarthScope XA",
    historic: true,
    audioOpus: raw.audio?.opus ? assetPath(raw.audio.opus) : undefined,
    audioMp3: raw.audio?.mp3 ? assetPath(raw.audio.mp3) : undefined,
    audioDurationS: raw.audio?.audio_duration_s ?? raw.duration_s / (raw.speedup_factor || 200),
  };
}

interface RawCraft {
  id: string;
  name: string;
  agency: string;
  step_s: number;
  t_start: number;
  t_end: number;
  alt_km_min: number;
  alt_km_max: number;
  samples: Array<[number, number, number]>;
}

interface RawEphem {
  schema: string;
  generated_utc: string;
  source: string;
  status: string;
  frame: string;
  units: { position?: string } | string;
  moon_radius_km: number;
  window_utc: { start: string; end: string };
  spacecraft: Record<string, RawCraft>;
}

const CRAFT_COLORS: Record<string, string> = {
  lro: "#7ec8ff",
  ch2: "#f0c36a",
  danuri: "#9dffa8",
  artemis_p1: "#ff8d6a",
  artemis_p2: "#c9b7ff",
};

export async function loadEphem(): Promise<SpacecraftEphem | null> {
  const raw = await fetchJson<RawEphem>("ephem/spacecraft.json");
  if (!raw?.spacecraft || raw.schema !== "live-moon/spacecraft-ephem/v1") return null;
  const craft = Object.entries(raw.spacecraft).map(([key, c]) => ({
    key,
    id: c.id,
    name: c.name,
    agency: c.agency,
    color: CRAFT_COLORS[key] ?? "#ffffff",
    stepS: c.step_s,
    tStart: c.t_start,
    tEnd: c.t_end,
    altKmMin: c.alt_km_min,
    altKmMax: c.alt_km_max,
    samples: c.samples.map(([x, y, z]) => ({ x, y, z })),
  }));
  return {
    schema: raw.schema,
    generated: raw.generated_utc,
    frame: raw.frame,
    units: typeof raw.units === "string" ? raw.units : (raw.units.position ?? "km"),
    source: raw.source,
    status: raw.status,
    nearLive: /near-live/i.test(raw.status),
    moonRadiusKm: raw.moon_radius_km,
    window: raw.window_utc,
    craft,
  };
}

interface RawRadar {
  schema?: string;
  dataset?: string;
  attribution?: string;
  interpretation_caveat?: string;
  images?: { panel?: string; annotated?: string };
  vertical_axis?: {
    velocity_m_per_ns?: number;
    velocity_source?: string;
    displayed_depth_range_m?: [number, number];
  };
  horizontal_axis?: { approx_total_length_m?: number };
  ground_track?: {
    caveat?: string;
    origin?: { lat: number; lon_0_360: number };
    path_length_m?: number;
    columns?: string[];
    points?: number[][];
  };
}

export async function loadRadar(): Promise<RadarSection | null> {
  const raw = await fetchJson<RawRadar>("radar/ce4_lpr.json");
  if (!raw?.ground_track?.points?.length) return null;
  const columns = raw.ground_track.columns ?? ["distance_m", "lat", "lon_0_360", "north_m", "east_m"];
  const iDist = columns.indexOf("distance_m");
  const iLat = columns.indexOf("lat");
  const iLon = columns.indexOf("lon_0_360");
  const track = raw.ground_track.points.map((pt) => ({
    distM: pt[iDist] ?? 0,
    lat: pt[iLat] ?? 0,
    lon: pt[iLon] ?? 0,
  }));
  const depth = raw.vertical_axis?.displayed_depth_range_m ?? [-4, 208];
  return {
    id: "ce4_lpr",
    name: "Chang'e-4 / Yutu-2 low-frequency LPR",
    dataset: raw.dataset ?? "",
    attribution: raw.attribution ?? "",
    caveat: raw.interpretation_caveat ?? "",
    trackCaveat: raw.ground_track.caveat ?? "",
    velocityMPerNs: raw.vertical_axis?.velocity_m_per_ns ?? 0.16,
    velocitySource: raw.vertical_axis?.velocity_source ?? "",
    depthMinM: depth[0],
    depthMaxM: depth[1],
    pathLengthM: raw.ground_track.path_length_m ?? raw.horizontal_axis?.approx_total_length_m ?? 0,
    panel: `radar/${raw.images?.panel ?? "ce4_lpr_radargram_panel.webp"}`,
    annotated: `radar/${raw.images?.annotated ?? "ce4_lpr_radargram.webp"}`,
    landing: {
      lat: raw.ground_track.origin?.lat ?? -45.4561,
      lon: raw.ground_track.origin?.lon_0_360 ?? 177.5885,
    },
    track,
  };
}

interface RawGravityMeta {
  layers?: Record<
    string,
    {
      file: string;
      legend: string;
      quantity: string;
      units: string;
      colorbar: { min: number; max: number; stops: Array<{ hex: string }> };
      source?: { credit?: string; citation?: string; name?: string };
    }
  >;
}

function legendFrom(
  layer: NonNullable<RawGravityMeta["layers"]>[string],
  image: string,
): LegendSpec {
  return {
    title: layer.quantity,
    units: layer.units,
    min: layer.colorbar.min,
    max: layer.colorbar.max,
    stops: layer.colorbar.stops.map((s) => s.hex),
    source: layer.source?.credit ?? layer.source?.citation ?? layer.source?.name ?? "",
    legendImage: image,
  };
}

export async function loadLegend(): Promise<GravityLegend | null> {
  const raw = await fetchJson<RawGravityMeta>("gravity/meta.json");
  const bouguer = raw?.layers?.grail_bouguer_l600;
  const crust = raw?.layers?.grail_crust_thickness_m1;
  if (!bouguer || !crust) return null;
  return {
    note: "Real GRAIL Bouguer disturbance and Wieczorek Model 1 crustal thickness.",
    bouguer: legendFrom(bouguer, `gravity/${bouguer.legend}`),
    crust: legendFrom(crust, `gravity/${crust.legend}`),
  };
}

export async function loadTour(): Promise<TourStop[]> {
  const tour = await fetchJson<TourStop[]>("tour.json");
  return Array.isArray(tour) ? tour : [];
}

export async function loadCredits(): Promise<CreditsFile | null> {
  return fetchJson<CreditsFile>("credits.json");
}

export const EVENT_ALIASES: Record<string, string> = {
  "apollo14-sivb": "a14_sivb",
  "apollo12-lm": "a12_lm",
  "apollo13-sivb": "a13_sivb",
  "apollo14-lm": "a14_lm",
  "apollo15-sivb": "a15_sivb",
  "apollo15-lm": "a15_lm",
  "apollo16-sivb": "a16_sivb",
  "apollo17-sivb": "a17_sivb",
  "apollo17-lm": "a17_lm",
};

export function resolveEventId(id: string): string {
  return EVENT_ALIASES[id] ?? id;
}
