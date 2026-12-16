/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  validateGesture,
  MAX_KEY_LENGTH,
  maxTextChars,
  validClick,
} from "@noobot/desktop-core/input-contract";
const symbols = {
  CTRL: 0xffe3,
  SHIFT: 0xffe1,
  ALT: 0xffe9,
  META: 0xffeb,
  COMMAND: 0xffe7,
  CMD: 0xffe7,
  OPTION: 0xffe9,
  OPT: 0xffe9,
  ENTER: 0xff0d,
  TAB: 0xff09,
  ESC: 0xff1b,
  SPACE: 32,
  BACKSPACE: 0xff08,
  DELETE: 0xffff,
  HOME: 0xff50,
  END: 0xff57,
  LEFT: 0xff51,
  UP: 0xff52,
  RIGHT: 0xff53,
  DOWN: 0xff54,
  PAGEUP: 0xff55,
  PAGEDOWN: 0xff56,
  INSERT: 0xff63,
};
function event(code, down) {
  const b = Buffer.alloc(8);
  b[0] = 4;
  b[1] = Number(down);
  b.writeUInt32BE(code, 4);
  return b;
}
function symbol(name) {
  if (Object.hasOwn(symbols, name)) return symbols[name];
  if (/^F(?:[1-9]|1[0-2])$/.test(name)) return 0xffbd + Number(name.slice(1));
  if (/^[ -~]$/.test(name)) return name.toLowerCase().charCodeAt(0);
  throw new RangeError("Unsupported key");
}
export function key(keys) {
  if (typeof keys !== "string" || keys.length > MAX_KEY_LENGTH)
    throw new RangeError("Invalid keys");
  const codes = keys.toUpperCase().split("+").map(symbol);
  return Buffer.concat([
    ...codes.map((c) => event(c, true)),
    ...codes.reverse().map((c) => event(c, false)),
  ]);
}
function textSymbol(ch) {
  if (ch === "\n") return symbols.ENTER;
  if (ch === "\t") return symbols.TAB;
  const point = ch.codePointAt(0);
  return point <= 0xff ? point : 0x01000000 | point;
}
export function type(text) {
  if (
    typeof text !== "string" ||
    !text ||
    text.length > maxTextChars() ||
    !text.isWellFormed() ||
    /[\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(text)
  )
    throw new RangeError("Expected valid text without control characters except tab and LF");
  return Buffer.concat(
    Array.from(text).flatMap((ch) => {
      const code = textSymbol(ch);
      return [event(code, true), event(code, false)];
    }),
  );
}
export function click({ x, y, button = "left" }, frame) {
  if (!validClick(x, y, button, frame)) throw new RangeError("Invalid click");
  const b = Buffer.alloc(12);
  b[0] = 5;
  b.writeUInt16BE(x, 2);
  b.writeUInt16BE(y, 4);
  b.copy(b, 6, 0, 6);
  b[1] = { left: 1, middle: 2, right: 4 }[button];
  return b;
}

export function gesture(name, value, frame) {
  validateGesture(name, value, frame);
  const { x, y, toX, toY, steps } = value;
  function pointer(mask, px = x, py = y) {
    const b = Buffer.alloc(6);
    b[0] = 5;
    b[1] = mask;
    b.writeUInt16BE(px, 2);
    b.writeUInt16BE(py, 4);
    return b;
  }
  if (name === "move") return pointer(0);
  if (name === "drag")
    return Buffer.concat([pointer(0), pointer(1), pointer(1, toX, toY), pointer(0, toX, toY)]);
  return Buffer.concat(
    Array.from({ length: Math.abs(steps) }, () => [pointer(steps > 0 ? 8 : 16), pointer(0)]).flat(),
  );
}
