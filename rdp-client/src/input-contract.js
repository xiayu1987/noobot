/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export const MAX_KEY_LENGTH = 128;
export function maxTextChars() {
  return LENGTH_THRESHOLDS.rdp.maxTextChars;
}
export const DEFAULT_BUTTON = "left";
export const POINTER_FLAGS = Object.freeze({ left: 0x1000, right: 0x2000, middle: 0x4000 });
export const POINTER_BUTTONS = Object.freeze(Object.keys(POINTER_FLAGS));

export function validClick(x, y, button, { width, height }) {
  return (
    Number.isInteger(x) &&
    x >= 0 &&
    x < width &&
    Number.isInteger(y) &&
    y >= 0 &&
    y < height &&
    POINTER_BUTTONS.includes(button)
  );
}
