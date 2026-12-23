import type { TraceFile } from "./types";

export class SeismogramView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private traces: TraceFile[] = [];
  private progress = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Seismogram canvas unavailable");
    this.ctx = ctx;
  }

  setTraces(traces: TraceFile[]): void {
    this.traces = traces;
    this.progress = 0;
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
    this.draw();
  }

  draw(): void {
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
      ctx.font = `${Math.max(11, rowH * 0.18)}px ui-monospace, monospace`;
      ctx.fillText(`${trace.station}  ${trace.channel}  ×${trace.speedup}`, 10, y0 + 16);
    });
    const x = this.progress * w;
    ctx.strokeStyle = "#f0c36a";
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
}
