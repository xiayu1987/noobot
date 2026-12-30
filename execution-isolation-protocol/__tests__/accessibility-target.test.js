/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  accessibilityTarget,
  ACCESSIBILITY_FOREGROUND_TARGET,
} from "../src/android-accessibility-script.js";

test("accessibility approval uses the target specified by the operation contract", () => {
  const binding = { packageName: "dev.bound" };
  const launch = { operation: "launchApp", packageName: "dev.launch" };
  const snapshot = { operation: "snapshot", expectedPackageName: "dev.expected" };
  assert.equal(accessibilityTarget(launch, binding), "dev.launch");
  assert.equal(accessibilityTarget(snapshot, binding), "dev.expected");
  assert.equal(accessibilityTarget({ operation: "snapshot" }, {}), ACCESSIBILITY_FOREGROUND_TARGET);
  assert.equal(accessibilityTarget({ operation: "click" }, binding), "dev.bound");
  assert.throws(() => accessibilityTarget({ operation: "click" }, {}), /UI_INVALID_PARAMETERS/);
  assert.throws(
    () => accessibilityTarget({ operation: "launchApp" }, binding),
    /UI_INVALID_PARAMETERS/,
  );
});
