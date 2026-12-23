/** Client-side STFT helpers: Hann window, radix-2 FFT, spectrogram in dB. */

export interface StftResult {
  timesS: number[];
  freqsHz: number[];
  /** Row-major [time][freq] power in dB, peak-normalized so max is 0. */
  db: Float32Array;
  nTime: number;
  nFreq: number;
  sampleRateHz: number;
  nFft: number;
  hop: number;
}

export function hannWindow(n: number): Float64Array {
  const w = new Float64Array(n);
  if (n <= 1) {
    if (n === 1) w[0] = 1;
    return w;
  }
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return w;
}

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/** In-place iterative radix-2 Cooley–Tukey FFT. Length must be a power of two. */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n !== im.length || n === 0 || (n & (n - 1)) !== 0) {
    throw new Error("FFT length must be a power of two");
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j;
        const b = a + len / 2;
        const vr = re[b] * wr - im[b] * wi;
        const vi = re[b] * wi + im[b] * wr;
        const ur2 = re[a];
        const ui2 = im[a];
        re[a] = ur2 + vr;
        im[a] = ui2 + vi;
        re[b] = ur2 - vr;
        im[b] = ui2 - vi;
        const nwr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nwr;
      }
    }
  }
}

export function resampleUniform(
  tOffsetsS: number[],
  samples: number[],
  sampleRateHz: number,
): Float64Array {
  const nIn = Math.min(tOffsetsS.length, samples.length);
  if (nIn < 2) return new Float64Array(0);
  const t0 = tOffsetsS[0];
  const t1 = tOffsetsS[nIn - 1];
  const dt = 1 / sampleRateHz;
  const n = Math.max(2, Math.floor((t1 - t0) * sampleRateHz) + 1);
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i * dt;
    while (j < nIn - 2 && tOffsetsS[j + 1] < t) j++;
    const ta = tOffsetsS[j];
    const tb = tOffsetsS[Math.min(j + 1, nIn - 1)];
    const u = tb === ta ? 0 : (t - ta) / (tb - ta);
    const sa = samples[j];
    const sb = samples[Math.min(j + 1, nIn - 1)];
    out[i] = sa * (1 - u) + sb * u;
  }
  return out;
}

export function computeStft(
  samples: ArrayLike<number>,
  sampleRateHz: number,
  opts?: { nFft?: number; hop?: number; fMin?: number; fMax?: number },
): StftResult {
  const nFft = opts?.nFft ?? 256;
  const hop = opts?.hop ?? Math.max(1, nFft >> 2);
  const window = hannWindow(nFft);
  const n = samples.length;
  const nTime = n < nFft ? 0 : Math.floor((n - nFft) / hop) + 1;
  const nFreqFull = nFft / 2 + 1;
  const df = sampleRateHz / nFft;
  const fMin = opts?.fMin ?? 0;
  const fMax = opts?.fMax ?? sampleRateHz / 2;
  let i0 = 0;
  let i1 = nFreqFull - 1;
  while (i0 < nFreqFull && i0 * df < fMin) i0++;
  while (i1 > i0 && i1 * df > fMax) i1--;
  const nFreq = Math.max(1, i1 - i0 + 1);
  const freqsHz = Array.from({ length: nFreq }, (_, i) => (i0 + i) * df);
  const timesS = Array.from({ length: nTime }, (_, i) => (i * hop + nFft / 2) / sampleRateHz);
  const db = new Float32Array(Math.max(0, nTime * nFreq));
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  let maxDb = -Infinity;
  for (let t = 0; t < nTime; t++) {
    re.fill(0);
    im.fill(0);
    const start = t * hop;
    for (let i = 0; i < nFft; i++) {
      re[i] = (samples[start + i] ?? 0) * window[i];
    }
    fftRadix2(re, im);
    for (let f = 0; f < nFreq; f++) {
      const k = i0 + f;
      const mag2 = re[k] * re[k] + im[k] * im[k];
      const val = 10 * Math.log10(mag2 + 1e-20);
      db[t * nFreq + f] = val;
      if (val > maxDb) maxDb = val;
    }
  }
  if (Number.isFinite(maxDb)) {
    for (let i = 0; i < db.length; i++) db[i] -= maxDb;
  }
  return { timesS, freqsHz, db, nTime, nFreq, sampleRateHz, nFft, hop };
}

/** Matplotlib inferno-like ramp, t in 0..1. */
export function infernoRgb(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const stops: Array<[number, number, number, number]> = [
    [0.0, 0.001, 0.000, 0.014],
    [0.13, 0.122, 0.047, 0.282],
    [0.25, 0.316, 0.071, 0.485],
    [0.38, 0.522, 0.128, 0.506],
    [0.5, 0.716, 0.215, 0.475],
    [0.63, 0.865, 0.317, 0.226],
    [0.75, 0.954, 0.468, 0.100],
    [0.88, 0.988, 0.683, 0.072],
    [1.0, 0.988, 0.998, 0.645],
  ];
  let i = 0;
  while (i < stops.length - 2 && x > stops[i + 1][0]) i++;
  const a = stops[i];
  const b = stops[i + 1];
  const u = (x - a[0]) / Math.max(1e-9, b[0] - a[0]);
  return [
    Math.round(255 * (a[1] + (b[1] - a[1]) * u)),
    Math.round(255 * (a[2] + (b[2] - a[2]) * u)),
    Math.round(255 * (a[3] + (b[3] - a[3]) * u)),
  ];
}

export function dbToUnit(db: number, floorDb = -60): number {
  return Math.max(0, Math.min(1, (db - floorDb) / -floorDb));
}
