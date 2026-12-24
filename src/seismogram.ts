import { predictArrivals } from "./geophysics/interior";
import { computeStft, dbToUnit, infernoRgb, type StftResult } from "./geophysics/stft";
import type { MoonEvent, Station, TraceFile } from "./types";

export type DockMode = "waveform" | "spectrogram" | "moveout";

export interface SpectrogramSource {
  samples: ArrayLike<number>;
  sampleRateHz: number;
  durationS: number;
  eventOffsetS: number;
  label: string;
  note: string;
}

export class SeismogramView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private traces: TraceFile[] = [];
  private progress = 0;
  private mode: DockMode = "waveform";
  private event: MoonEvent | null = null;
  private stations: Station[] = [];
  private spectrogram: StftResult | null = null;
  private spectrogramNote = "";
  private spectrogramImage: ImageData | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Seismogram canvas unavailable");
    this.ctx = ctx;
  }

  setMode(mode: DockMode): void {
    this.mode = mode;
    this.draw();
  }

  getMode(): DockMode {
    return this.mode;
  }

  setStations(stations: Station[]): void {
    this.stations = stations;
  }

  setEvent(event: MoonEvent | null): void {
    this.event = event;
  }

  setTraces(traces: TraceFile[]): void {
    this.traces = traces;
    this.progress = 0;
    this.spectrogram = null;
    this.spectrogramImage = null;
    this.draw();
  }

  setSpectrogramSource(source: SpectrogramSource | null): void {
    if (!source || source.samples.length < 32) {
      this.spectrogram = null;
      this.spectrogramImage = null;
      this.spectrogramNote = source?.note ?? "";
      this.draw();
      return;
    }
    const nyquist = source.sampleRateHz / 2;
    this.spectrogram = computeStft(source.samples, source.sampleRateHz, {
      nFft: 256,
      hop: 64,
      fMin: 0.1,
      fMax: Math.min(10, nyquist),
    });
    this.spectrogramNote = source.note;
    this.spectrogramImage = null;
    this.draw();
  }

  setProgress(progress: number): void {
    this.progress = Math.max(0, Math.min(1, progress));
    this.draw();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.spectrogramImage = null;
    this.draw();
  }

  renderExportCanvas(meta: {
    title: string;
    originUtc: string;
    stations: string;
    modeLabel: string;
  }): HTMLCanvasElement | null {
    const plot = document.createElement("canvas");
    plot.width = 1480;
    plot.height = this.mode === "waveform" ? 280 : 420;
    const prevCanvas = this.canvas;
    const prevCtx = this.ctx;
    const prevImage = this.spectrogramImage;
    const plotCtx = plot.getContext("2d");
    if (!plotCtx) return null;
    this.canvas = plot;
    this.ctx = plotCtx;
    this.spectrogramImage = null;
    plotCtx.setTransform(1, 0, 0, 1, 0, 0);
    try {
      this.draw();
    } finally {
      this.canvas = prevCanvas;
      this.ctx = prevCtx;
      this.spectrogramImage = prevImage;
      this.draw();
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1680;
    canvas.height = plot.height + 168;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#e7eef5";
    ctx.font = "600 30px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(meta.title, 40, 48);
    ctx.fillStyle = "#93a6b8";
    ctx.font = "18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(`${meta.modeLabel}  ·  Origin ${meta.originUtc}`, 40, 80);
    ctx.fillText(`Station(s): ${meta.stations}`, 40, 108);
    ctx.drawImage(plot, 40, 128);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#8aa0b5";
    ctx.font = "16px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("Historic Apollo PSE waveforms via EarthScope FDSN  ·  Live Moon Model", 40, canvas.height - 24);
    return canvas;
  }

  uniqueStationTraces(): TraceFile[] {
    const seen = new Set<string>();
    const out: TraceFile[] = [];
    for (const trace of this.traces) {
      if (seen.has(trace.station)) continue;
      seen.add(trace.station);
      out.push(trace);
    }
    return out;
  }

  draw(): void {
    if (this.mode === "spectrogram") this.drawSpectrogram();
    else if (this.mode === "moveout") this.drawMoveout();
    else this.drawWaveform();
  }

  private drawWaveform(): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, w, h);
    if (!this.traces.length) {
      ctx.fillStyle = "#8aa0b5";
      ctx.font = `${Math.max(12, h * 0.12)}px ui-monospace, monospace`;
      ctx.fillText("Select a recorded event to load the historic seismogram", 16, h * 0.55);
      return;
    }
    const rows = this.traces.length;
    const rowH = h / rows;
    this.traces.forEach((trace, row) => {
      const y0 = row * rowH;
      const duration = trace.durationS || trace.tOffsetsS[trace.tOffsetsS.length - 1] || 1;
      ctx.strokeStyle = "rgba(120, 170, 190, 0.18)";
      ctx.beginPath();
      ctx.moveTo(0, y0 + rowH / 2);
      ctx.lineTo(w, y0 + rowH / 2);
      ctx.stroke();

      const eventX = (trace.eventOffsetS / duration) * w;
      ctx.strokeStyle = "rgba(240, 195, 106, 0.45)";
      ctx.beginPath();
      ctx.moveTo(eventX, y0 + 2);
      ctx.lineTo(eventX, y0 + rowH - 2);
      ctx.stroke();

      const plot = (limit: number, color: string) => {
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < trace.samples.length; i++) {
          const t = trace.tOffsetsS[i] ?? 0;
          if (t > limit) break;
          const x = (t / duration) * w;
          const y = y0 + rowH / 2 - trace.samples[i] * rowH * 0.38;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, w / 900);
        ctx.stroke();
      };
      plot(duration, "rgba(125, 222, 200, 0.28)");
      plot(duration * Math.max(this.progress, 0), "#7ddec8");

      ctx.fillStyle = "#d5e4ef";
      const labelSize = Math.max(11, rowH * 0.18);
      ctx.font = `${labelSize}px ui-monospace, monospace`;
      ctx.fillText(`${trace.station}  ${trace.channel}  ×${trace.speedup}`, 10, y0 + labelSize + 4);
    });
    const x = this.progress * w;
    ctx.strokeStyle = "#f0c36a";
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  private drawSpectrogram(): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, w, h);
    if (!this.spectrogram || this.spectrogram.nTime < 1) {
      ctx.fillStyle = "#8aa0b5";
      ctx.font = `${Math.max(12, h * 0.1)}px ui-monospace, monospace`;
      ctx.fillText(this.spectrogramNote || "Select a recorded event to compute the STFT spectrogram", 16, h * 0.55);
      return;
    }
    const spec = this.spectrogram;
    const left = 46;
    const right = 54;
    const top = 18;
    const bottom = 22;
    const plotW = Math.max(8, w - left - right);
    const plotH = Math.max(8, h - top - bottom);
    if (!this.spectrogramImage || this.spectrogramImage.width !== spec.nTime || this.spectrogramImage.height !== spec.nFreq) {
      const img = ctx.createImageData(spec.nTime, spec.nFreq);
      for (let t = 0; t < spec.nTime; t++) {
        for (let f = 0; f < spec.nFreq; f++) {
          const db = spec.db[t * spec.nFreq + f] ?? -60;
          const [r, g, b] = infernoRgb(dbToUnit(db, -60));
          const y = spec.nFreq - 1 - f;
          const i = (y * spec.nTime + t) * 4;
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      this.spectrogramImage = img;
    }
    const off = document.createElement("canvas");
    off.width = spec.nTime;
    off.height = spec.nFreq;
    const offCtx = off.getContext("2d");
    if (offCtx) {
      offCtx.putImageData(this.spectrogramImage, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, left, top, plotW, plotH);
    }
    ctx.fillStyle = "#d5e4ef";
    ctx.font = `${Math.max(10, h * 0.07)}px ui-monospace, monospace`;
    const fMin = spec.freqsHz[0] ?? 0.1;
    const fMax = spec.freqsHz[spec.freqsHz.length - 1] ?? 10;
    ctx.fillText(`${fMax.toFixed(1)} Hz`, 4, top + 10);
    ctx.fillText(`${fMin.toFixed(1)} Hz`, 4, top + plotH);
    const tMaxMin = ((spec.timesS[spec.timesS.length - 1] ?? 0) / 60).toFixed(1);
    ctx.fillText("0 min", left, h - 6);
    ctx.fillText(`${tMaxMin} min`, left + plotW - 48, h - 6);
    for (let i = 0; i < 32; i++) {
      const [r, g, b] = infernoRgb(i / 31);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(w - right + 10, top + plotH - ((i + 1) * plotH) / 32, 12, plotH / 32 + 1);
    }
    ctx.fillStyle = "#d5e4ef";
    ctx.fillText("0 dB", w - right + 24, top + 10);
    ctx.fillText("-60", w - right + 24, top + plotH);
    const x = left + this.progress * plotW;
    ctx.strokeStyle = "#f0c36a";
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + plotH);
    ctx.stroke();
    ctx.fillStyle = "#93a6b8";
    ctx.fillText(this.spectrogramNote, left, 12);
  }

  private drawMoveout(): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, w, h);
    const traces = this.uniqueStationTraces();
    if (!this.event) {
      ctx.fillStyle = "#8aa0b5";
      ctx.font = `${Math.max(12, h * 0.1)}px ui-monospace, monospace`;
      ctx.fillText("Select an event to compare station moveout", 16, h * 0.55);
      return;
    }
    if (traces.length < 2) {
      ctx.fillStyle = "#f0c36a";
      ctx.font = `${Math.max(12, h * 0.1)}px ui-monospace, monospace`;
      ctx.fillText("1 station trace available for this event", 16, h * 0.5);
      ctx.fillStyle = "#8aa0b5";
      ctx.fillText("Pick a multi-station impact or moonquake (S12/S14/S15/S16) from the catalog.", 16, h * 0.68);
      return;
    }
    if (this.event.lat == null || this.event.lon == null) {
      ctx.fillStyle = "#8aa0b5";
      ctx.fillText("This event has no published epicenter, so Δ cannot be computed.", 16, h * 0.55);
      return;
    }
    const stations = new Map(this.stations.map((s) => [s.id, s]));
    const rows = traces
      .map((trace) => {
        const station = stations.get(trace.station);
        const pred = station
          ? predictArrivals(this.event!.lat!, this.event!.lon!, this.event!.depthKm, station.lat, station.lon)
          : null;
        return { trace, station, pred };
      })
      .sort((a, b) => (a.pred?.deltaDeg ?? 999) - (b.pred?.deltaDeg ?? 999));

    const tMin = Math.min(...rows.map((r) => -r.trace.eventOffsetS));
    const tMax = Math.max(...rows.map((r) => r.trace.durationS - r.trace.eventOffsetS));
    const span = Math.max(1, tMax - tMin);
    const left = 118;
    const rowH = h / rows.length;
    rows.forEach((row, i) => {
      const y0 = i * rowH;
      const mid = y0 + rowH / 2;
      ctx.strokeStyle = "rgba(120, 170, 190, 0.18)";
      ctx.beginPath();
      ctx.moveTo(left, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();
      const peak = Math.max(1e-6, ...row.trace.samples.map((v) => Math.abs(v)));
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < row.trace.samples.length; k++) {
        const t = (row.trace.tOffsetsS[k] ?? 0) - row.trace.eventOffsetS;
        const x = left + ((t - tMin) / span) * (w - left - 8);
        const y = mid - (row.trace.samples[k] / peak) * rowH * 0.36;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#7ddec8";
      ctx.lineWidth = Math.max(1, w / 1000);
      ctx.stroke();
      const mark = (timeS: number | null, color: string, label: string) => {
        if (timeS == null) return;
        const x = left + ((timeS - tMin) / span) * (w - left - 8);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y0 + 3);
        ctx.lineTo(x, y0 + rowH - 3);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = `${Math.max(10, rowH * 0.16)}px ui-monospace, monospace`;
        ctx.fillText(label, x + 3, y0 + 12);
      };
      mark(row.pred?.pTimeS ?? null, "#4de2ff", "P");
      mark(row.pred?.sTimeS ?? null, "#f0b429", "S");
      ctx.fillStyle = "#d5e4ef";
      ctx.font = `${Math.max(10, rowH * 0.18)}px ui-monospace, monospace`;
      const delta = row.pred ? `${row.pred.deltaDeg.toFixed(1)}° · ${row.pred.deltaKm.toFixed(0)} km` : "Δ n/a";
      ctx.fillText(`${row.trace.station}  ${delta}`, 8, y0 + 14);
    });
    const originX = left + ((0 - tMin) / span) * (w - left - 8);
    ctx.strokeStyle = "rgba(240, 195, 106, 0.55)";
    ctx.beginPath();
    ctx.moveTo(originX, 0);
    ctx.lineTo(originX, h);
    ctx.stroke();
    const playT = this.progress * (this.traces[0]?.durationS ?? 1) - (this.traces[0]?.eventOffsetS ?? 0);
    const playX = left + ((playT - tMin) / span) * (w - left - 8);
    ctx.strokeStyle = "#f0c36a";
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, h);
    ctx.stroke();
    ctx.fillStyle = "#93a6b8";
    ctx.font = `${Math.max(10, h * 0.06)}px ui-monospace, monospace`;
    ctx.fillText("Aligned on origin UTC · predicted P/S from Weber/Garcia reference model", left, h - 6);
  }
}
