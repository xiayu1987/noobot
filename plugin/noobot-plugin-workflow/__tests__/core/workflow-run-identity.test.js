/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { parseWorkflowDslText } from "../../src/protocol/text-protocol.js";
import {
  resolveWorkflowRunIdentity,
  createWorkflowNodeIdentity,
  buildWorkflowPlanningNodeSessions,
} from "../../src/core/workflow-run-identity.js";

test("workflow run and node identities are stable and attempt-scoped", () => {
  const runConfig = {
    commandId: "command-1",
    executionId: "run-explicit",
    rootExecutionId: "root-1",
    presentationMessageId: "pres-1",
  };
  const ctx = { sessionId: "s1", dialogProcessId: "d1", turnScopeId: "turn-1", runConfig };
  const keysBefore = Object.keys(ctx);

  assert.deepEqual(resolveWorkflowRunIdentity(ctx), {
    turnScopeId: "turn-1",
    ...runConfig,
    workflowRunId: "run-explicit",
  });
  assert.deepEqual(Object.keys(ctx), keysBefore);
  for (const turnScopeId of [undefined, "", " turn-1", 7]) {
    assert.throws(
      () => resolveWorkflowRunIdentity({ ...ctx, turnScopeId }),
      /workflow hook turnScopeId is required/,
    );
  }

  assert.throws(
    () =>
      resolveWorkflowRunIdentity({
        ...ctx,
        turnScopeId: undefined,
        runConfig: { ...runConfig, turnScopeId: "turn-1" },
      }),
    /workflow hook turnScopeId is required/,
  );
  for (const field of Object.keys(runConfig)) {
    assert.throws(
      () => resolveWorkflowRunIdentity({ ...ctx, runConfig: { ...runConfig, [field]: "" } }),
      new RegExp(`runConfig\\.${field} is required`),
    );
  }
  const first = createWorkflowNodeIdentity({
    workflowRunId: "run-explicit",
    node: { id: "a" },
    attempt: 1,
  });
  const again = createWorkflowNodeIdentity({
    workflowRunId: "run-explicit",
    node: { id: "a" },
    attempt: 1,
  });
  const retry = createWorkflowNodeIdentity({
    workflowRunId: "run-explicit",
    node: { id: "a" },
    attempt: 2,
  });
  assert.deepEqual(first, again);
  assert.notEqual(first.nodeExecutionId, retry.nodeExecutionId);
  assert.equal(first.commandId, first.turnScopeId);
  assert.throws(
    () => createWorkflowNodeIdentity({ node: { id: "a" } }),
    /workflow run id is required/,
  );
  for (const workflowRunId of [" run-explicit", "run-explicit ", 7]) {
    assert.throws(
      () => createWorkflowNodeIdentity({ workflowRunId, node: { id: "a" }, attempt: 1 }),
      /workflow run id is required/,
    );
  }
  assert.throws(
    () =>
      createWorkflowNodeIdentity({ workflowRunId: "run-explicit", node: { id: " a" }, attempt: 1 }),
    /workflow node id is required/,
  );
  assert.throws(
    () => resolveWorkflowRunIdentity({ ...ctx, runConfig: { ...runConfig, executionId: " exec" } }),
    /runConfig.executionId is required/,
  );
  for (const attempt of [0, 1.5, "2"]) {
    assert.throws(
      () =>
        createWorkflowNodeIdentity({ workflowRunId: "run-explicit", node: { id: "a" }, attempt }),
      /attempt must be a positive integer/,
    );
  }
});

test("planning projection follows parsed flowtos and only action dependencies", () => {
  const semantic = parseWorkflowDslText(
    [
      "WORKFLOW_DSL/1",
      'NODE id=start type=state stateType=start name="Start"',
      'NODE id=a type=action name="A" task="A"',
      'NODE id=b type=action name="B" task="B"',
      'NODE id=end type=state stateType=end name="End"',
      "EDGE from=start to=a",
      "EDGE from=a to=b",
      "EDGE from=b to=end",
      "END",
    ].join("\n"),
  );
  const sessions = buildWorkflowPlanningNodeSessions({ workflowRunId: "run-1", semantic });
  assert.deepEqual(
    sessions.map((item) => item.nodeId),
    ["a", "b"],
  );
  const a = sessions.find((item) => item.nodeId === "a");
  const b = sessions.find((item) => item.nodeId === "b");
  assert.equal(a.status, "ready");
  assert.deepEqual(a.dependencies, []);
  assert.equal(b.status, "pending");
  assert.deepEqual(b.dependencies, ["a"]);
  assert.equal(a.workflowRunId, "run-1");
  assert.ok(a.nodeExecutionId);
  assert.ok(a.turnScopeId);
});

test("planning projection preserves fan-in edge order and leaves semantic facts unchanged", () => {
  const semantic = parseWorkflowDslText(
    [
      "WORKFLOW_DSL/1",
      'NODE id=start type=state stateType=start name="Start"',
      'NODE id=a type=action name="A" task="A"',
      'NODE id=b type=action name="B" task="B"',
      'NODE id=join type=action name="Join" task="Join"',
      'NODE id=end type=state stateType=end name="End"',
      "EDGE from=start to=a",
      "EDGE from=start to=b",
      "EDGE from=b to=join",
      "EDGE from=a to=join",
      "EDGE from=join to=end",
      "END",
    ].join("\n"),
  );
  const before = structuredClone(semantic);
  const project = () =>
    buildWorkflowPlanningNodeSessions({ workflowRunId: "run-fan-in", semantic });
  const sessions = project();
  assert.deepEqual(
    sessions.map(({ nodeId, dependencies, status }) => ({ nodeId, dependencies, status })),
    [
      { nodeId: "a", dependencies: [], status: "ready" },
      { nodeId: "b", dependencies: [], status: "ready" },
      { nodeId: "join", dependencies: ["b", "a"], status: "pending" },
    ],
  );
  sessions[0].dependencies.push("local-only");
  assert.deepEqual(project()[0].dependencies, []);
  assert.deepEqual(semantic, before);
});

test("node identity requires the semantic node id and does not read aliases", () => {
  assert.throws(
    () =>
      createWorkflowNodeIdentity({ workflowRunId: "run-1", node: { nodeId: "a", stepId: "a" } }),
    /workflow node id is required/,
  );
});
