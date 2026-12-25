import { catalogArrival } from "./geophysics/arrivals";
import { epicentralDistance, predictArrivals } from "./geophysics/interior";
import { computeStft, dbToUnit, infernoRgb, type StftResult } from "./geophysics/stft";
import { maxCurveTimeS, travelTimeAtDelta, travelTimeCurve, type TravelTimeCurve } from "./geophysics/travelTime";
import { staggerLabelOffsets, travelDeltaMax } from "./ui/travelPlot";
import type { MoonEvent, Station, TraceFile } from "./types";

export type DockMode = "waveform" | "spectrogram" | "moveout" | "traveltime";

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
  private showPredictedArrivals = true;
  private hoverStation: string | null = null;
  private travelFull180 = false;
  private pCurve: TravelTimeCurve | null = null;
  private sCurve: TravelTimeCurve | null = null;
  private travelMarkers: Array<{
    station: string;
    deltaDeg: number;
    pTheo: number | null;
    sTheo: number | null;
    pObs: number | null;
    sObs: number | null;
    source: string;
  }> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Seismogram canvas unavailable");
    this.ctx = ctx;
    canvas.addEventListener("pointermove", (ev) => this.handleTravelHover(ev));
    canvas.addEventListener("pointerleave", () => {
      if (!this.hoverStation) return;
      this.hoverStation = null;
      if (this.mode === "traveltime") this.draw();
    });
  }

  setPredictedArrivalsVisible(on: boolean): void {
    this.showPredictedArrivals = on;
    this.draw();
  }

  predictedArrivalsVisible(): boolean {
    return this.showPredictedArrivals;
  }

  setTravelFull180(on: boolean): void {
    this.travelFull180 = on;
    this.draw();
  }

  travelFull180Visible(): boolean {
    return this.travelFull180;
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
    this.pCurve = null;
    this.sCurve = null;
    this.hoverStation = null;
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
    if (rect.width < 2 || rect.height < 2) return;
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
    plot.width = this.mode === "waveform" ? 1480 : Math.max(640, this.canvas.width);
    plot.height = this.mode === "waveform" ? 280 : Math.max(168, this.canvas.height);
    plot.setAttribute("aria-hidden", "true");
    plot.style.cssText = `position:fixed;left:-10000px;top:0;width:${plot.width}px;height:${plot.height}px;pointer-events:none;`;
    document.body.appendChild(plot);
    const prevCanvas = this.canvas;
    const prevCtx = this.ctx;
    const prevImage = this.spectrogramImage;
    const plotCtx = plot.getContext("2d");
    if (!plotCtx) {
      plot.remove();
      return null;
    }
    this.canvas = plot;
    this.ctx = plotCtx;
    this.spectrogramImage = null;
    plotCtx.setTransform(1, 0, 0, 1, 0, 0);
    plotCtx.direction = "ltr";
    plotCtx.textAlign = "left";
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
    canvas.height = Math.round((plot.height / plot.width) * 1600) + 168;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      plot.remove();
      return null;
    }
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
    ctx.drawImage(plot, 40, 128, 1600, Math.round((plot.height / plot.width) * 1600));
    plot.remove();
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
    else if (this.mode === "traveltime") this.drawTravelTime();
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

      if (this.showPredictedArrivals && this.event?.lat != null && this.event.lon != null) {
        const station = this.stations.find((item) => item.id === trace.station);
        if (station) {
          const pred = predictArrivals(this.event.lat, this.event.lon, this.event.depthKm, station.lat, station.lon);
          const mark = (timeS: number | null, color: string, label: string) => {
            if (timeS == null) return;
            const x = ((trace.eventOffsetS + timeS) / duration) * w;
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(1, w / 1100);
            ctx.beginPath();
            ctx.moveTo(x, y0 + 2);
            ctx.lineTo(x, y0 + rowH - 2);
            ctx.stroke();
            ctx.fillStyle = color;
            ctx.font = `${Math.max(10, rowH * 0.16)}px ui-monospace, monospace`;
            const pad = 8;
            const labelW = ctx.measureText(label).width;
            let labelX = x + 6;
            if (labelX < pad) labelX = pad;
            if (labelX + labelW > w - pad) labelX = Math.max(pad, w - pad - labelW);
            ctx.fillText(label, labelX, y0 + rowH - 6);
          };
          mark(pred.pTimeS, "#4de2ff", "P");
          mark(pred.sTimeS, "#f0b429", "S");
        }
      }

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
    ctx.direction = "ltr";
    ctx.textAlign = "left";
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
    const top = Math.max(22, Math.round(h * 0.12));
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
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.direction = "ltr";
    ctx.textAlign = "left";
    ctx.fillText(this.spectrogramNote, left, Math.max(12, Math.round(h * 0.07)));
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

  private ensureTravelCurves(): void {
    const depth = this.event?.depthKm ?? 0;
    if (this.pCurve && this.pCurve.depthKm === depth && this.sCurve) return;
    this.pCurve = travelTimeCurve("P", depth, 0.25);
    this.sCurve = travelTimeCurve("S", depth, 0.25);
  }

  private rebuildTravelMarkers(): void {
    this.travelMarkers = [];
    if (!this.event || this.event.lat == null || this.event.lon == null) return;
    const stations = new Map(this.stations.map((s) => [s.id, s]));
    const seen = new Set<string>();
    for (const trace of this.uniqueStationTraces()) {
      if (seen.has(trace.station)) continue;
      seen.add(trace.station);
      const station = stations.get(trace.station);
      if (!station) continue;
      const { deg } = epicentralDistance(this.event.lat, this.event.lon, station.lat, station.lon);
      const depth = this.event.depthKm ?? 0;
      const catalog = catalogArrival(this.event.id, trace.station);
      this.travelMarkers.push({
        station: trace.station,
        deltaDeg: deg,
        pTheo: travelTimeAtDelta(deg, "P", depth),
        sTheo: travelTimeAtDelta(deg, "S", depth),
        pObs: catalog?.pS ?? null,
        sObs: catalog?.sS ?? null,
        source: catalog?.source ?? "No catalog pick for this station",
      });
    }
  }

  private travelPlotBox(): { left: number; top: number; plotW: number; plotH: number; tMax: number; deltaMax: number } {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const left = 52;
    const right = 16;
    const top = 22;
    const bottom = 36;
    this.ensureTravelCurves();
    this.rebuildTravelMarkers();
    const deltaMax = travelDeltaMax(
      this.travelMarkers.map((marker) => marker.deltaDeg),
      this.travelFull180,
    );
    const visibleTimes: number[] = [];
    for (const curve of [this.pCurve!, this.sCurve!]) {
      for (const sample of curve.samples) {
        if (sample.timeS != null && sample.deltaDeg <= deltaMax) visibleTimes.push(sample.timeS);
      }
    }
    const tMax = Math.max(60, (visibleTimes.length ? Math.max(...visibleTimes) : maxCurveTimeS([this.pCurve!, this.sCurve!])) * 1.08);
    return {
      left,
      top,
      plotW: Math.max(8, w - left - right),
      plotH: Math.max(8, h - top - bottom),
      tMax,
      deltaMax,
    };
  }

  private handleTravelHover(ev: PointerEvent): void {
    if (this.mode !== "traveltime") return;
    this.rebuildTravelMarkers();
    const rect = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / Math.max(1, rect.width);
    const x = (ev.clientX - rect.left) * dpr;
    const y = (ev.clientY - rect.top) * dpr;
    const box = this.travelPlotBox();
    let best: string | null = null;
    let bestD = 18 * dpr;
    for (const marker of this.travelMarkers) {
      const mx = box.left + (marker.deltaDeg / box.deltaMax) * box.plotW;
      const times = [marker.pTheo, marker.sTheo, marker.pObs, marker.sObs].filter((v): v is number => v != null);
      for (const t of times) {
        const my = box.top + (1 - t / box.tMax) * box.plotH;
        const d = Math.hypot(mx - x, my - y);
        if (d < bestD) {
          bestD = d;
          best = marker.station;
        }
      }
    }
    if (best !== this.hoverStation) {
      this.hoverStation = best;
      this.draw();
    }
  }

  private drawTravelTime(): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, w, h);
    this.ensureTravelCurves();
    this.rebuildTravelMarkers();
    const box = this.travelPlotBox();
    ctx.strokeStyle = "rgba(164,196,214,0.28)";
    ctx.strokeRect(box.left, box.top, box.plotW, box.plotH);
    ctx.fillStyle = "#93a6b8";
    ctx.font = `${Math.max(10, h * 0.055)}px ui-monospace, monospace`;
    ctx.fillText(`T–Δ  Weber/Garcia Tau-p  ·  0–${box.deltaMax.toFixed(0)}°`, box.left, 14);
    ctx.fillText("0°", box.left, h - 8);
    ctx.fillText(`${box.deltaMax.toFixed(0)}°`, box.left + box.plotW - 36, h - 8);
    ctx.fillText(`${box.tMax.toFixed(0)} s`, 6, box.top + 10);
    ctx.fillText("0 s", 6, box.top + box.plotH);

    const drawCurve = (curve: TravelTimeCurve, color: string) => {
      ctx.beginPath();
      let started = false;
      for (const sample of curve.samples) {
        if (sample.timeS == null) {
          started = false;
          continue;
        }
        if (sample.deltaDeg > box.deltaMax + 0.01) {
          started = false;
          continue;
        }
        const x = box.left + (sample.deltaDeg / box.deltaMax) * box.plotW;
        const y = box.top + (1 - sample.timeS / box.tMax) * box.plotH;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.4, w / 900);
      ctx.stroke();
    };
    drawCurve(this.pCurve!, "#4de2ff");
    drawCurve(this.sCurve!, "#f0b429");
    ctx.fillStyle = "#4de2ff";
    ctx.fillText("P", box.left + 8, box.top + 14);
    ctx.fillStyle = "#f0b429";
    ctx.fillText("S", box.left + 24, box.top + 14);

    if (!this.event) {
      ctx.fillStyle = "#8aa0b5";
      ctx.fillText("Select an event to overlay Apollo station Δ and catalog arrivals", box.left + 48, box.top + 14);
      return;
    }

    const labelTiers = staggerLabelOffsets(
      this.travelMarkers.map((marker) => box.left + (marker.deltaDeg / box.deltaMax) * box.plotW),
    );
    this.travelMarkers.forEach((marker, index) => {
      const x = box.left + (marker.deltaDeg / box.deltaMax) * box.plotW;
      const plotMark = (timeS: number | null, color: string, filled: boolean) => {
        if (timeS == null) return;
        const y = box.top + (1 - timeS / box.tMax) * box.plotH;
        ctx.beginPath();
        ctx.arc(x, y, filled ? 4.2 : 3.4, 0, Math.PI * 2);
        if (filled) {
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      };
      plotMark(marker.pTheo, "#4de2ff", true);
      plotMark(marker.sTheo, "#f0b429", true);
      plotMark(marker.pObs, "#e9fff8", false);
      plotMark(marker.sObs, "#ffd7c8", false);
      ctx.fillStyle = "#d5e4ef";
      ctx.font = `${Math.max(10, h * 0.06)}px ui-monospace, monospace`;
      ctx.fillText(marker.station, x + 5, box.top + box.plotH - 6 - labelTiers[index] * 12);
    });

    const hover = this.travelMarkers.find((marker) => marker.station === this.hoverStation);
    if (hover) {
      const residual = (obs: number | null, theo: number | null) =>
        obs != null && theo != null ? `${(obs - theo).toFixed(1)} s` : "n/a";
      const lines = [
        `${hover.station}  Δ ${hover.deltaDeg.toFixed(2)}°`,
        `Theo P ${hover.pTheo?.toFixed(1) ?? "n/a"} s   S ${hover.sTheo?.toFixed(1) ?? "n/a"} s`,
        `Catalog P ${hover.pObs?.toFixed(1) ?? "n/a"} s   S ${hover.sObs?.toFixed(1) ?? "n/a"} s`,
        `Residual P ${residual(hover.pObs, hover.pTheo)}   S ${residual(hover.sObs, hover.sTheo)}`,
        hover.source,
      ];
      const boxW = Math.min(w - 16, 420);
      const boxH = 18 * lines.length + 10;
      ctx.fillStyle = "rgba(8,12,18,0.92)";
      ctx.fillRect(w - boxW - 10, 8, boxW, boxH);
      ctx.strokeStyle = "rgba(164,196,214,0.35)";
      ctx.strokeRect(w - boxW - 10, 8, boxW, boxH);
      ctx.fillStyle = "#e7eef5";
      ctx.font = `${Math.max(10, h * 0.055)}px ui-monospace, monospace`;
      lines.forEach((line, i) => ctx.fillText(line, w - boxW - 2, 24 + i * 16));
    } else {
      ctx.fillStyle = "#8aa0b5";
      ctx.fillText("Filled = Tau-p prediction · open = Nakamura catalog pick · hover a station", box.left + 48, box.top + 14);
    }
  }
}
