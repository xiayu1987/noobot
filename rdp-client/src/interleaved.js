/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
function readRun(reader) {
  const header = reader(1);
  if (header >= 240) {
    if (header === 249 || header === 250) return { code: header, count: 8 };
    if (header === 253 || header === 254) return { code: header, count: 1 };
    return { code: header & 15, count: reader(2) };
  }
  const lite = header >= 192;
  const code = lite ? header >>> 4 : header >>> 5;
  const encodedCount = header & (lite ? 15 : 31);
  let count = encodedCount;
  if (code === 2 || code === 13) {
    count = encodedCount ? encodedCount * 8 : reader(1) + 1;
  } else if (!count) {
    count = reader(1) + (lite ? 16 : 32);
  }
  return { code, count: code === 14 ? count * 2 : count };
}

function emitBackgroundRun(run) {
  for (let i = 0; i < run.count; i++) {
    let foreground = 0;
    if (run.insert && i === 0) foreground = run.foreground;
    run.emit(run.background() ^ foreground);
  }
}

function emitForegroundRun(run) {
  for (let i = 0; i < run.count; i++) run.emit(run.background() ^ run.foreground);
}

function emitMaskedRun(run) {
  let mask = run.code === 249 ? 3 : 5;
  for (let i = 0; i < run.count; i++) {
    if (run.code < 249 && !(i & 7)) mask = run.read(1);
    const foreground = mask & (1 << (i & 7)) ? run.foreground : 0;
    run.emit(run.background() ^ foreground);
  }
}

function emitBitmapRun(run) {
  if (run.code === 0) {
    emitBackgroundRun(run);
    return;
  }
  if (run.code === 1 || run.code === 12) {
    emitForegroundRun(run);
    return;
  }
  if ([2, 13, 249, 250].includes(run.code)) {
    emitMaskedRun(run);
    return;
  }
  if (run.code === 3 || run.code === 14) {
    const first = run.read(run.step);
    let second = first;
    if (run.code === 14) second = run.read(run.step);
    for (let i = 0; i < run.count; i++) run.emit(i & 1 ? second : first);
    return;
  }
  if (run.code === 4) {
    const size = run.count * run.step;
    if (run.src + size > run.data.length) throw new RangeError("Truncated bitmap literal");
    run.data.copy(run.result, run.dst, run.src, run.src + size);
    run.src += size;
    run.dst += size;
    return;
  }
  if (run.code === 253 || run.code === 254) {
    let pixel = 0;
    if (run.code === 253) pixel = run.white;
    run.emit(pixel);
    return;
  }
  throw new RangeError("Unsupported bitmap order");
}

export function expandInterleaved(data, width, height, step) {
  if (step !== 2 && step !== 3) throw new RangeError("Interleaved bitmap requires 16 or 24 bpp");
  const stride = width * step;
  const state = {
    data,
    result: Buffer.allocUnsafe(stride * height),
    step,
    stride,
    src: 0,
    dst: 0,
    white: step === 2 ? 65535 : 16777215,
  };
  let foreground = state.white;
  let previousBackground = false;
  const read = (size) => {
    const value = data.readUIntLE(state.src, size);
    state.src += size;
    return value;
  };
  const emit = (pixel) => {
    state.result.writeUIntLE(pixel, state.dst, step);
    state.dst += step;
  };
  const background = () =>
    state.dst < stride ? 0 : state.result.readUIntLE(state.dst - stride, step);
  while (state.src < data.length) {
    const { code, count } = readRun(read);
    if (!count || state.dst + count * step > state.result.length)
      throw new RangeError("Invalid bitmap run");
    const insert = previousBackground && state.dst !== stride;
    previousBackground = code === 0;
    if (code === 12 || code === 13) foreground = read(step);
    Object.assign(state, {
      code,
      count,
      read,
      emit,
      background,
      foreground,
      insert,
    });
    emitBitmapRun(state);
  }
  if (state.dst !== state.result.length) throw new RangeError("Incomplete bitmap");
  return state.result;
}
