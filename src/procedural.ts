import * as THREE from "three";

function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

/** Crisp fallback albedo if LROC maps are missing. Maria and a few named craters. */
export function makeProceduralAlbedo(width = 1024, height = 512): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const img = ctx.createImageData(width, height);
  const maria = [
    { lon: -18, lat: 33, r: 18 },
    { lon: 31, lat: 26, r: 12 },
    { lon: 59, lat: 17, r: 9 },
    { lon: 17, lat: -16, r: 8 },
    { lon: -57, lat: 18, r: 10 },
    { lon: 51, lat: -8, r: 8 },
  ];
  for (let y = 0; y < height; y++) {
    const lat = 90 - ((y + 0.5) / height) * 180;
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width) * 360 - 180;
      let mare = 0;
      for (const m of maria) {
        const dlon = ((lon - m.lon + 540) % 360) - 180;
        const d = Math.hypot(dlon * Math.cos((lat * Math.PI) / 180), lat - m.lat);
        mare = Math.max(mare, Math.max(0, 1 - d / m.r));
      }
      const n = hash(x * 12.2 + y * 7.7) * 0.08;
      const highland = 0.72 + n;
      const basalt = 0.28 + n * 0.4;
      const v = highland * (1 - mare) + basalt * mare;
      const i = (y * width + x) * 4;
      img.data[i] = Math.round(210 * v);
      img.data[i + 1] = Math.round(206 * v);
      img.data[i + 2] = Math.round(198 * v);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // crater rims
  ctx.globalCompositeOperation = "lighter";
  for (let k = 0; k < 180; k++) {
    const x = hash(k * 3.1) * width;
    const y = hash(k * 5.7) * height;
    const r = 2 + hash(k * 9.2) * 10;
    ctx.beginPath();
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1.2;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function makeProceduralDisplacement(width = 1024, height = 512): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const img = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const n = 0.5 + (hash(x * 0.7 + y * 1.3) - 0.5) * 0.08;
      const i = (y * width + x) * 4;
      const g = Math.round(n * 255);
      img.data[i] = g;
      img.data[i + 1] = g;
      img.data[i + 2] = g;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function makeStarfield(count = 1800): THREE.Points {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 40 + Math.random() * 40;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xc9d4e8, size: 0.045, sizeAttenuation: true });
  return new THREE.Points(geo, mat);
}
