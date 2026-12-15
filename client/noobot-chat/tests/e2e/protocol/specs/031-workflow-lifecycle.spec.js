/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import {
  selectPlugins,
  sendMessage,
  stopActiveTurn,
  waitForNaturalCompletion,
} from "../helpers/browser-actions.js";
import {
  assertRootModelInvocation,
  assertWorkflowChildModelInvocation,
  isMainAgentModelInvocation,
} from "../helpers/model-message-assertions.js";
import {
  waitForModelInvocationTraces,
  waitForSessionExecutionEventTree,
} from "../helpers/persistence-audit.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { assertStopCommandIdentity } from "../helpers/agent-transport-assertions.js";
import { runOpsWorkdir } from "../helpers/run-ops-workdir.js";
import {
  assertContinuation,
  assertTurnLifecycle,
  commandsForSession,
  lifecycleForSession,
  waitForCommand,
  waitForLifecycle,
} from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { findProtocolObjects, waitForCaptured } from "../helpers/websocket-capture.js";

const LIVE_DRAWER_ASSERTION_TIMEOUT_MS = 3000;

async function assertCompletedWorkflowChildPresentation(page) {
  const restoredDrawer = page.locator(".workflow-node-session-drawer:visible");
  if (await restoredDrawer.count()) {
    const closeButton = restoredDrawer.locator(".el-drawer__close-btn");
    await closeButton.click();
    await expect(restoredDrawer).toHaveCount(0);
  }
  const actionNode = page.locator(".workflow-node:not(.is-state-node)").last();
  await expect(actionNode).toBeVisible();
  await actionNode.click();

  const runtimeStep = page
    .locator(".workflow-node-session-drawer .workflow-runtime-step-box:not(:disabled)")
    .last();
  await expect(runtimeStep).toBeVisible();
  await runtimeStep.click();

  const executionView = page.locator(".workflow-node-session-drawer .agent-execution-view");
  await expect(executionView).toBeVisible();
  await expect(executionView.locator(".base-message-shell.assistant")).toHaveCount(1);
  const statusSteps = executionView.locator(".message-status-steps");
  await expect(statusSteps).not.toHaveCount(0);
  await expect(executionView.locator(".message-status-steps.is-running")).toHaveCount(0);
  await expect(statusSteps.last()).toHaveClass(/is-success/);
  const thinkingElapsed = executionView.locator(".thinking-elapsed").last();
  await expect(thinkingElapsed).toBeVisible();
  await expect(thinkingElapsed).not.toContainText("--:--");
}

async function assertLiveWorkflowChildAssistantMessage(page, timeout = PROTOCOL_TIMEOUTS.model) {
  const actionNode = page
    .locator(".workflow-node:not(.is-state-node)")
    .filter({ has: page.locator(".workflow-node-status.running") })
    .last();
  await expect(actionNode).toBeVisible();
  await actionNode.click();

  const drawer = page.locator(".workflow-node-session-drawer:visible");
  await expect(drawer).toBeVisible();
  const runtimeStep = drawer.locator(".workflow-runtime-step-box:not(:disabled)").last();
  await expect(runtimeStep).toBeVisible();
  await runtimeStep.click();

  const executionView = drawer.locator(".agent-execution-view");
  await expect(executionView).toBeVisible();
  await expect
    .poll(() => executionView.locator(".base-message-shell.assistant").count(), {
      message: "Workflow child assistant message should be projected while the run is active",
      timeout,
    })
    .toBeGreaterThan(0);

  await drawer.locator(".el-drawer__close-btn").click();
  await expect(drawer).toHaveCount(0);
}

test("@full PBE-031 Workflow 运行中停止并继续", async ({ noobot, protocolCapture }, testInfo) => {
  const workflowCompletionTimeoutMs = PROTOCOL_TIMEOUTS.workflow;
  test.setTimeout(workflowCompletionTimeoutMs + PROTOCOL_TIMEOUTS.audit);
  await selectPlugins(noobot.page, ["workflow", "harness"]);
  let releaseNodeDetail;
  const nodeDetailGate = new Promise((resolve) => {
    releaseNodeDetail = resolve;
  });
  await noobot.page.route("**/api/internal/workflow/session/**", async (route) => {
    if (route.request().method() !== "GET" || route.request().url().includes("thinking-detail")) {
      await route.continue();
      return;
    }
    await nodeDetailGate;
    await route.continue();
  });
  const beforeSend = commandsForSession(protocolCapture, noobot.sessionId).length;
  await sendMessage(
    noobot.page,
    uniquePrompt(
      testInfo,
      [
        "build exactly three sequential workflow child tasks named calc1, calc2, calc3.",
        "Each child must call execute_script exactly once for a concrete arithmetic calculation.",
        "Use these calculations in order: calc1=11+7, calc2=6*8, calc3=144/12.",
        `Any file a child writes must be placed under ${runOpsWorkdir()}.`,
        "Do not merge tasks, do not answer directly, and start executing the workflow immediately.",
      ].join(" "),
    ),
  );
  const send = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send", beforeSend);
  const processing = await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    send.identity.turnScopeId,
  );
  const authoritativeSend = {
    ...send,
    identity: { ...send.identity, dialogProcessId: processing.dialogProcessId },
  };
  await waitForCaptured(
    () =>
      findProtocolObjects(protocolCapture.websocketReceived).find(
        ({ event, data }) =>
          event === "message_event" &&
          data?.payload?.eventType === "turn_presentation_committed" &&
          Boolean(data?.payload?.workflowRunId && data?.payload?.nodeExecutionId),
      ),
    { timeoutMs: PROTOCOL_TIMEOUTS.model },
  );
  try {
    await assertLiveWorkflowChildAssistantMessage(noobot.page, LIVE_DRAWER_ASSERTION_TIMEOUT_MS);
  } finally {
    releaseNodeDetail();
  }

  const initialTraces = await waitForModelInvocationTraces(
    noobot.userId,
    noobot.sessionId,
    (traces) => traces.some((record) => record.parentSessionId === noobot.sessionId),
  );
  assertWorkflowChildModelInvocation(
    initialTraces.find((record) => record.parentSessionId === noobot.sessionId),
    noobot.sessionId,
  );

  await stopActiveTurn(noobot.page);
  const stop = await waitForCommand(protocolCapture, noobot.sessionId, "turn.stop", beforeSend);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.stop_completed",
    0,
    send.identity.turnScopeId,
  );
  assertStopCommandIdentity(stop, authoritativeSend.identity);
  await assertTurnLifecycle(protocolCapture, noobot.sessionId, send.identity.turnScopeId);
  const stoppedExecutionEvents = await waitForSessionExecutionEventTree(
    noobot.userId,
    noobot.sessionId,
    (records) =>
      records.some(
        (record) =>
          record.event === "detached_sub_session_stop_committed" &&
          record.parentSessionId === noobot.sessionId &&
          record.data?.reason === "user_stop" &&
          record.data?.state === "stop_completed",
      ),
  );
  expect(
    stoppedExecutionEvents.some(
      (record) => record.event === "detached_sub_session_failure_committed",
    ),
  ).toBe(false);

  const stoppedChildren = stoppedExecutionEvents.filter(
    (record) =>
      record.event === "detached_sub_session_stop_committed" &&
      record.parentSessionId === noobot.sessionId,
  );
  for (const child of stoppedChildren) {
    await waitForLifecycle(
      protocolCapture,
      child.sessionId,
      "turn.stop_completed",
      0,
      child.turnScopeId,
    );
  }
  expect(
    stoppedExecutionEvents.filter((record) => record.event === "execution_upstream_forward_failed"),
  ).toEqual([]);

  const beforeContinue = commandsForSession(protocolCapture, noobot.sessionId).length;
  await sendMessage(
    noobot.page,
    uniquePrompt(testInfo, "continue the stopped workflow to completion"),
  );
  const continued = await waitForCommand(
    protocolCapture,
    noobot.sessionId,
    "turn.continue",
    beforeContinue,
  );
  assertContinuation(authoritativeSend, continued);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    continued.identity.turnScopeId,
  );
  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: continued.identity.turnScopeId,
    timeoutMs: workflowCompletionTimeoutMs,
  });
  await assertTurnLifecycle(protocolCapture, noobot.sessionId, continued.identity.turnScopeId);
  const continuedTraces = await waitForModelInvocationTraces(
    noobot.userId,
    noobot.sessionId,
    (traces) =>
      traces.some((record) => record.turnScopeId === continued.identity.turnScopeId) ||
      traces.some(
        (record) =>
          record.parentSessionId === noobot.sessionId &&
          !initialTraces.some((initial) => initial.dialogProcessId === record.dialogProcessId),
      ),
  );
  continuedTraces.forEach((trace) => {
    if (!isMainAgentModelInvocation(trace)) return;
    if (trace.sessionId === noobot.sessionId) {
      assertRootModelInvocation(trace, noobot.sessionId, trace.turnScopeId);
    } else {
      assertWorkflowChildModelInvocation(trace, noobot.sessionId);
    }
  });
});

test("@full PBE-032 Workflow 完成后普通消息再切回 Workflow", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(900000);
  const runToCompletion = async (pluginKeys, purpose) => {
    await selectPlugins(noobot.page, pluginKeys);
    const before = commandsForSession(protocolCapture, noobot.sessionId).length;
    await sendMessage(noobot.page, uniquePrompt(testInfo, purpose));
    const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send", before);
    await waitForLifecycle(
      protocolCapture,
      noobot.sessionId,
      "turn.processing_started",
      0,
      command.identity.turnScopeId,
    );
    await waitForNaturalCompletion({
      page: noobot.page,
      capture: protocolCapture,
      sessionId: noobot.sessionId,
      turnScopeId: command.identity.turnScopeId,
      timeoutMs: 300000,
    });
    await assertTurnLifecycle(protocolCapture, noobot.sessionId, command.identity.turnScopeId);
    if (pluginKeys.includes("workflow")) {
      const events = lifecycleForSession(protocolCapture, noobot.sessionId).filter(
        (event) => event.turnScopeId === command.identity.turnScopeId,
      );
      expect(events.some((event) => event.executionId)).toBe(true);
      await assertCompletedWorkflowChildPresentation(noobot.page);
      const visibleCloseButton = noobot.page.locator(
        ".workflow-node-session-drawer .el-drawer__close-btn:visible",
      );
      await visibleCloseButton.last().click();
    }
    return command;
  };

  const firstWorkflow = await runToCompletion(
    ["workflow", "harness"],
    "execute one child task that uses execute_script once to calculate 21 * 2",
  );
  const ordinary = await runToCompletion([], "answer directly without creating a workflow");
  const secondWorkflow = await runToCompletion(
    ["workflow", "harness"],
    "execute a second child task that uses execute_script once to calculate 6 * 7",
  );

  expect(new Set(firstWorkflow.preferences.selectedPlugins)).toEqual(
    new Set(["workflow", "harness"]),
  );
  expect(ordinary.preferences.selectedPlugins).toEqual([]);
  expect(new Set(secondWorkflow.preferences.selectedPlugins)).toEqual(
    new Set(["workflow", "harness"]),
  );
  expect(
    new Set([
      firstWorkflow.identity.turnScopeId,
      ordinary.identity.turnScopeId,
      secondWorkflow.identity.turnScopeId,
    ]).size,
  ).toBe(3);

  const traces = await waitForModelInvocationTraces(
    noobot.userId,
    noobot.sessionId,
    (records) =>
      records.some((record) => record.turnScopeId === ordinary.identity.turnScopeId) &&
      new Set(
        records
          .filter((record) => record.parentSessionId === noobot.sessionId)
          .map((record) => record.dialogProcessId),
      ).size >= 2,
  );
  const ordinaryTrace = traces.find(
    (record) =>
      record.turnScopeId === ordinary.identity.turnScopeId && isMainAgentModelInvocation(record),
  );
  assertRootModelInvocation(ordinaryTrace, noobot.sessionId, ordinary.identity.turnScopeId);
  const workflowChildTraces = traces.filter(
    (record) =>
      record.turnScopeId !== ordinary.identity.turnScopeId &&
      record.parentSessionId === noobot.sessionId &&
      isMainAgentModelInvocation(record),
  );
  expect(
    new Set(workflowChildTraces.map((record) => record.dialogProcessId)).size,
  ).toBeGreaterThanOrEqual(2);
  workflowChildTraces.forEach((record) =>
    assertWorkflowChildModelInvocation(record, noobot.sessionId),
  );

  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  await assertCompletedWorkflowChildPresentation(noobot.page);
});
