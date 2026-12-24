import { dataUrl } from "./data";

export type AudioMode = "file" | "silent";

export class ReplayAudio {
  private el: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  mode: AudioMode = "silent";
  label = "Audio idle";
  speedup = 200;

  async unlock(): Promise<void> {
    /* HTMLAudioElement starts from the Play click. */
  }

  stop(): void {
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute("src");
      this.el.load();
    }
    this.el = null;
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.mode = "silent";
  }

  pause(): void {
    this.el?.pause();
    if (this.el) this.label = `Paused · historic Apollo PSE audio ×${this.speedup}`;
  }

  async resume(): Promise<void> {
    if (!this.el) return;
    try {
      await this.el.play();
      this.mode = "file";
      this.label = `Historic Apollo PSE audio ×${this.speedup} (real recording, time-compressed)`;
    } catch {
      this.mode = "file";
      this.label = `Historic audio ready ×${this.speedup} — press Play to hear the recording`;
    }
  }

  get paused(): boolean {
    return Boolean(this.el && this.el.paused && !this.el.ended && this.el.currentTime > 0);
  }

  get currentTime(): number {
    return this.el?.currentTime ?? 0;
  }

  get duration(): number {
    const d = this.el?.duration;
    return d && Number.isFinite(d) ? d : 0;
  }

  get playing(): boolean {
    return Boolean(this.el && !this.el.paused && !this.el.ended);
  }

  async play(opts: { opus?: string; mp3?: string; speedup: number }): Promise<void> {
    this.stop();
    this.speedup = opts.speedup;
    const url = await this.firstAvailable(opts.opus, opts.mp3);
    if (!url) {
      this.mode = "silent";
      this.label = "Historic audio file missing — waveform continues without sound";
      return;
    }
    const audio = new Audio(url);
    audio.preload = "auto";
    this.el = audio;
    try {
      await audio.play();
      this.mode = "file";
      this.label = `Historic Apollo PSE audio ×${opts.speedup} (real recording, time-compressed)`;
    } catch {
      this.mode = "file";
      this.label = `Historic audio ready ×${opts.speedup} — press Play to hear the recording`;
    }
  }

  private async firstAvailable(opus?: string, mp3?: string): Promise<string | null> {
    for (const path of [opus, mp3]) {
      if (!path) continue;
      try {
        const res = await fetch(dataUrl(path));
        if (!res.ok) continue;
        const blob = await res.blob();
        if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = URL.createObjectURL(blob);
        return this.objectUrl;
      } catch {
        /* try the next container */
      }
    }
    return null;
  }
}
