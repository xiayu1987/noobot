/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

const colorDepthFlags = Object.freeze({ 16: 0x0002, 24: 0x0001, 32: 0x0008 });

export const supportedColorDepthMask = Object.values(colorDepthFlags).reduce(
  (mask, flag) => mask | flag,
  0,
);

export function supportsColorDepth(bitsPerPixel) {
  return Number.isInteger(bitsPerPixel) && Object.hasOwn(colorDepthFlags, bitsPerPixel);
}
