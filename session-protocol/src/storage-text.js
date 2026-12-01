/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const utf8 = new TextEncoder();

export function storageTextByteLength(value) {
  return utf8.encode(value).byteLength;
}
