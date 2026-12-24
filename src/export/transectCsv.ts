import type { LatLon, TransectSample } from "../geophysics/transect";

export const TRANSECT_CSV_COLUMNS = [
  "distance_km",
  "lat_deg",
  "lon_deg",
  "lola_elevation_km",
  "grail_bouguer_mgal",
  "grail_moho_km",
] as const;

export interface TransectCsvMeta {
  id: string;
  title: string;
  start: LatLon;
  end: LatLon;
}

export function transectExportSlug(id: string | null | undefined): string {
  const slug = (id ?? "custom").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  return slug || "custom";
}

export function transectCsvFilename(id: string | null | undefined): string {
  return `live-moon-transect-${transectExportSlug(id)}.csv`;
}

export function transectPngFilename(id: string | null | undefined): string {
  return `live-moon-transect-${transectExportSlug(id)}.png`;
}

function csvNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "";
  return value.toFixed(digits);
}

/** Serialize sampled LOLA / GRAIL / Moho columns with a provenance comment header. */
export function serializeTransectCsv(samples: TransectSample[], meta: TransectCsvMeta): string {
  const lines = [
    "# Live Moon Model geophysical transect",
    `# ${meta.title} (${meta.id})`,
    `# Start ${meta.start.lat.toFixed(4)} deg, ${meta.start.lon.toFixed(4)} deg E`,
    `# End ${meta.end.lat.toFixed(4)} deg, ${meta.end.lon.toFixed(4)} deg E`,
    "# Sources: LOLA LDEM_4 elevation; GRAIL Bouguer L600; Wieczorek Model 1 crust / Moho",
    "# Longitude east-positive 0-360 deg. Elevation is km relative to the 1737.4 km sphere.",
    TRANSECT_CSV_COLUMNS.join(","),
  ];
  for (const sample of samples) {
    lines.push(
      [
        csvNumber(sample.distanceKm, 4),
        csvNumber(sample.lat, 6),
        csvNumber(sample.lon, 6),
        csvNumber(sample.elevationKm, 5),
        csvNumber(sample.bouguerMgal, 3),
        csvNumber(sample.mohoDepthKm, 4),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
