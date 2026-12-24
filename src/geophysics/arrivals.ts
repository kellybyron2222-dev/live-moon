/**
 * Published Apollo PSE arrival times for events with shipped waveforms.
 * Artificial-impact travel times: Nakamura, Latham, Dorman & Harris (1983),
 * PDS `nakamura_1983_ai_arrivals.csv` (T columns, seconds).
 * Meteoroid P/S means: Nakamura et al. (1983) `nakamura_1983_m_arrivals.csv`.
 * Shallow-moonquake P/S means: Nakamura et al. (1983) `nakamura_1983_sm_arrivals.csv`.
 * Deep cluster A1 P/S: Nakamura (2005) `nakamura_2005_dm_arrivals.csv`.
 * These are catalog picks, distinct from Weber/Garcia predicted times.
 */

export interface CatalogArrival {
  pS: number | null;
  sS: number | null;
  source: string;
}

const AI = "Nakamura et al. 1983 artificial-impact travel times (PDS)";
const MET = "Nakamura et al. 1983 meteoroid P/S means (PDS)";
const SM = "Nakamura et al. 1983 shallow-moonquake P/S means (PDS)";
const DM = "Nakamura 2005 deep-moonquake cluster arrivals (PDS)";

type StationPicks = Record<string, CatalogArrival>;

const CATALOG_ARRIVALS: Record<string, StationPicks> = {
  a13_sivb: {
    S12: { pS: 28.6, sS: null, source: AI },
  },
  a14_sivb: {
    S12: { pS: 35.7, sS: null, source: AI },
  },
  a14_lm: {
    S12: { pS: 25.0, sS: null, source: AI },
    S14: { pS: 17.8, sS: null, source: AI },
  },
  a15_sivb: {
    S12: { pS: 55.0, sS: null, source: AI },
    S14: { pS: 36.6, sS: null, source: AI },
  },
  a15_lm: {
    S15: { pS: 22.0, sS: null, source: AI },
  },
  a16_sivb: {
    S12: { pS: 56.0, sS: null, source: AI },
    S14: { pS: 32.0, sS: null, source: AI },
    S15: { pS: 151.0, sS: null, source: AI },
    S16: { pS: 123.1, sS: null, source: AI },
  },
  a17_lm: {},
  sm_1971_107: {
    S12: { pS: 9.8, sS: 211, source: SM },
    S14: { pS: 1.7, sS: 187, source: SM },
  },
  sm_1973_072: {
    S12: { pS: 34.1, sS: 268.7, source: MET },
    S14: { pS: 35.5, sS: 276.3, source: MET },
    S15: { pS: 102.2, sS: 431.8, source: MET },
    S16: { pS: 27.6, sS: 263.5, source: MET },
  },
  sm_1974_192: {
    S12: { pS: 138.6, sS: 438, source: SM },
    S14: { pS: 127.6, sS: 423, source: SM },
    S15: { pS: 57.1, sS: 253.3, source: SM },
    S16: { pS: 56.3, sS: 260, source: SM },
  },
  sm_1975_003: {
    S12: { pS: 33.7, sS: 262, source: SM },
    S14: { pS: 51.2, sS: 280, source: SM },
    S15: { pS: 61.3, sS: 300, source: SM },
    S16: { pS: 132.6, sS: 491, source: SM },
  },
  dmq_a1_1975_304: {
    S12: { pS: 138, sS: 230, source: DM },
    S14: { pS: 140, sS: 233, source: DM },
    S15: { pS: 197, sS: 341, source: DM },
    S16: { pS: 184, sS: 323, source: DM },
  },
};

export function catalogArrival(eventId: string, station: string): CatalogArrival | null {
  return CATALOG_ARRIVALS[eventId]?.[station] ?? null;
}

export function catalogArrivalEvents(): string[] {
  return Object.keys(CATALOG_ARRIVALS);
}
