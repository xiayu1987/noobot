/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expandInterleaved } from "./interleaved.js";
import { decodePlanar } from "./planar.js";
import { supportsColorDepth } from "./protocol/color-depth.js";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";

export function checkDimensions(width, height) {
  const maxPixels = QUANTITY_THRESHOLDS.rdp.maxBitmapPixels;
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384) ||
    width * height > maxPixels
  ) {
    throw new RangeError("Invalid bitmap dimensions");
  }
}

export function checkRectangleCount(count) {
  if (count < 1 || count > 4096) {
    throw new RangeError("Invalid rectangle count");
  }
}

export function decodeBatch(rectangles, screenWidth, screenHeight) {
  if (!Array.isArray(rectangles)) throw new TypeError("Expected rectangle array");
  checkRectangleCount(rectangles.length);
  let remaining = QUANTITY_THRESHOLDS.rdp.maxBitmapPixels;
  const decoded = [];
  for (const rectangle of rectangles) {
    const { x, y, width: sourceWidth, visibleWidth: width = sourceWidth, height } = rectangle;
    checkDimensions(sourceWidth, height);
    remaining -= sourceWidth * height;
    if (
      !Number.isInteger(width) ||
      width < 1 ||
      width > sourceWidth ||
      remaining < 0 ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x + width > screenWidth ||
      y + height > screenHeight
    ) {
      throw new RangeError("Rectangle exceeds bounds");
    }
    decoded.push({ x, y, width, height, rgb: decodePixels(rectangle, width) });
  }
  return decoded;
}

function convert565(data, stride, width, height) {
  const rgb = Buffer.allocUnsafe(width * height * 3);
  let out = 0;
  for (let row = height - 1; row >= 0; row--) {
    const start = row * stride;
    const end = start + width * 2;
    for (let offset = start; offset < end; offset += 2) {
      const v = data.readUInt16LE(offset);
      rgb[out++] = Math.round(((v >>> 11) * 255) / 31);
      rgb[out++] = Math.round((((v >>> 5) & 63) * 255) / 63);
      rgb[out++] = Math.round(((v & 31) * 255) / 31);
    }
  }
  return rgb;
}

function decodePixels(
  { width: sourceWidth, height, bitsPerPixel, encoding, data: payload },
  width,
) {
  if (!supportsColorDepth(bitsPerPixel)) throw new RangeError("Unsupported pixel format");
  const step = bitsPerPixel / 8;
  if (!Buffer.isBuffer(payload)) throw new TypeError("Expected bitmap Buffer");
  if (encoding === "planar" && step === 4) {
    return cropPlanar(decodePlanar(payload, sourceWidth, height), sourceWidth, width, height);
  }
  if (encoding !== "raw" && !(encoding === "interleaved" && step < 4))
    throw new RangeError("Unsupported bitmap encoding");
  const raw = encoding === "raw";
  const stride = raw ? (sourceWidth * step + 3) & ~3 : sourceWidth * step;
  const data = raw ? payload : expandInterleaved(payload, sourceWidth, height, step);
  if (data.length !== stride * height) throw new RangeError("Invalid bitmap length");
  if (step === 2) return convert565(data, stride, width, height);
  const rgb = Buffer.allocUnsafe(width * height * 3);
  let out = 0;
  for (let row = height - 1; row >= 0; row--) {
    let offset = row * stride;
    const end = offset + width * step;
    for (; offset < end; offset += step) {
      rgb[out++] = data[offset + 2];
      rgb[out++] = data[offset + 1];
      rgb[out++] = data[offset];
    }
  }
  return rgb;
}
function cropPlanar(pixels, sourceWidth, width, height) {
  if (width === sourceWidth) return pixels;
  for (let row = 1; row < height; row++) {
    const start = row * sourceWidth * 3;
    pixels.copyWithin(row * width * 3, start, start + width * 3);
  }
  return pixels.subarray(0, width * height * 3);
}
