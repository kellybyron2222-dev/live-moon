import type { TraceFile } from "../types";

export const SEISMIC_CSV_COLUMNS = ["time_s", "amplitude"] as const;

export interface SeismicCsvMeta {
  eventId: string;
  eventName: string;
  station: string;
  channel: string;
  originUtc: string;
  startUtc: string;
  sampleRateHz: number;
  source: string;
}

export function seismicExportSlug(value: string | null | undefined, fallback: string): string {
  const slug = (value ?? fallback).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  return slug || fallback;
}

export function seismicCsvFilename(eventId: string | null | undefined, station: string | null | undefined): string {
  const sta = (station ?? "none").trim() || "none";
  return `live-moon-seismic-${seismicExportSlug(eventId, "idle")}-${sta}.csv`;
}

function csvNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "";
  return value.toFixed(digits);
}

/** Serialize a historic Apollo PSE trace with a provenance comment header. */
export function serializeSeismicCsv(trace: TraceFile, meta: SeismicCsvMeta): string {
  const lines = [
    "# Live Moon Model historic Apollo PSE waveform",
    `# Event ${meta.eventId} · ${meta.eventName}`,
    `# Station ${meta.station} ${meta.channel}`,
    `# Origin ${meta.originUtc}`,
    `# Trace start ${meta.startUtc} · sample rate ${meta.sampleRateHz} Hz`,
    "# Source: EarthScope FDSN, network XA (Apollo PSE), DOI 10.7914/SN/XA_1969",
    `# ${meta.source}`,
    "# time_s is seconds from trace start_utc; amplitude is the shipped normalised sample.",
    SEISMIC_CSV_COLUMNS.join(","),
  ];
  const n = Math.min(trace.tOffsetsS.length, trace.samples.length);
  for (let i = 0; i < n; i++) {
    lines.push(`${csvNumber(trace.tOffsetsS[i] ?? 0, 4)},${csvNumber(trace.samples[i] ?? 0, 6)}`);
  }
  return `${lines.join("\n")}\n`;
}
