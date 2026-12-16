/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createShareData } from "./activation.js";
import {
  DEFAULT_BUTTON,
  MAX_KEY_LENGTH,
  maxTextChars,
  POINTER_FLAGS,
  validClick,
} from "../input-contract.js";

const KEYS = Object.freeze({
  ESC: 0x01,
  ESCAPE: 0x01,
  TAB: 0x0f,
  ENTER: 0x1c,
  RETURN: 0x1c,
  CTRL: 0x1d,
  CONTROL: 0x1d,
  SHIFT: 0x2a,
  ALT: 0x38,
  SPACE: 0x39,
  BACKSPACE: 0x0e,
  DELETE: 0x153,
  INSERT: 0x152,
  HOME: 0x147,
  END: 0x14f,
  PAGEUP: 0x149,
  PAGEDOWN: 0x151,
  UP: 0x148,
  DOWN: 0x150,
  LEFT: 0x14b,
  RIGHT: 0x14d,
  WIN: 0x15b,
  META: 0x15b,
  A: 0x1e,
  B: 0x30,
  C: 0x2e,
  D: 0x20,
  E: 0x12,
  F: 0x21,
  G: 0x22,
  H: 0x23,
  I: 0x17,
  J: 0x24,
  K: 0x25,
  L: 0x26,
  M: 0x32,
  N: 0x31,
  O: 0x18,
  P: 0x19,
  Q: 0x10,
  R: 0x13,
  S: 0x1f,
  T: 0x14,
  U: 0x16,
  V: 0x2f,
  W: 0x11,
  X: 0x2d,
  Y: 0x15,
  Z: 0x2c,
  1: 0x02,
  2: 0x03,
  3: 0x04,
  4: 0x05,
  5: 0x06,
  6: 0x07,
  7: 0x08,
  8: 0x09,
  9: 0x0a,
  0: 0x0b,
  F1: 0x3b,
  F2: 0x3c,
  F3: 0x3d,
  F4: 0x3e,
  F5: 0x3f,
  F6: 0x40,
  F7: 0x41,
  F8: 0x42,
  F9: 0x43,
  F10: 0x44,
  F11: 0x57,
  F12: 0x58,
});

function event(type, flags, code, y = 0) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt16LE(type, 4);
  bytes.writeUInt16LE(flags, 6);
  bytes.writeUInt16LE(code, 8);
  bytes.writeUInt16LE(y, 10);
  return bytes;
}

const INPUT_EVENTS_PER_PDU = 100;

function input(userId, shareId, events) {
  if (!events.length || events.length > INPUT_EVENTS_PER_PDU)
    throw new RangeError("Input event limit exceeded");
  const header = Buffer.alloc(4);
  header.writeUInt16LE(events.length);
  return createShareData(userId, shareId, 28, Buffer.concat([header, ...events]));
}

export function createSynchronizeInput(userId, shareId) {
  return input(userId, shareId, [event(0, 0, 0)]);
}

export function createKeyInput(userId, shareId, keys) {
  if (typeof keys !== "string" || keys.length > MAX_KEY_LENGTH)
    throw new TypeError("Key combination required");
  const codes = keys
    .toUpperCase()
    .split("+")
    .map((key) => KEYS[key.trim()]);
  if (
    !codes.length ||
    codes.length > 8 ||
    codes.some((code) => code === undefined) ||
    new Set(codes).size !== codes.length
  ) {
    throw new RangeError("Unsupported key combination");
  }
  const keyEvent = (code, release) =>
    event(4, (code > 255 ? 0x100 : 0) | (release ? 0x8000 : 0), code & 255);
  return input(userId, shareId, [
    ...codes.map((code) => keyEvent(code, false)),
    ...codes.toReversed().map((code) => keyEvent(code, true)),
  ]);
}

export function createUnicodePackets(userId, shareId, text) {
  const limit = maxTextChars();
  if (
    typeof text !== "string" ||
    !text.length ||
    text.length > limit ||
    !text.isWellFormed() ||
    text.includes("\0")
  ) {
    throw new TypeError(
      `Unicode input requires 1 to ${limit} well-formed UTF-16 units without NUL`,
    );
  }
  const packets = [];
  let events = [];
  for (const character of text) {
    if (events.length + character.length * 2 > INPUT_EVENTS_PER_PDU) {
      packets.push(input(userId, shareId, events));
      events = [];
    }
    for (let i = 0; i < character.length; i++) {
      const unit = character.charCodeAt(i);
      events.push(event(5, 0, unit), event(5, 0x8000, unit));
    }
  }
  packets.push(input(userId, shareId, events));
  return packets;
}

export function createClickInput(userId, shareId, { x, y, button = DEFAULT_BUTTON }, bounds) {
  if (!validClick(x, y, button, bounds)) throw new RangeError("Invalid desktop click");
  const flag = POINTER_FLAGS[button];
  return input(userId, shareId, [
    event(0x8001, 0x0800, x, y),
    event(0x8001, flag | 0x8000, x, y),
    event(0x8001, flag, x, y),
  ]);
}

import { validateGesture } from "@noobot/desktop-core/input-contract";
export function createGestureInput({ userId, shareId, name, value, frame }) {
  validateGesture(name, value, frame);
  const { x, y, toX, toY, steps } = value;
  const events = [event(0x8001, 0x0800, x, y)];
  if (name === "drag")
    events.push(
      event(0x8001, 0x9000, x, y),
      event(0x8001, 0x0800, toX, toY),
      event(0x8001, 0x1000, toX, toY),
    );
  if (name === "scroll")
    for (let i = 0; i < Math.abs(steps); i++)
      events.push(event(0x8001, 0x0200 | (steps > 0 ? 120 : 0x188), x, y));
  return input(userId, shareId, events);
}
