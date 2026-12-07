/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHarnessCore } from "../../src/index.js";
import test from "node:test";
import assert from "node:assert/strict";

import { HARNESS_PLANNING_GUIDANCE_MODE } from "../../src/core/constants.js";
import { assertHarnessAgentHostCapabilities, normalizeOptions } from "../../src/core/options.js";

const INJECT_MODE = { planningGuidanceMode: HARNESS_PLANNING_GUIDANCE_MODE.INJECT };

test("registered runtime parameters are rejected as plugin options", () => {
  for (const id of [
    "maxPreviewChars",
    "pendingTtlHookTurns",
    "manifestDebounceMs",
    "maxRuns",
    "maxRunAgeDays",
    "cleanupGraceMs",
  ]) {
    assert.throws(() => createHarnessCore({ [id]: 1 }), /through runtime parameters/);
  }
});

test("standalone Harness applies manifest options and local defaults", () => {
  const { options } = createHarnessCore({
    ...INJECT_MODE,
    jsonlFlushStrategy: { onTerminal: false },
    fsmEnabled: false,
  });

  assert.equal(options.jsonlFlushStrategy.onTerminal, false);
  assert.equal(options.jsonlFlushStrategy.onError, true);
  assert.equal(options.fsmEnabled, false);
  assert.equal(Object.hasOwn(options, "nonProgramming" + "Workflow" + "Strategy"), false);
  assert.equal(Object.hasOwn(options, "nonProgramming" + "Execution" + "First"), false);
  assert.equal(options.summaryOnToolBurstThreshold, false);
  assert.deepEqual(options.denyToolNames, []);
});

test("normalizeOptions does not expose workflow strategy options", () => {
  const options = normalizeOptions({
    ...INJECT_MODE,
    ["nonProgramming" + "Workflow" + "Strategy"]: "risk" + "_first",
    ["workflow" + "Strategy"]: "execution" + "-first",
    ["prompt" + "Strategy"]: "risk" + "First",
    ["nonProgramming" + "Execution" + "First"]: false,
    ["execution" + "First"]: false,
    ["action" + "First"]: false,
    ["execution" + "FirstForNonProgramming"]: false,
  });
  assert.equal(Object.hasOwn(options, "nonProgramming" + "Workflow" + "Strategy"), false);
  assert.equal(Object.hasOwn(options, "nonProgramming" + "Execution" + "First"), false);
  assert.equal(Object.hasOwn(options, "workflow" + "Strategy"), false);
  assert.equal(Object.hasOwn(options, "prompt" + "Strategy"), false);
  assert.equal(Object.hasOwn(options, "execution" + "First"), false);
  assert.equal(Object.hasOwn(options, "action" + "First"), false);
});

test("normalizeOptions enables optional tool-burst summary trigger", () => {
  const options = normalizeOptions({ ...INJECT_MODE, summaryOnToolBurstThreshold: true });
  assert.equal(options.summaryOnToolBurstThreshold, true);
});

test("normalizeOptions keeps custom harness denyToolNames", () => {
  const options = normalizeOptions({
    ...INJECT_MODE,
    denyToolNames: ["read_file", "", "read_file"],
  });
  assert.deepEqual(options.denyToolNames, ["read_file"]);
});

test("agent host capabilities reject separate_model without capabilityModelInvoker", () => {
  const options = normalizeOptions({
    planningGuidanceMode: HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL,
  });
  assert.throws(
    () => assertHarnessAgentHostCapabilities(options),
    /separate_model mode requires capabilityModelInvoker/,
  );
});

test("normalizeOptions keeps separate_model with injected capabilityModelInvoker", () => {
  const capabilityModelInvoker = async () => null;
  const options = normalizeOptions({
    planningGuidanceMode: HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL,
    capabilityModelInvoker,
  });
  assert.equal(options.planningGuidanceMode, HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL);
  assert.equal(options.capabilityModelInvoker, capabilityModelInvoker);
});

test("standalone Harness rejects invalid JSONL options", () => {
  for (const [jsonlFlushStrategy, reason] of [
    [{ maxSize: 1 }, /maxSize: unsupported option/],
    [{ onError: "false" }, /onError: expected a boolean/],
    [null, /jsonlFlushStrategy: expected a boolean options object/],
  ]) {
    assert.throws(() => createHarnessCore({ jsonlFlushStrategy }), reason);
  }
});
