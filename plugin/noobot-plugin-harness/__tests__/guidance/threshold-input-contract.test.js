/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHarnessCore } from "../../src/index.js";

test("retired nested thresholds reject rather than override the registered snapshot", () => {
  const cases = [
    [{ guidance: { analysis: { turnsThreshold: 2 } } }, "guidance.analysis.turnsThreshold"],
    [{ guidance: { summary: { turnsThreshold: 2 } } }, "guidance.summary.turnsThreshold"],
    [
      { planning: { planUpdate: { triggerTurnsThreshold: 2 } } },
      "planning.planUpdate.triggerTurnsThreshold",
    ],
    [
      { acceptance: { phase: { triggerTurnsThreshold: 2 } } },
      "acceptance.phase.triggerTurnsThreshold",
    ],
  ];
  for (const [config, path] of cases) {
    assert.throws(
      () => createHarnessCore(config),
      ({ message }) => message.includes(path),
    );
  }
  assert.equal(
    createHarnessCore({ acceptance: { semanticValidation: false } }).options.acceptance
      .semanticValidation,
    false,
  );
});
