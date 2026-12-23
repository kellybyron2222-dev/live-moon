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

const LUNAR_NAMES: Record<string, string> = {
  LRO: "LRO",
  CH2: "Chandrayaan-2",
  CH2O: "Chandrayaan-2",
  KPLO: "Danuri (KPLO)",
  DANURI: "Danuri (KPLO)",
  THB: "Queqiao (THB)",
  THC: "Queqiao-2 (THC)",
  CAPS: "CAPSTONE",
  CAPSTONE: "CAPSTONE",
  ARTEMIS: "ARTEMIS",
  THA: "ARTEMIS",
};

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

function lunarDisplayName(code: string): string | null {
  const key = code.trim().toUpperCase();
  return LUNAR_NAMES[key] ?? null;
}

export function parseDsnContacts(xml: string): DsnContact[] {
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
      if (!lunarDisplayName(spacecraft)) continue;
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
    if (lunarDisplayName(targetName)) codes.add(targetName.toUpperCase());
    for (const code of codes) {
      const displayName = lunarDisplayName(code);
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
  if (signal.band) bits.push(signal.band);
  const rate = formatRate(signal.dataRate);
  if (rate) bits.push(rate);
  const freq = formatFrequency(signal.frequency);
  if (freq) bits.push(freq);
  return `${signal.kind} ${bits.join(" ")}`;
}

export function summarizeDsnXml(xml: string): string {
  const contacts = parseDsnContacts(xml);
  if (!contacts.length) {
    return "DSN: idle for lunar craft (no lunar downlink in the current XML).";
  }
  const parts = contacts.map((contact) => {
    const where = `${contact.dish} (${contact.station})`;
    if (!contact.signals.length) {
      return `${contact.displayName} listed on ${where}; no signal details in the XML`;
    }
    const active = contact.signals.filter((s) => s.active);
    const signalText = (active.length ? active : contact.signals).map(describeSignal).join(", ");
    const activity = active.length ? signalText : `no active downlink/uplink (${signalText})`;
    return `${contact.displayName} on ${where} · ${activity}`;
  });
  return `DSN: ${parts.join("; ")}.`;
}
