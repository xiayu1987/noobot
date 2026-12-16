/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export const MAX_KEY_LENGTH = 128;
export function maxTextChars() {
  return LENGTH_THRESHOLDS.desktop.maxTextChars;
}
export const DEFAULT_BUTTON = "left";
export const POINTER_BUTTONS = Object.freeze(["left", "right", "middle"]);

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

export const scrollSteps = Object.freeze({
  type: "integer",
  minimum: -32,
  maximum: 32,
  not: Object.freeze({ const: 0 }),
});
export const gestures = Object.freeze({
  move: Object.freeze(["x", "y"]),
  scroll: Object.freeze(["x", "y", "steps"]),
  drag: Object.freeze(["x", "y", "toX", "toY"]),
});
export function validateGesture(name, value, bounds) {
  const keys = gestures[name];
  if (
    !Object.hasOwn(gestures, name) ||
    !value ||
    Object.keys(value).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(value, k) || !Number.isInteger(value[k])) ||
    !validClick(value.x, value.y, "left", bounds) ||
    (name === "drag" && !validClick(value.toX, value.toY, "left", bounds)) ||
    (name === "scroll" &&
      (value.steps === scrollSteps.not.const ||
        value.steps < scrollSteps.minimum ||
        value.steps > scrollSteps.maximum))
  )
    throw RangeError("Invalid pointer gesture");
}
