/** Time-scrubber clock math and compact UTC controls for the 10-day Horizons window. */

export const LIVE_BADGE_EPSILON_S = 60;

export const PLAY_SPEEDS = [1, 60, 3600, 86400] as const;
export type PlaySpeed = (typeof PLAY_SPEEDS)[number];

export interface EphemWindow {
  startMs: number;
  endMs: number;
}

export interface LiveBadgeCopy {
  scrub: boolean;
  short: string;
  long: string;
}

export function parseEphemWindow(window: { start: string; end: string }): EphemWindow | null {
  const startMs = Date.parse(window.start);
  const endMs = Date.parse(window.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs, endMs };
}

export function clampToWindow(ms: number, window: EphemWindow): number {
  if (!Number.isFinite(ms)) return window.startMs;
  return Math.min(window.endMs, Math.max(window.startMs, ms));
}

export function offsetFromNowS(clockMs: number, nowMs: number): number {
  return (clockMs - nowMs) / 1000;
}

export function isTimeScrubMode(
  clockMs: number,
  nowMs: number,
  epsilonS = LIVE_BADGE_EPSILON_S,
): boolean {
  return Math.abs(offsetFromNowS(clockMs, nowMs)) > epsilonS;
}

export function formatUtcStamp(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function liveBadgeCopy(clock: Date, now: Date, epsilonS = LIVE_BADGE_EPSILON_S): LiveBadgeCopy {
  if (isTimeScrubMode(clock.getTime(), now.getTime(), epsilonS)) {
    const stamp = formatUtcStamp(clock);
    return {
      scrub: true,
      short: "TIME-SCRUB",
      long: `TIME-SCRUB · ${stamp}`,
    };
  }
  return {
    scrub: false,
    short: "Live",
    long: "Live · astronomy-engine",
  };
}

export function stepByMs(clockMs: number, deltaMs: number, window: EphemWindow): number {
  return clampToWindow(clockMs + deltaMs, window);
}

export function advancePlay(
  clockMs: number,
  dtMs: number,
  speed: PlaySpeed,
  window: EphemWindow,
): { ms: number; hitEnd: boolean } {
  const next = clockMs + Math.max(0, dtMs) * speed;
  if (next >= window.endMs) return { ms: window.endMs, hitEnd: true };
  if (next <= window.startMs) return { ms: window.startMs, hitEnd: false };
  return { ms: next, hitEnd: false };
}

export function sliderFromTime(clockMs: number, window: EphemWindow): number {
  const span = window.endMs - window.startMs;
  if (span <= 0) return 0;
  const u = (clampToWindow(clockMs, window) - window.startMs) / span;
  return Math.round(u * 1000);
}

export function timeFromSlider(value: number, window: EphemWindow): number {
  const u = Math.min(1, Math.max(0, value / 1000));
  return window.startMs + u * (window.endMs - window.startMs);
}

export function isPlaySpeed(value: number): value is PlaySpeed {
  return (PLAY_SPEEDS as readonly number[]).includes(value);
}

export interface TimeScrubberHandlers {
  onScrub: (date: Date) => void;
  onLiveNow: () => void;
  onPlayToggle: () => void;
  onSpeed: (speed: PlaySpeed) => void;
  onStepHours: (hours: number) => void;
}

export class TimeScrubber {
  readonly root: HTMLElement;
  private slider: HTMLInputElement;
  private readout: HTMLElement;
  private playBtn: HTMLButtonElement;
  private speedSel: HTMLSelectElement;
  private window: EphemWindow | null = null;
  private open = false;

  constructor(root: HTMLElement, handlers: TimeScrubberHandlers) {
    this.root = root;
    this.slider = root.querySelector("#scrub-slider") as HTMLInputElement;
    this.readout = root.querySelector("#scrub-readout") as HTMLElement;
    this.playBtn = root.querySelector("#btn-scrub-play") as HTMLButtonElement;
    this.speedSel = root.querySelector("#scrub-speed") as HTMLSelectElement;
    this.slider.addEventListener("input", () => {
      if (!this.window) return;
      handlers.onScrub(new Date(timeFromSlider(Number(this.slider.value), this.window)));
    });
    root.querySelector("#btn-scrub-live")?.addEventListener("click", () => handlers.onLiveNow());
    this.playBtn.addEventListener("click", () => handlers.onPlayToggle());
    this.speedSel.addEventListener("change", () => {
      const speed = Number(this.speedSel.value);
      if (isPlaySpeed(speed)) handlers.onSpeed(speed);
    });
    for (const btn of root.querySelectorAll<HTMLButtonElement>("[data-step-hours]")) {
      btn.addEventListener("click", () => handlers.onStepHours(Number(btn.dataset.stepHours)));
    }
    root.querySelector("#btn-scrub-close")?.addEventListener("click", () => this.setOpen(false));
  }

  setWindow(window: EphemWindow | null): void {
    this.window = window;
    this.slider.disabled = !window;
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.hidden = !open;
    this.root.classList.toggle("open", open);
    document.body.classList.toggle("scrub-open", open);
    const toggle = document.getElementById("btn-time");
    toggle?.classList.toggle("active", open);
    toggle?.setAttribute("aria-expanded", open ? "true" : "false");
  }

  isOpen(): boolean {
    return this.open;
  }

  sync(clock: Date, playing: boolean, speed: PlaySpeed): void {
    this.readout.textContent = `${formatUtcStamp(clock)} UTC`;
    this.playBtn.textContent = playing ? "Pause" : "Play";
    this.playBtn.classList.toggle("active", playing);
    this.speedSel.value = String(speed);
    if (this.window) this.slider.value = String(sliderFromTime(clock.getTime(), this.window));
  }
}
