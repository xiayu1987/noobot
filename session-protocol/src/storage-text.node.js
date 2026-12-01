/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { Buffer } from "node:buffer";

export function storageTextByteLength(value) {
  return Buffer.byteLength(value, "utf8");
}
