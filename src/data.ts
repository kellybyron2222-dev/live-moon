import type {
  CreditsFile,
  DeepNest,
  DsnConfig,
  EventCatalog,
  GravityLegend,
  Ce3Lpr,
  Ce5Lrpr,
  IlsaCatalog,
  IlsaCatalogEvent,
  IlsaClass,
  IlsaJohnRecord,
  KaguyaLrs,
  LegendSpec,
  LunarMission,
  MissionsFile,
  MoonEvent,
  ProvenanceFile,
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

interface RawKaguyaTrack {
  id: string;
  region: string;
  product_id?: string;
  observation_start_utc?: string;
  observation_stop_utc?: string;
  displayed_segment?: {
    length_km?: number;
    start?: { lat: number; lon_east_0_360: number };
    end?: { lat: number; lon_east_0_360: number };
  };
  ground_track?: number[][];
  images?: { texture?: { y0_px?: number; y1_px?: number } };
}

interface RawKaguya {
  schema?: string;
  dataset?: string;
  dataset_page?: string;
  attribution?: string;
  status?: string;
  instrument?: { name?: string; center_frequency_mhz?: number; note?: string };
  depth?: {
    range_pixel_m?: number;
    displayed_apparent_depth_range_m?: [number, number];
    real_depth_formula?: string;
    eps_r_assumed?: number;
    eps_r_note?: string;
  };
  interpretation_notes?: string[];
  tracks?: RawKaguyaTrack[];
}

const CE3_LAT = 44.12;
const CE3_LON = 340.49;
const CE5_LAT = 43.06;
const CE5_LON = 308.08;
const MOON_RADIUS_M = 1_737_400;

function classifyIlsa(cls: string, johnEvent?: string): IlsaClass {
  const text = `${cls} ${johnEvent ?? ""}`.toLowerCase();
  if (text.includes("rover")) return "Rover movement";
  if (text.includes("uncorrelated")) return "Uncorrelated";
  return "Payload";
}

function johnUtcFromId(eventId: string): string {
  const stamp = eventId.replace(/[CU]$/, "");
  if (!/^\d{14}$/.test(stamp)) return "";
  return `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)} UTC`;
}

function ce3TrackFromDistance(distanceM: number[]): Array<{ lat: number; lon: number; distM: number }> {
  if (distanceM.length < 2) return [];
  const step = Math.max(1, Math.floor(distanceM.length / 80));
  const sampled = distanceM.filter((_, i) => i % step === 0 || i === distanceM.length - 1);
  const dist0 = sampled[0] ?? 0;
  const cosLat = Math.cos((CE3_LAT * Math.PI) / 180);
  return sampled.map((distM) => {
    const eastM = distM - dist0;
    const dLon = ((eastM / (MOON_RADIUS_M * Math.max(cosLat, 0.2))) * 180) / Math.PI;
    return { lat: CE3_LAT, lon: CE3_LON + dLon, distM };
  });
}

interface RawCe3 {
  schema?: string;
  dataset?: string;
  attribution?: string;
  interpretation_caveat?: string;
  status?: string;
  images?: { panel?: string; annotated?: string };
  horizontal_axis?: {
    n_traces?: number;
    distance_range_m?: [number, number];
    distance_m_by_trace?: number[];
  };
  elevation_profile?: { range_m?: [number, number] };
  vertical_axis?: { displayed_apparent_depth_range_m_eps1?: [number, number] };
}

export async function loadCe3Lpr(): Promise<Ce3Lpr | null> {
  const raw = await fetchJson<RawCe3>("radar/ce3_lpr.json");
  if (raw?.schema !== "live-moon/radar/ce3-lpr/v1") return null;
  const distance = raw.horizontal_axis?.distance_m_by_trace ?? [];
  const track = ce3TrackFromDistance(distance);
  if (track.length < 2) return null;
  const distRange = raw.horizontal_axis?.distance_range_m ?? [distance[0] ?? 0, distance[distance.length - 1] ?? 0];
  const elev = raw.elevation_profile?.range_m ?? [0, 0];
  const depth = raw.vertical_axis?.displayed_apparent_depth_range_m_eps1 ?? [-2.39, 17.7];
  return {
    id: "ce3_lpr",
    name: "Chang'e-3 Yutu LPR Channel 2B",
    dataset: raw.dataset ?? "",
    attribution: raw.attribution ?? "",
    caveat: raw.interpretation_caveat ?? "",
    status: raw.status ?? "Historic (Yutu rover GPR survey, December 2013). Not live.",
    lat: CE3_LAT,
    lon: CE3_LON,
    distanceMinM: distRange[0],
    distanceMaxM: distRange[1],
    elevationMinM: elev[0],
    elevationMaxM: elev[1],
    nTraces: raw.horizontal_axis?.n_traces ?? distance.length,
    apparentDepthMinM: depth[0],
    apparentDepthMaxM: depth[1],
    panel: `radar/${raw.images?.panel ?? "ce3_lpr_radargram_panel.webp"}`,
    annotated: `radar/${raw.images?.annotated ?? "ce3_lpr_radargram.webp"}`,
    track,
  };
}

interface RawCe5 {
  schema?: string;
  dataset?: string;
  attribution?: string;
  interpretation_caveat?: string;
  status?: string;
  geometry?: string;
  images?: { panel?: string; annotated?: string };
  label_fields?: {
    start_date_time?: string;
    stop_date_time?: string;
    sample_interval_ps?: number;
  };
  qc?: { n_traces?: number };
  traces?: unknown[];
}

export async function loadCe5Lrpr(): Promise<Ce5Lrpr | null> {
  const raw = await fetchJson<RawCe5>("radar/ce5_lrpr.json");
  if (raw?.schema !== "live-moon/radar/ce5-lrpr/v1") return null;
  return {
    id: "ce5_lrpr",
    name: "Chang'e-5 LRPR",
    dataset: raw.dataset ?? "",
    attribution: raw.attribution ?? "",
    caveat: raw.interpretation_caveat ?? "",
    status: raw.status ?? "Historic (lander-mounted stationary radar, December 2020). Not live.",
    geometry: raw.geometry ?? "",
    lat: CE5_LAT,
    lon: CE5_LON,
    startUtc: raw.label_fields?.start_date_time ?? "2020-12-01T17:15:59.515Z",
    stopUtc: raw.label_fields?.stop_date_time ?? "",
    nTraces: raw.qc?.n_traces ?? raw.traces?.length ?? 132,
    nAntennas: 12,
    sampleIntervalPs: raw.label_fields?.sample_interval_ps ?? 18.315,
    panel: `radar/${raw.images?.panel ?? "ce5_lrpr_radargram_panel.webp"}`,
    annotated: `radar/${raw.images?.annotated ?? "ce5_lrpr_radargram.webp"}`,
  };
}

interface RawIlsaJohn {
  event_id?: string;
  event?: string;
  duration_s?: string;
}

interface RawIlsaEvent {
  event_id?: string;
  time?: string;
  cls?: string;
  duration_s?: number | null;
  verdict?: string;
  in_john2024_table1?: boolean;
}

interface RawIlsa {
  schema?: string;
  dataset?: string;
  status?: string;
  instrument_location?: { site?: string; lat?: number; lon_east?: number };
  waveforms?: { included?: boolean; reason?: string };
  john2024_table1?: {
    citation?: string;
    note?: string;
    records?: RawIlsaJohn[];
  };
  isro_event_list_transcription?: { events?: RawIlsaEvent[] };
  cross_check_john_vs_transcription?: Array<{
    john_event_id?: string;
    match?: string;
    transcription_event_id?: string;
    transcription_class?: string;
    offset_s?: number;
  }>;
  cross_check_note?: string;
}

export async function loadIlsaCatalog(): Promise<IlsaCatalog | null> {
  const raw = await fetchJson<RawIlsa>("seismic/ilsa_events.json");
  if (raw?.schema !== "live-moon/seismic/ilsa-catalog/v1") return null;
  const checks = raw.cross_check_john_vs_transcription ?? [];
  const checkByJohn = new Map(checks.map((row) => [row.john_event_id ?? "", row]));
  const johnRecords: IlsaJohnRecord[] = (raw.john2024_table1?.records ?? []).map((rec) => {
    const eventId = rec.event_id ?? "";
    const check = checkByJohn.get(eventId);
    const cross = check
      ? check.match === "exact"
        ? `Cross-check: exact match to transcription ${check.transcription_event_id} (${check.transcription_class}).`
        : `Cross-check: ${check.match} match to ${check.transcription_event_id} (${check.transcription_class}${
            check.offset_s != null ? `, offset ${check.offset_s} s` : ""
          }).`
      : "Cross-check note unavailable.";
    return {
      eventId,
      event: rec.event ?? "",
      durationS: rec.duration_s ?? "",
      classification: classifyIlsa("", rec.event),
      utc: johnUtcFromId(eventId),
      crossCheck: cross,
    };
  });
  const events: IlsaCatalogEvent[] = (raw.isro_event_list_transcription?.events ?? []).map((row) => ({
    eventId: row.event_id ?? "",
    timeUtc: row.time ? `${row.time} UTC` : "",
    cls: row.cls ?? "",
    classification: classifyIlsa(row.cls ?? ""),
    durationS: typeof row.duration_s === "number" ? row.duration_s : null,
    verdict: row.verdict ?? "",
    inJohnTable1: Boolean(row.in_john2024_table1),
  }));
  if (events.length !== 236 || johnRecords.length !== 9) return null;
  return {
    id: "ilsa_catalog",
    dataset: raw.dataset ?? "",
    status: raw.status ?? "",
    site: raw.instrument_location?.site ?? "Chandrayaan-3 Vikram lander",
    lat: raw.instrument_location?.lat ?? -69.37,
    lon: raw.instrument_location?.lon_east ?? 32.32,
    waveformsIncluded: Boolean(raw.waveforms?.included),
    waveformReason: raw.waveforms?.reason ?? "",
    johnCitation: raw.john2024_table1?.citation ?? "",
    johnNote: raw.john2024_table1?.note ?? "",
    crossCheckNote: raw.cross_check_note ?? "",
    johnRecords,
    events,
  };
}

export async function loadKaguyaLrs(): Promise<KaguyaLrs | null> {
  const raw = await fetchJson<RawKaguya>("radar/kaguya_lrs.json");
  if (raw?.schema !== "live-moon/radar/kaguya-lrs/v1" || !raw.tracks?.length) return null;
  const tracks = raw.tracks
    .map((track) => {
      const points = track.ground_track ?? [];
      if (points.length < 2) return null;
      const mapped = points.map((pt) => ({
        lat: pt[0] ?? 0,
        lon: pt[1] ?? 0,
        distM: (pt[2] ?? 0) * 1000,
      }));
      const mid = mapped[Math.floor(mapped.length / 2)] ?? mapped[0];
      const start = track.displayed_segment?.start;
      const end = track.displayed_segment?.end;
      return {
        id: track.id,
        region: track.region,
        productId: track.product_id ?? track.id,
        observationStartUtc: track.observation_start_utc ?? "",
        observationStopUtc: track.observation_stop_utc ?? "",
        lengthKm: track.displayed_segment?.length_km ?? (mapped[mapped.length - 1]?.distM ?? 0) / 1000,
        start: {
          lat: start?.lat ?? mapped[0].lat,
          lon: start?.lon_east_0_360 ?? mapped[0].lon,
        },
        end: {
          lat: end?.lat ?? mapped[mapped.length - 1].lat,
          lon: end?.lon_east_0_360 ?? mapped[mapped.length - 1].lon,
        },
        mid: { lat: mid.lat, lon: mid.lon },
        textureY0: track.images?.texture?.y0_px ?? 0,
        textureY1: track.images?.texture?.y1_px ?? 423,
        track: mapped,
      };
    })
    .filter((track): track is NonNullable<typeof track> => track != null);
  if (tracks.length < 2) return null;
  const depth = raw.depth?.displayed_apparent_depth_range_m ?? [-150, 2500];
  return {
    id: "kaguya_lrs",
    name: "Kaguya (SELENE) Lunar Radar Sounder",
    dataset: raw.dataset ?? "",
    datasetPage: raw.dataset_page ?? "",
    attribution: raw.attribution ?? "",
    status: raw.status ?? "Historic (Kaguya LRS sounder observations, 2007-2008). Not live.",
    frequencyMhz: raw.instrument?.center_frequency_mhz ?? 5,
    instrumentNote: raw.instrument?.note ?? "",
    rangePixelM: raw.depth?.range_pixel_m ?? 25,
    epsR: raw.depth?.eps_r_assumed ?? 4,
    epsRNote: raw.depth?.eps_r_note ?? "",
    realDepthFormula: raw.depth?.real_depth_formula ?? "depth_m = apparent_depth_m / sqrt(eps_r)",
    apparentDepthMinM: depth[0],
    apparentDepthMaxM: depth[1],
    panel: "radar/kaguya_lrs_radargram_panel.webp",
    texture: "radar/kaguya_lrs_radargram.webp",
    textureHeightPx: 854,
    interpretationNotes: raw.interpretation_notes ?? [],
    tracks,
  };
}

interface RawDsnConfig {
  schema?: string;
  endpoint?: string;
  poll_interval_s?: number;
  idle_message?: string;
  active_message_template?: string;
  lunar_targets?: Record<string, { name?: string; agency?: string }>;
}

export async function loadDsnConfig(): Promise<DsnConfig | null> {
  const raw = await fetchJson<RawDsnConfig>("dsn_config.json");
  if (raw?.schema !== "live-moon/dsn-config/v1" || !raw.lunar_targets) return null;
  const targets: DsnConfig["targets"] = {};
  for (const [code, target] of Object.entries(raw.lunar_targets)) {
    targets[code.toUpperCase()] = {
      code: code.toUpperCase(),
      name: target.name ?? code,
      agency: target.agency ?? "",
    };
  }
  return {
    endpoint: raw.endpoint ?? "https://eyes.nasa.gov/dsn/data/dsn.xml",
    pollIntervalS: raw.poll_interval_s ?? 60,
    idleMessage:
      raw.idle_message ??
      "No lunar spacecraft appears in the live DSN Now feed right now.",
    activeMessageTemplate: raw.active_message_template ?? "{dish} at {station} is in contact with {name} ({code}).",
    targets,
  };
}

export async function loadProvenance(): Promise<ProvenanceFile | null> {
  const raw = await fetchJson<ProvenanceFile>("provenance.json");
  if (raw?.schema !== "live-moon/provenance/v1" || !Array.isArray(raw.datasets)) return null;
  return raw;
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

export async function loadMissions(): Promise<MissionsFile | null> {
  const raw = await fetchJson<MissionsFile>("missions.json");
  if (raw?.schema !== "live-moon/missions/v1" || !Array.isArray(raw.missions)) return null;
  const missions: LunarMission[] = raw.missions.filter(
    (m) =>
      typeof m.id === "string" &&
      typeof m.lat === "number" &&
      typeof m.lon === "number" &&
      m.lat >= -90 &&
      m.lat <= 90 &&
      m.lon >= 0 &&
      m.lon < 360,
  );
  if (!missions.length) return null;
  return { ...raw, missions };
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
