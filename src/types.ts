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
  caption: string;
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
