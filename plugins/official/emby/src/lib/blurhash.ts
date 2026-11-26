/**
 * Zero-dependency BlurHash decoder producing RGBA pixels and cached data URLs
 * for progressive artwork placeholders.
 */

const DIGIT_CHARS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

const DIGIT_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < DIGIT_CHARS.length; i++) {
  DIGIT_LOOKUP[DIGIT_CHARS.charCodeAt(i)] = i;
}

function decode83(str: string, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    const code = str.charCodeAt(i);
    const digit = code < 128 ? DIGIT_LOOKUP[code] : -1;
    if (digit < 0) return -1;
    value = value * 83 + digit;
  }
  return value;
}

function srgbToLinear(value: number): number {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  const v = Math.max(0, Math.min(1, value));
  if (v <= 0.0031308) return Math.round(v * 12.92 * 255 + 0.5);
  return Math.round((1.055 * v ** (1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(val: number, exp: number): number {
  return Math.sign(val) * Math.abs(val) ** exp;
}

function decodeDC(value: number): [number, number, number] {
  const r = value >> 16;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

function decodeAC(value: number, maxValue: number): [number, number, number] {
  const quantR = Math.floor(value / (19 * 19));
  const quantG = Math.floor(value / 19) % 19;
  const quantB = value % 19;
  return [
    signPow((quantR - 9) / 9, 2.0) * maxValue,
    signPow((quantG - 9) / 9, 2.0) * maxValue,
    signPow((quantB - 9) / 9, 2.0) * maxValue,
  ];
}

export function isValidBlurHash(hash: string | undefined | null): hash is string {
  if (!hash || hash.length < 6) return false;
  const sizeFlag = decode83(hash, 0, 1);
  if (sizeFlag < 0) return false;
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  return hash.length === 4 + 2 * numX * numY;
}

export function decodeBlurHash(
  hash: string,
  width: number,
  height: number,
  punch = 1,
): Uint8ClampedArray | null {
  if (!isValidBlurHash(hash) || width <= 0 || height <= 0) return null;

  const sizeFlag = decode83(hash, 0, 1);
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;

  const quantizedMax = decode83(hash, 1, 2);
  if (quantizedMax < 0) return null;
  const maxValue = ((quantizedMax + 1) / 166) * punch;

  const colors: Array<[number, number, number]> = new Array(numX * numY);
  const dcVal = decode83(hash, 2, 6);
  if (dcVal < 0) return null;
  colors[0] = decodeDC(dcVal);

  for (let i = 1; i < colors.length; i++) {
    const val = decode83(hash, 4 + i * 2, 6 + i * 2);
    if (val < 0) return null;
    colors[i] = decodeAC(val, maxValue);
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  const cosX = new Float64Array(width * numX);
  for (let x = 0; x < width; x++) {
    for (let i = 0; i < numX; i++) {
      cosX[x * numX + i] = Math.cos((Math.PI * x * i) / width);
    }
  }

  for (let y = 0; y < height; y++) {
    const cosY = new Float64Array(numY);
    for (let j = 0; j < numY; j++) {
      cosY[j] = Math.cos((Math.PI * y * j) / height);
    }
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      const xOffset = x * numX;
      for (let j = 0; j < numY; j++) {
        const cy = cosY[j];
        const row = j * numX;
        for (let i = 0; i < numX; i++) {
          const basis = cosX[xOffset + i] * cy;
          const color = colors[row + i];
          r += color[0] * basis;
          g += color[1] * basis;
          b += color[2] * basis;
        }
      }
      const idx = (y * width + x) * 4;
      pixels[idx] = linearToSrgb(r);
      pixels[idx + 1] = linearToSrgb(g);
      pixels[idx + 2] = linearToSrgb(b);
      pixels[idx + 3] = 255;
    }
  }

  return pixels;
}

const dataUrlCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 256;

export function blurHashToDataUrl(
  hash: string | undefined,
  width = 24,
  height = 16,
): string | null {
  if (!isValidBlurHash(hash) || typeof document === "undefined") return null;
  const key = `${hash}:${width}x${height}`;
  const cached = dataUrlCache.get(key);
  if (cached) return cached;

  const pixels = decodeBlurHash(hash, width, height);
  if (!pixels) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, height);
  imgData.data.set(pixels);
  ctx.putImageData(imgData, 0, 0);
  const url = canvas.toDataURL("image/png");

  if (dataUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = dataUrlCache.keys().next().value;
    if (oldest) dataUrlCache.delete(oldest);
  }
  dataUrlCache.set(key, url);
  return url;
}
