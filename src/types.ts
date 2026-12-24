export type EventType =
  | "artificial_impact"
  | "deep_moonquake"
  | "deep_moonquake_unclassified"
  | "thermal_moonquake_suspected"
  | "shallow_moonquake"
  | "meteoroid_impact"
  | "short_period_event"
  | "special_event"
  | "unclassified";

export type LayerId = "optical" | "bouguer" | "crust";

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  network?: string;
  note?: string;
}

export interface Recording {
  station: string;
  channel: string;
  trace: string;
  audioOpus?: string;
  audioMp3?: string;
  speedup: number;
  durationS?: number;
  audioDurationS?: number;
  snr?: number;
  tier?: string;
}

export interface MoonEvent {
  id: string;
  name: string;
  type: EventType | string;
  time: string;
  lat: number | null;
  lon: number | null;
  depthKm: number | null;
  cluster: string | null;
  historic: boolean;
  stations: string[];
  recordings: Recording[];
  primaryRecording: string | null;
  notes: string;
  label: string | null;
}

export interface DeepNest {
  id: string;
  lat: number;
  lon: number;
  depthKm: number;
  nEvents?: number;
  depthAssumed?: boolean;
}

export interface EventCatalog {
  generated: string;
  longitudeConvention: string;
  events: MoonEvent[];
  deepNests: DeepNest[];
  stations: Station[];
  counts: {
    events: number;
    located: number;
    withRecordings: number;
    deepClusters: number;
  };
}

export interface TraceFile {
  eventId: string;
  eventLabel: string;
  station: string;
  channel: string;
  sampleRateHz: number;
  startUtc: string;
  eventUtc: string;
  durationS: number;
  speedup: number;
  eventOffsetS: number;
  tOffsetsS: number[];
  samples: number[];
  units: string;
  source: string;
  historic: boolean;
  audioOpus?: string;
  audioMp3?: string;
  audioDurationS: number;
}

export interface CraftSample {
  x: number;
  y: number;
  z: number;
}

export interface CraftEphem {
  key: string;
  id: string;
  name: string;
  agency: string;
  color: string;
  stepS: number;
  tStart: number;
  tEnd: number;
  altKmMin: number;
  altKmMax: number;
  samples: CraftSample[];
}

export interface SpacecraftEphem {
  schema: string;
  generated: string;
  frame: string;
  units: string;
  source: string;
  status: string;
  nearLive: boolean;
  moonRadiusKm: number;
  window: { start: string; end: string };
  craft: CraftEphem[];
}

export interface RadarTrackPoint {
  lat: number;
  lon: number;
  distM: number;
}

export interface RadarSection {
  id: string;
  name: string;
  dataset: string;
  attribution: string;
  caveat: string;
  trackCaveat: string;
  velocityMPerNs: number;
  velocitySource: string;
  depthMinM: number;
  depthMaxM: number;
  pathLengthM: number;
  panel: string;
  annotated: string;
  landing: { lat: number; lon: number };
  track: RadarTrackPoint[];
}

export interface KaguyaTrack {
  id: string;
  region: string;
  productId: string;
  observationStartUtc: string;
  observationStopUtc: string;
  lengthKm: number;
  start: { lat: number; lon: number };
  end: { lat: number; lon: number };
  mid: { lat: number; lon: number };
  textureY0: number;
  textureY1: number;
  track: RadarTrackPoint[];
}

export type RadarPanelMode = "ce4" | "kaguya" | "ce3" | "ce5";

export interface Ce3Lpr {
  id: "ce3_lpr";
  name: string;
  dataset: string;
  attribution: string;
  caveat: string;
  status: string;
  lat: number;
  lon: number;
  distanceMinM: number;
  distanceMaxM: number;
  elevationMinM: number;
  elevationMaxM: number;
  nTraces: number;
  apparentDepthMinM: number;
  apparentDepthMaxM: number;
  panel: string;
  annotated: string;
  track: RadarTrackPoint[];
}

export interface Ce5Lrpr {
  id: "ce5_lrpr";
  name: string;
  dataset: string;
  attribution: string;
  caveat: string;
  status: string;
  geometry: string;
  lat: number;
  lon: number;
  startUtc: string;
  stopUtc: string;
  nTraces: number;
  nAntennas: number;
  sampleIntervalPs: number;
  panel: string;
  annotated: string;
}

export type IlsaClass = "Rover movement" | "Payload" | "Uncorrelated";

export interface IlsaJohnRecord {
  eventId: string;
  event: string;
  durationS: string;
  classification: IlsaClass;
  utc: string;
  crossCheck: string;
}

export interface IlsaCatalogEvent {
  eventId: string;
  timeUtc: string;
  cls: string;
  classification: IlsaClass;
  durationS: number | null;
  verdict: string;
  inJohnTable1: boolean;
}

export interface IlsaCatalog {
  id: "ilsa_catalog";
  dataset: string;
  status: string;
  site: string;
  lat: number;
  lon: number;
  waveformsIncluded: boolean;
  waveformReason: string;
  johnCitation: string;
  johnNote: string;
  crossCheckNote: string;
  johnRecords: IlsaJohnRecord[];
  events: IlsaCatalogEvent[];
}

export interface KaguyaLrs {
  id: "kaguya_lrs";
  name: string;
  dataset: string;
  datasetPage: string;
  attribution: string;
  status: string;
  frequencyMhz: number;
  instrumentNote: string;
  rangePixelM: number;
  epsR: number;
  epsRNote: string;
  realDepthFormula: string;
  apparentDepthMinM: number;
  apparentDepthMaxM: number;
  panel: string;
  texture: string;
  textureHeightPx: number;
  interpretationNotes: string[];
  tracks: KaguyaTrack[];
}

export interface DsnTargetConfig {
  code: string;
  name: string;
  agency: string;
}

export interface DsnConfig {
  endpoint: string;
  pollIntervalS: number;
  idleMessage: string;
  activeMessageTemplate: string;
  targets: Record<string, DsnTargetConfig>;
}

export interface ProvenanceChecksumRaw {
  filename: string;
  bytes: number;
  md5: string;
  mtime_utc?: string;
}

export interface ProvenanceChecksumShipped {
  path: string;
  bytes: number;
  sha256: string;
}

export interface ProvenanceDataset {
  id: string;
  name: string;
  status: string;
  agency_and_citation: string;
  source_urls: string[];
  retrieved_utc: string | null;
  retrieved_note?: string;
  raw_files: ProvenanceChecksumRaw[];
  raw_note?: string;
  shipped_files: ProvenanceChecksumShipped[];
  shipped_note?: string;
  pipeline_scripts?: string[];
  coordinate_convention: unknown;
  processing_steps: unknown[];
  verification_checks: unknown[];
  caveats: unknown[];
}

export interface ProvenanceFile {
  schema: string;
  generated_utc: string;
  generator?: string;
  purpose?: string;
  checksum_policy?: Record<string, string>;
  status_legend?: Record<string, string>;
  honesty?: string;
  raw_md5_cross_checks?: Array<Record<string, unknown>>;
  datasets: ProvenanceDataset[];
  other_shipped_files?: { note?: string; files: ProvenanceChecksumShipped[] };
  not_included?: Array<{ name: string; reason: string }>;
}

export interface LegendStop {
  t: number;
  value: number;
  hex: string;
}

export interface LegendSpec {
  title: string;
  units: string;
  min: number;
  max: number;
  stops: string[];
  source: string;
  legendImage: string;
}

export interface GravityLegend {
  note: string;
  bouguer: LegendSpec;
  crust: LegendSpec;
}

export interface TourStop {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  lat: number;
  lon: number;
  camera_alt_km: number;
  layer: LayerId;
  cutaway: boolean;
  event_id?: string;
  radar_id?: string;
  kaguya_id?: string;
  transect_id?: string;
  dock?: "waveform" | "spectrogram" | "moveout";
  missions?: boolean;
  rays?: boolean;
  follow_earth?: boolean;
  caption: string;
}

export type MissionKind = "historic_surface" | "upcoming_geophysics";

export interface LunarMission {
  id: string;
  name: string;
  kind: MissionKind;
  agency: string;
  date: string;
  lat: number;
  lon: number;
  site: string;
  status: string;
  notes: string;
}

export interface MissionsFile {
  schema: string;
  generated_utc: string;
  longitude_convention: string;
  latitude_convention: string;
  frame: string;
  source_primary: string;
  source_urls: string[];
  caveat: string;
  missions: LunarMission[];
}

export interface CreditsFile {
  schema: string;
  note?: string;
  conventions?: Record<string, string | number>;
  badges?: Record<string, string>;
  datasets: Array<Record<string, unknown>>;
  libraries: Array<Record<string, unknown>>;
  template?: Record<string, unknown>;
  not_included?: Array<Record<string, unknown>>;
  honesty?: string;
}

export interface LunarState {
  date: Date;
  phaseAngleDeg: number;
  phaseFraction: number;
  phaseName: string;
  subEarthLat: number;
  subEarthLon: number;
  subSolarLat: number;
  subSolarLon: number;
  librationLat: number;
  librationLon: number;
  distanceKm: number;
  sunDirThree: { x: number; y: number; z: number };
  earthDirThree: { x: number; y: number; z: number };
}
