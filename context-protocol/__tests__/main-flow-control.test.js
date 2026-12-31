/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  MAIN_FLOW_CONTROL_ACTION,
  assertMainFlowControlPort,
  createPhaseSummaryInstruction,
  createSummaryCheckpointInstruction,
} from "../src/policy/main-flow-control.js";

test("summary checkpoint instruction carries canonical session message uids", () => {
  const instruction = createSummaryCheckpointInstruction({
    source: "plugin.summary",
    summarizedMessageUids: ["sm_a", "sm_b"],
  });
  assert.deepEqual(instruction, {
    action: MAIN_FLOW_CONTROL_ACTION.SUMMARY_CHECKPOINT,
    source: "plugin.summary",
    summarizedMessageUids: ["sm_a", "sm_b"],
  });
  assert.ok(Object.isFrozen(instruction));
});

test("summary checkpoint instruction rejects malformed input", () => {
  const cases = [
    { summarizedMessageUids: ["sm_a"] },
    { source: "x" },
    { source: "x", summarizedMessageUids: [] },
    { source: "x", summarizedMessageUids: ["sm_a", ""] },
    { source: "x", summarizedMessageUids: ["sm_a", "sm_a"] },
  ];
  for (const input of cases) {
    assert.throws(() => createSummaryCheckpointInstruction(input), TypeError);
  }
});

test("phase summary requires a source, a prompt and a valid commit callback", () => {
  const onCommitted = () => {};
  const instruction = createPhaseSummaryInstruction({
    source: "plugin.summary",
    prompt: "summarize",
    messageKeys: ["m1"],
    onCommitted,
  });
  assert.ok(Object.isFrozen(instruction.messageKeys));
  for (const messageKeys of [undefined, [], [""], ["m1", "m1"]]) {
    assert.throws(
      () => createPhaseSummaryInstruction({ ...instruction, messageKeys }),
      /messageKeys/,
    );
  }
  assert.equal(instruction.action, MAIN_FLOW_CONTROL_ACTION.PHASE_SUMMARY);
  assert.equal(instruction.prompt, "summarize");
  assert.equal(instruction.onCommitted, onCommitted);
  assert.ok(Object.isFrozen(instruction));
  assert.throws(() => createPhaseSummaryInstruction({}), TypeError);
  assert.throws(() => createPhaseSummaryInstruction({ source: "x", onCommitted }), TypeError);
  assert.throws(
    () => createPhaseSummaryInstruction({ source: "x", prompt: " ", onCommitted }),
    TypeError,
  );
  assert.throws(
    () => createPhaseSummaryInstruction({ source: "x", prompt: "p", onCommitted: true }),
    TypeError,
  );
});

test("main flow control port must expose every declared method", () => {
  const port = {
    claimSummaryScheduling() {},
    requestPhaseSummary() {},
    hasPendingSummary() {
      return false;
    },
    requestSummaryCheckpoint() {},
    isFinalNoToolsTurnEngaged() {
      return false;
    },
  };
  assert.equal(assertMainFlowControlPort(port), port);
  assert.throws(() => assertMainFlowControlPort(null), TypeError);
  assert.throws(
    () => assertMainFlowControlPort({ requestSummaryCheckpoint() {} }),
    /isFinalNoToolsTurnEngaged/,
  );
});
