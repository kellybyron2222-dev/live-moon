import { dataUrl } from "../data";
import {
  RASTER_HEIGHT,
  RASTER_WIDTH,
  setTransectRasters,
  type RasterImage,
  type TransectRasters,
} from "./transect";

async function decodeImage(path: string, channels: 1 | 3 | 4): Promise<RasterImage> {
  const res = await fetch(dataUrl(path));
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas unavailable for raster decode");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (channels === 1) {
    const gray = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = image.data[p] ?? 0;
    return { width: canvas.width, height: canvas.height, data: gray, channels: 1 };
  }
  return {
    width: canvas.width || RASTER_WIDTH,
    height: canvas.height || RASTER_HEIGHT,
    data: image.data,
    channels: 4,
  };
}

let pending: Promise<TransectRasters> | null = null;

export async function loadTransectRasters(): Promise<TransectRasters> {
  if (pending) return pending;
  pending = (async () => {
    const [lola, bouguer, crust] = await Promise.all([
      decodeImage("textures/ldem_4_rg8.webp", 4),
      decodeImage("gravity/grail_bouguer_l600.webp", 4),
      decodeImage("gravity/grail_crust_thickness_m1_u8.png", 1),
    ]);
    const rasters = { lola, bouguer, crust };
    setTransectRasters(rasters);
    return rasters;
  })();
  try {
    return await pending;
  } catch (err) {
    pending = null;
    throw err;
  }
}
