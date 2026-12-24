export interface ShortcutRow {
  keys: string;
  action: string;
}

export const KEYBOARD_SHORTCUTS: ShortcutRow[] = [
  { keys: "Space", action: "Play / pause seismic audio when an event is loaded" },
  { keys: "T", action: "Toggle the 10-stop guided tour" },
  { keys: "C", action: "Toggle interior cutaway" },
  { keys: "L", action: "Toggle live astronomy / libration telemetry" },
  { keys: "G", action: "Cycle surface overlay: albedo → GRAIL Bouguer → crustal thickness" },
  { keys: "R", action: "Snap the time scrubber back to Live Now" },
  { keys: "H", action: "Toggle presentation mode (hide HUD chrome)" },
  { keys: "?", action: "Toggle this keyboard shortcuts help" },
  { keys: "Esc", action: "Close any open modal or drawer" },
];

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === "undefined") return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export function renderShortcutsList(): string {
  return KEYBOARD_SHORTCUTS.map(
    (row) =>
      `<div class="shortcut-row"><kbd>${row.keys}</kbd><span>${row.action}</span></div>`,
  ).join("");
}
