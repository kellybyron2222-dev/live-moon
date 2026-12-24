export interface LabelBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  priority: number;
}

export const LABEL_PRIORITY = {
  hovered: 100,
  selected: 95,
  tourOrRadar: 80,
  station: 60,
  craft: 40,
  mission: 20,
  other: 10,
} as const;

export function boxesOverlap(a: LabelBox, b: LabelBox, pad = 2): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/** Keep higher-priority labels; hide later boxes that collide. */
export function cullOverlappingLabels(boxes: LabelBox[]): Set<string> {
  const ranked = [...boxes].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const kept: LabelBox[] = [];
  const visible = new Set<string>();
  for (const box of ranked) {
    if (kept.some((other) => boxesOverlap(box, other))) continue;
    kept.push(box);
    visible.add(box.id);
  }
  return visible;
}

export function labelPriority(opts: {
  hovered?: boolean;
  selected?: boolean;
  tourOrRadar?: boolean;
  kind: "station" | "craft" | "mission" | "other";
}): number {
  if (opts.hovered) return LABEL_PRIORITY.hovered;
  if (opts.selected) return LABEL_PRIORITY.selected;
  if (opts.tourOrRadar) return LABEL_PRIORITY.tourOrRadar;
  if (opts.kind === "station") return LABEL_PRIORITY.station;
  if (opts.kind === "craft") return LABEL_PRIORITY.craft;
  if (opts.kind === "mission") return LABEL_PRIORITY.mission;
  return LABEL_PRIORITY.other;
}
