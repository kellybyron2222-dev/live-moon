import type { MoonEvent } from "../types";

export function eventHasRecording(event: Pick<MoonEvent, "recordings">): boolean {
  return event.recordings.length > 0;
}

/** Recorded events first, then original catalog order. */
export function sortEventsRecordedFirst<T extends Pick<MoonEvent, "recordings">>(events: T[]): T[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      const rec = Number(eventHasRecording(b.event)) - Number(eventHasRecording(a.event));
      return rec !== 0 ? rec : a.index - b.index;
    })
    .map((row) => row.event);
}

export function catalogOnlyBadge(event: Pick<MoonEvent, "recordings">): string {
  return eventHasRecording(event) ? "" : "Catalog only";
}

export function stationInspectTitle(stationId: string): string {
  const mission = stationId.replace(/^S/, "");
  return `Apollo ${mission} Passive Seismic Station (${stationId})`;
}
