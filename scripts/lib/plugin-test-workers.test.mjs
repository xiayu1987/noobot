/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { DEVELOPMENT_THRESHOLDS } from "./development-thresholds.mjs";
import { pluginTestWorkers } from "./plugin-test-workers.mjs";

const { maxPluginTestWorkers, pluginTestWorkerBudgetBytes: budget } =
  DEVELOPMENT_THRESHOLDS.testing;

test("plugin tests run serially until memory can accommodate two complete workers", () => {
  assert.equal(pluginTestWorkers(16, 0), 1);
  assert.equal(pluginTestWorkers(16, 2 * budget - 1), 1);
  assert.equal(pluginTestWorkers(16, 2 * budget), 2);
});

test("plugin test workers respect both CPU availability and the suite limit", () => {
  assert.equal(pluginTestWorkers(2, 16 * budget), 2);
  assert.equal(pluginTestWorkers(16, 16 * budget), maxPluginTestWorkers);
});
