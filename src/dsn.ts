import type { DsnConfig } from "./types";

export interface DsnSignal {
  kind: "uplink" | "downlink";
  active: boolean;
  band: string;
  dataRate: number;
  frequency: number;
  spacecraft: string;
}

export interface DsnContact {
  spacecraft: string;
  displayName: string;
  dish: string;
  station: string;
  stationId: string;
  signals: DsnSignal[];
}

const FALLBACK_NAMES: Record<string, string> = {
  LRO: "Lunar Reconnaissance Orbiter",
  KPLO: "Danuri (Korea Pathfinder Lunar Orbiter)",
  THB: "ARTEMIS P1 (THEMIS-B)",
  THC: "ARTEMIS P2 (THEMIS-C)",
  CAPS: "CAPSTONE",
  CH2O: "Chandrayaan-2 Orbiter",
};

const FALLBACK_IDLE =
  "No lunar spacecraft appears in the live DSN Now feed right now. That means no Deep Space Network dish is currently downlinking a tracked lunar mission: the DSN schedules passes for each spacecraft, so lunar orbiters show up only during their scheduled contacts. Orbiter positions on the globe still come from the pre-baked JPL Horizons ephemeris.";

function attr(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"));
  return match?.[1] ?? "";
}

function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1_000_000) {
    const mb = bps / 1_000_000;
    return `${mb >= 10 ? mb.toFixed(1) : mb.toFixed(2).replace(/0$/, "").replace(/\.$/, "")} Mb/s`;
  }
  if (bps >= 1000) {
    const kb = bps / 1000;
    return `${kb >= 10 ? kb.toFixed(0) : kb.toFixed(1)} kb/s`;
  }
  return `${bps} b/s`;
}

function formatFrequency(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return "";
  if (hz >= 1_000_000_000) return `${(hz / 1_000_000_000).toFixed(3)} GHz`;
  if (hz >= 1_000_000) return `${(hz / 1_000_000).toFixed(3)} MHz`;
  return `${hz} Hz`;
}

function nameMap(config?: DsnConfig | null): Record<string, string> {
  if (!config) return FALLBACK_NAMES;
  const names: Record<string, string> = {};
  for (const [code, target] of Object.entries(config.targets)) {
    names[code.toUpperCase()] = target.name;
  }
  return names;
}

function lunarDisplayName(code: string, names: Record<string, string>): string | null {
  const key = code.trim().toUpperCase();
  return names[key] ?? null;
}

export function parseDsnTimestamp(xml: string): string | null {
  const match = xml.match(/<timestamp>\s*(\d+)\s*<\/timestamp>/i);
  if (!match) return null;
  const ms = Number(match[1]);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString().replace(".000", "");
}

export function parseDsnContacts(xml: string, config?: DsnConfig | null): DsnContact[] {
  const names = nameMap(config);
  const contacts: DsnContact[] = [];
  const stationRe = /<station\b([^>]*)\/?>/gi;
  const dishRe = /<dish\b([^>]*)>([\s\S]*?)<\/dish>/gi;
  const stations: Array<{ index: number; name: string; friendly: string }> = [];
  let stationMatch: RegExpExecArray | null;
  while ((stationMatch = stationRe.exec(xml))) {
    stations.push({
      index: stationMatch.index,
      name: attr(stationMatch[1], "name"),
      friendly: attr(stationMatch[1], "friendlyName") || attr(stationMatch[1], "name"),
    });
  }

  const stationFor = (index: number) => {
    let current = stations[0];
    for (const station of stations) {
      if (station.index <= index) current = station;
      else break;
    }
    return current ?? { index: 0, name: "", friendly: "DSN" };
  };

  let dishMatch: RegExpExecArray | null;
  while ((dishMatch = dishRe.exec(xml))) {
    const dishName = attr(dishMatch[1], "name") || "dish";
    const body = dishMatch[2];
    const station = stationFor(dishMatch.index);
    const signals: DsnSignal[] = [];
    const signalRe = /<(upSignal|downSignal)\b([^>]*)\/?>/gi;
    let signalMatch: RegExpExecArray | null;
    while ((signalMatch = signalRe.exec(body))) {
      const spacecraft = attr(signalMatch[2], "spacecraft");
      if (!lunarDisplayName(spacecraft, names)) continue;
      signals.push({
        kind: signalMatch[1].toLowerCase() === "upsignal" ? "uplink" : "downlink",
        active: attr(signalMatch[2], "active").toLowerCase() === "true",
        band: attr(signalMatch[2], "band"),
        dataRate: Number(attr(signalMatch[2], "dataRate") || 0),
        frequency: Number(attr(signalMatch[2], "frequency") || 0),
        spacecraft,
      });
    }
    const targetName = attr(body.match(/<target\b([^>]*)\/?>/i)?.[1] ?? "", "name");
    const codes = new Set(signals.map((s) => s.spacecraft.toUpperCase()));
    if (lunarDisplayName(targetName, names)) codes.add(targetName.toUpperCase());
    for (const code of codes) {
      const displayName = lunarDisplayName(code, names);
      if (!displayName) continue;
      contacts.push({
        spacecraft: code,
        displayName,
        dish: dishName,
        station: station.friendly,
        stationId: station.name,
        signals: signals.filter((s) => s.spacecraft.toUpperCase() === code),
      });
    }
  }
  return contacts;
}

function describeSignal(signal: DsnSignal): string {
  const bits = [signal.active ? "active" : "inactive"];
  if (signal.band) bits.push(`${signal.band}-band`);
  const rate = formatRate(signal.dataRate);
  if (rate) bits.push(rate);
  const freq = formatFrequency(signal.frequency);
  if (freq) bits.push(freq);
  return `${signal.kind} ${bits.join(" ")}`;
}

export function summarizeDsnXml(xml: string, config?: DsnConfig | null): string {
  const contacts = parseDsnContacts(xml, config);
  const stamp = parseDsnTimestamp(xml);
  const stampText = stamp ? ` Feed timestamp ${stamp}.` : "";
  if (!contacts.length) {
    const idle = config?.idleMessage ?? FALLBACK_IDLE;
    return `DSN: ${idle}${stampText}`;
  }
  const parts = contacts.map((contact) => {
    const where = `${contact.dish} at ${contact.station}`;
    const headline = config?.activeMessageTemplate
      ? config.activeMessageTemplate
          .replaceAll("{dish}", contact.dish)
          .replaceAll("{station}", contact.station)
          .replaceAll("{name}", contact.displayName)
          .replaceAll("{code}", contact.spacecraft)
      : `${where} is in contact with ${contact.displayName} (${contact.spacecraft}).`;
    if (!contact.signals.length) {
      return `${headline} No signal details in the XML.`;
    }
    const active = contact.signals.filter((s) => s.active);
    const signalText = (active.length ? active : contact.signals).map(describeSignal).join(", ");
    const activity = active.length ? signalText : `no active downlink/uplink (${signalText})`;
    return `${contact.displayName} (${contact.spacecraft}) on ${where} · ${activity}`;
  });
  return `DSN: ${parts.join("; ")}.${stampText}`;
}
