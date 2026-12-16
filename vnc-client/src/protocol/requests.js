/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function request({ width, height, complete }) {
  const b = Buffer.alloc(10);
  b[0] = 3;
  b[1] = Number(complete);
  b.writeUInt16BE(width, 6);
  b.writeUInt16BE(height, 8);
  return b;
}
