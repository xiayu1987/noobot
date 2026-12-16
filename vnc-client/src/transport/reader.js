/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function reader(socket) {
  const chunks = socket[Symbol.asyncIterator]();
  let tail = Buffer.alloc(0);
  async function nextChunk() {
    const { done, value } = await chunks.next();
    if (done) throw new Error("VNC disconnected");
    return value;
  }
  return async (size) => {
    if (!Number.isSafeInteger(size) || size < 0 || size > 128 * 1024 * 1024)
      throw new RangeError("Invalid VNC read size");
    const result = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      if (!tail.length) tail = await nextChunk();
      const n = tail.copy(result, offset);
      tail = tail.subarray(n);
      offset += n;
    }
    return result;
  };
}
