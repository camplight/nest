import type { AgentCharacter } from "@nest/schemas";

// Custom agent colours are rendered by recolouring the lime art in the browser.
// Fur is the saturated, mid-to-light part of the picture; eyes, pupils and the
// dark circle fall outside it and keep their pixels.
const FUR_MIN_SATURATION = 0.25;
const FUR_MIN_LIGHTNESS = 0.15;
const REFERENCE_LIGHTNESS = 0.55;
const LIGHTNESS_GAIN = 0.9;

function hls(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255, gf = g / 255, bf = b / 255;
  const max = Math.max(rf, gf, bf), min = Math.min(rf, gf, bf);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, l, 0];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === rf ? ((gf - bf) / d + 6) % 6 : max === gf ? (bf - rf) / d + 2 : (rf - gf) / d + 4;
  return [h / 6, l, s];
}

const channel = (p: number, q: number, t: number) => {
  const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
  if (u < 1 / 6) return p + (q - p) * 6 * u;
  if (u < 1 / 2) return q;
  if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
  return p;
};

export function isFurPixel(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  return d > 0 && l > FUR_MIN_LIGHTNESS && d / (1 - Math.abs(2 * l - 1)) > FUR_MIN_SATURATION;
}

/** Recolours fur in place. `data` is RGBA; alpha and non-fur pixels are untouched. */
export function recolourPixels(data: Uint8ClampedArray, targetHex: string): void {
  const n = Number.parseInt(targetHex.slice(1), 16);
  const [th, tl, ts] = hls((n >> 16) & 255, (n >> 8) & 255, n & 255);
  const shift = (tl - REFERENCE_LIGHTNESS) * LIGHTNESS_GAIN;
  for (let i = 0; i < data.length; i += 4) {
    if (!isFurPixel(data[i], data[i + 1], data[i + 2])) continue;
    const l = hls(data[i], data[i + 1], data[i + 2])[1];
    const nl = Math.min(1, Math.max(0, l + shift));
    const q = nl < 0.5 ? nl * (1 + ts) : nl + ts - nl * ts;
    const p = 2 * nl - q;
    data[i] = Math.round(channel(p, q, th + 1 / 3) * 255);
    data[i + 1] = Math.round(channel(p, q, th) * 255);
    data[i + 2] = Math.round(channel(p, q, th - 1 / 3) * 255);
  }
}

type Loader = (src: string) => Promise<HTMLImageElement>;

const loadImage: Loader = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error(`Could not load ${src}`));
  image.src = src;
});

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the recoloured image"));
    reader.readAsDataURL(blob);
  });
}

async function paint(image: HTMLImageElement, hex: string): Promise<string> {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas context");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    recolourPixels(pixels.data, hex);
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png");
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas context");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    recolourPixels(pixels.data, hex);
    context.putImageData(pixels, 0, 0);
    return blobToDataUrl(await canvas.convertToBlob({ type: "image/png" }));
  }
  throw new Error("No canvas available");
}

const done = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

/** A finished recolour, if there is one already (no flash on remount). */
export const cachedRecolour = (character: AgentCharacter, hex: string): string | undefined =>
  done.get(`${character}:${hex}`);

/** One recolour per (character, colour), shared while in flight. Failures are not cached. */
export function recolouredAvatar(
  character: AgentCharacter,
  hex: string,
  load: Loader = loadImage,
  draw: (image: HTMLImageElement, hex: string) => Promise<string> = paint,
): Promise<string> {
  const key = `${character}:${hex}`;
  const ready = done.get(key);
  if (ready) return Promise.resolve(ready);
  const running = pending.get(key);
  if (running) return running;
  const job = (async () => {
    const image = await load(`${import.meta.env.BASE_URL}design/avatars/${character}-lime.png`);
    return draw(image, hex);
  })().then(
    (url) => { done.set(key, url); pending.delete(key); return url; },
    (error) => { pending.delete(key); throw error; },
  );
  pending.set(key, job);
  return job;
}
