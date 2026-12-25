import { formatLat, formatLon } from "../coords";
import { masconPeak, type LatLon, type TransectSample } from "../geophysics/transect";

export interface TransectHover {
  index: number;
  sample: TransectSample;
}

export interface TransectExportMeta {
  title: string;
  start: LatLon;
  end: LatLon;
}

export class TransectPanel {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hoverEl: HTMLElement;
  private titleEl: HTMLElement;
  private noteEl: HTMLElement;
  private samples: TransectSample[] = [];
  private hoverIndex: number | null = null;
  private onHover: ((hover: TransectHover | null) => void) | null = null;
  private collapsed = false;
  private exportMeta: TransectExportMeta | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.canvas = root.querySelector("#transect-chart") as HTMLCanvasElement;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Transect chart canvas unavailable");
    this.ctx = ctx;
    this.hoverEl = root.querySelector("#transect-hover") as HTMLElement;
    this.titleEl = root.querySelector("#transect-title") as HTMLElement;
    this.noteEl = root.querySelector("#transect-note") as HTMLElement;
    this.canvas.addEventListener("pointermove", (ev) => this.handlePointer(ev));
    this.canvas.addEventListener("pointerdown", (ev) => this.handlePointer(ev));
    this.canvas.addEventListener("pointerleave", () => this.setHover(null));
  }

  setHoverHandler(handler: (hover: TransectHover | null) => void): void {
    this.onHover = handler;
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.root.classList.toggle("collapsed", collapsed);
    this.root.hidden = false;
    if (!collapsed) this.resize();
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }

  setProfile(title: string, samples: TransectSample[], note: string, meta?: TransectExportMeta): void {
    this.samples = samples;
    this.titleEl.textContent = title;
    this.noteEl.textContent = note;
    this.exportMeta = meta ?? null;
    this.hoverIndex = null;
    this.root.hidden = false;
    this.collapsed = false;
    this.root.classList.remove("collapsed");
    this.resize();
  }

  clear(): void {
    this.samples = [];
    this.hoverIndex = null;
    this.exportMeta = null;
    this.root.hidden = true;
    this.hoverEl.textContent = "Hover the profile to read distance, lat/lon, elevation, Bouguer, and Moho depth.";
  }

  hasSamples(): boolean {
    return this.samples.length >= 2;
  }

  resize(): void {
    if (this.root.hidden || this.collapsed) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.draw();
  }

  renderExportCanvas(): HTMLCanvasElement | null {
    if (this.samples.length < 2) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 980;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const title = this.exportMeta?.title ?? this.titleEl.textContent ?? "Geophysical Profile";
    ctx.fillStyle = "#e7eef5";
    ctx.font = "600 32px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(title, 48, 52);
    ctx.fillStyle = "#93a6b8";
    ctx.font = "18px ui-monospace, SFMono-Regular, Menlo, monospace";
    const start = this.exportMeta?.start ?? this.samples[0];
    const end = this.exportMeta?.end ?? this.samples[this.samples.length - 1];
    ctx.fillText(
      `A ${formatLat(start.lat)} ${formatLon(start.lon)}   →   B ${formatLat(end.lat)} ${formatLon(end.lon)}`,
      48,
      84,
    );

    this.paintChart(ctx, 36, 108, canvas.width - 88, canvas.height - 188, false);

    ctx.fillStyle = "#8aa0b5";
    ctx.font = "16px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(
      "NASA LRO LOLA LDEM_4 · GRAIL Bouguer L600 · Wieczorek Model 1 crust / Moho  ·  Live Moon Model",
      48,
      canvas.height - 28,
    );
    return canvas;
  }

  private handlePointer(ev: PointerEvent): void {
    if (!this.samples.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const u = (ev.clientX - rect.left) / Math.max(1, rect.width);
    const index = Math.max(0, Math.min(this.samples.length - 1, Math.round(u * (this.samples.length - 1))));
    this.setHover(index);
  }

  private setHover(index: number | null): void {
    this.hoverIndex = index;
    if (index == null || !this.samples[index]) {
      this.hoverEl.textContent = "Hover the profile to read distance, lat/lon, elevation, Bouguer, and Moho depth.";
      this.onHover?.(null);
      this.draw();
      return;
    }
    const sample = this.samples[index];
    this.hoverEl.textContent =
      `${sample.distanceKm.toFixed(0)} km · ${formatLat(sample.lat)} ${formatLon(sample.lon)} · ` +
      `elev ${sample.elevationKm.toFixed(2)} km · Bouguer ${sample.bouguerMgal.toFixed(0)} mGal · ` +
      `Moho ${sample.mohoDepthKm.toFixed(1)} km`;
    this.onHover?.({ index, sample });
    this.draw();
  }

  private draw(): void {
    this.paintChart(this.ctx, 0, 0, this.canvas.width, this.canvas.height, true);
  }

  private paintChart(
    ctx: CanvasRenderingContext2D,
    originX: number,
    originY: number,
    w: number,
    h: number,
    showHover: boolean,
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.rect(originX, originY, w, h);
    ctx.clip();
    ctx.translate(originX, originY);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#070b10";
    ctx.fillRect(0, 0, w, h);
    if (this.samples.length < 2) {
      ctx.fillStyle = "#8aa0b5";
      ctx.font = `${Math.max(12, h * 0.08)}px ui-monospace, monospace`;
      ctx.fillText("Select a preset or draw a transect", 16, h * 0.55);
      ctx.restore();
      return;
    }

    const padL = Math.max(46, w * 0.08);
    const padR = Math.max(18, w * 0.028);
    const padT = Math.max(22, h * 0.09);
    const gap = Math.max(28, h * 0.078);
    const plotW = w - padL - padR;
    const distMax = this.samples[this.samples.length - 1].distanceKm || 1;
    const elev = this.samples.map((s) => s.elevationKm);
    const moho = this.samples.map((s) => s.elevationKm - s.crustKm);
    const zMax = Math.max(...elev) + 2;
    const zMin = Math.min(...moho) - 8;
    const exportPlotW = 1600 - 88 - Math.max(46, (1600 - 88) * 0.08) - Math.max(18, (1600 - 88) * 0.028);
    const exportH = 980 - 188;
    const exportPadT = Math.max(22, exportH * 0.09);
    const exportGap = Math.max(28, exportH * 0.078);
    const exportPadB = Math.max(22, exportH * 0.055);
    const exportTopH = (exportH - exportPadT - exportPadB - exportGap) * 0.42;
    const exportBotH = exportH - (exportPadT + exportTopH + exportGap) - exportPadB;
    const exaggeration = verticalExaggeration(distMax, zMax - zMin, exportPlotW, exportBotH);
    const crustTitle = `Topography + crust / Moho (km) · VE ×${exaggeration.toFixed(1)}`;
    const titleFontPx = Math.max(11, h * 0.038);
    const legendFontPx = Math.max(10, h * 0.032);
    ctx.font = `${titleFontPx}px ui-monospace, monospace`;
    const titleW = ctx.measureText(crustTitle).width;
    ctx.font = `${legendFontPx}px ui-monospace, monospace`;
    const legendItemGap = Math.max(10, legendFontPx * 0.85);
    const crustLabelW = ctx.measureText("crust").width;
    const mohoLabelW = ctx.measureText("Moho").width;
    const mantleLabelW = ctx.measureText("upper mantle").width;
    const legendW = crustLabelW + legendItemGap + mohoLabelW + legendItemGap + mantleLabelW;
    const legendSameRow = titleW + 14 + legendW <= plotW;
    const basePadB = Math.max(22, h * 0.055);
    const padB = legendSameRow ? basePadB : basePadB + Math.max(16, legendFontPx + 6);
    const topH = (h - padT - padB - gap) * 0.42;
    const botY = padT + topH + gap;
    const botH = h - botY - padB;

    const bouguer = this.samples.map((s) => s.bouguerMgal);
    const bMin = Math.min(-50, ...bouguer);
    const bMax = Math.max(50, ...bouguer);
    const bouguerTitle = "GRAIL Bouguer (mGal)";
    this.drawFrame(ctx, h, padL, padT, plotW, topH, bouguerTitle, `${bMax.toFixed(0)}`, `${bMin.toFixed(0)}`);
    const yB = (v: number) => padT + ((bMax - v) / Math.max(1e-6, bMax - bMin)) * topH;
    ctx.strokeStyle = "rgba(246,245,245,0.45)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yB(0));
    ctx.lineTo(padL + plotW, yB(0));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#c9d7e4";
    ctx.font = `${Math.max(10, h * 0.035)}px ui-monospace, monospace`;
    ctx.fillText("0", padL - 16, yB(0) + 3);

    ctx.beginPath();
    this.samples.forEach((sample, i) => {
      const x = padL + (sample.distanceKm / distMax) * plotW;
      const y = yB(sample.bouguerMgal);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#f0c36a";
    ctx.lineWidth = Math.max(1.4, w / 700);
    ctx.stroke();

    const peak = masconPeak(this.samples);
    if (peak) {
      const x = padL + (peak.distanceKm / distMax) * plotW;
      const y = yB(peak.bouguerMgal);
      ctx.fillStyle = "#ff8d6a";
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      const peakLabel = `Peak ${peak.bouguerMgal.toFixed(0)} mGal`;
      const titleFont = `${Math.max(11, h * 0.038)}px ui-monospace, monospace`;
      ctx.font = titleFont;
      const titleW = ctx.measureText(bouguerTitle).width;
      const peakW = ctx.measureText(peakLabel).width;
      const titleY = Math.max(11, padT - 8);
      ctx.fillStyle = "#ffd7c8";
      if (padL + titleW + 10 + peakW <= padL + plotW) {
        ctx.fillText(peakLabel, padL + plotW - peakW, titleY);
      } else {
        ctx.font = `${Math.max(10, h * 0.035)}px ui-monospace, monospace`;
        const fallbackW = ctx.measureText(peakLabel).width;
        const peakX = Math.min(Math.max(padL + 4, x + 6), padL + plotW - fallbackW - 4);
        ctx.fillText(peakLabel, peakX, Math.min(y + 14, padT + topH - 4));
      }
    }

    this.drawFrame(
      ctx,
      h,
      padL,
      botY,
      plotW,
      botH,
      crustTitle,
      `${zMax.toFixed(0)}`,
      `${zMin.toFixed(0)}`,
    );
    const yZ = (v: number) => botY + ((zMax - v) / Math.max(1e-6, zMax - zMin)) * botH;

    ctx.beginPath();
    this.samples.forEach((sample, i) => {
      const x = padL + (sample.distanceKm / distMax) * plotW;
      const y = yZ(sample.elevationKm);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = this.samples.length - 1; i >= 0; i--) {
      const sample = this.samples[i];
      const x = padL + (sample.distanceKm / distMax) * plotW;
      ctx.lineTo(x, yZ(sample.elevationKm - sample.crustKm));
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(196, 165, 116, 0.55)";
    ctx.fill();

    ctx.beginPath();
    this.samples.forEach((sample, i) => {
      const x = padL + (sample.distanceKm / distMax) * plotW;
      const y = yZ(sample.elevationKm - sample.crustKm);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(padL + plotW, botY + botH);
    ctx.lineTo(padL, botY + botH);
    ctx.closePath();
    ctx.fillStyle = "rgba(90, 62, 48, 0.72)";
    ctx.fill();

    ctx.beginPath();
    this.samples.forEach((sample, i) => {
      const x = padL + (sample.distanceKm / distMax) * plotW;
      const y = yZ(sample.elevationKm);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#d7e7f2";
    ctx.lineWidth = Math.max(1.3, w / 800);
    ctx.stroke();

    ctx.beginPath();
    this.samples.forEach((sample, i) => {
      const x = padL + (sample.distanceKm / distMax) * plotW;
      const y = yZ(sample.elevationKm - sample.crustKm);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#7ddec8";
    ctx.stroke();

    ctx.font = `${legendFontPx}px ui-monospace, monospace`;
    const titleY = Math.max(11, botY - Math.max(16, h * 0.034));
    const legendY = legendSameRow ? titleY : botY + botH + Math.max(12, legendFontPx + 2);
    const legendX = legendSameRow ? padL + plotW - legendW : padL;
    ctx.fillStyle = "#c4a574";
    ctx.fillText("crust", legendX, legendY);
    ctx.fillStyle = "#7ddec8";
    ctx.fillText("Moho", legendX + crustLabelW + legendItemGap, legendY);
    ctx.fillStyle = "#c9a08a";
    ctx.fillText("upper mantle", legendX + crustLabelW + legendItemGap + mohoLabelW + legendItemGap, legendY);

    ctx.fillStyle = "#8aa0b5";
    ctx.fillText("0 km", padL, h - 6);
    const endLabel = `${distMax.toFixed(0)} km`;
    const endLabelW = ctx.measureText(endLabel).width;
    ctx.fillText(endLabel, Math.max(padL, padL + plotW - endLabelW), h - 6);

    if (showHover && this.hoverIndex != null) {
      const sample = this.samples[this.hoverIndex];
      const x = padL + (sample.distanceKm / distMax) * plotW;
      ctx.strokeStyle = "rgba(125, 222, 200, 0.9)";
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, botY + botH);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFrame(
    ctx: CanvasRenderingContext2D,
    chartH: number,
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    top: string,
    bottom: string,
  ): void {
    ctx.strokeStyle = "rgba(164,196,214,0.28)";
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "#d5e4ef";
    ctx.font = `${Math.max(11, chartH * 0.038)}px ui-monospace, monospace`;
    const titleLift = title.startsWith("Topography") ? Math.max(16, chartH * 0.034) : 8;
    ctx.fillText(title, x, Math.max(11, y - titleLift));
    ctx.fillStyle = "#8aa0b5";
    ctx.fillText(top, 6, y + 10);
    ctx.fillText(bottom, 6, y + h);
  }
}

function verticalExaggeration(lengthKm: number, verticalKm: number, plotW: number, plotH: number): number {
  const horiz = plotW / Math.max(lengthKm, 1);
  const vert = plotH / Math.max(verticalKm, 1);
  return vert / Math.max(horiz, 1e-9);
}
