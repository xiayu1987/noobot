/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect } from "@playwright/test";
import { normalizeSnapshotIdentity } from "@noobot/context-protocol/policy/snapshot";
import { assertStopCommandIdentity } from "./agent-transport-assertions.js";
import { assertModelMessageSnapshot } from "./snapshot-assertions.js";
import {
  addAttachment,
  editLatestUserMessage,
  sendMessage,
  stopActiveTurn,
} from "./browser-actions.js";
import {
  modelInvocationTraces,
  readSnapshots,
  waitForSessionExecutionEvents,
} from "./persistence-audit.js";
import { readE2eCredentials } from "../fixtures/auth.fixture.js";
import { PROTOCOL_TIMEOUTS } from "./protocol-timeouts.js";
import {
  assertCommandChain,
  assertContinuation,
  assertTurnLifecycle,
  commandsForSession,
  waitForCommand,
  waitForLifecycle,
} from "./scenario-assertions.js";

export function uniquePrompt(testInfo, purpose = "protocol") {
  return `[PBE:${testInfo.testId}:${Date.now()}] ${purpose}`;
}

export async function waitForTurnModelInvocation(sessionId, turnScopeId) {
  const { userId } = readE2eCredentials();
  await waitForSessionExecutionEvents(
    userId,
    sessionId,
    (records) =>
      modelInvocationTraces(records).some(
        (record) => record.sessionId === sessionId && record.turnScopeId === turnScopeId,
      ),
    { timeoutMs: PROTOCOL_TIMEOUTS.model },
  );
}

export async function stopAfterModelInvocation(page, sessionId, turnScopeId) {
  await waitForTurnModelInvocation(sessionId, turnScopeId);
  await stopActiveTurn(page);
}

export async function sendAndStop({ page, capture, sessionId, prompt, attachment = null }) {
  const beforeCommands = commandsForSession(capture, sessionId).length;
  if (attachment) await addAttachment(page, attachment);
  await sendMessage(page, prompt);
  const send = await waitForCommand(capture, sessionId, "turn.send", beforeCommands);
  const processing = await waitForLifecycle(
    capture,
    sessionId,
    "turn.processing_started",
    0,
    send.identity.turnScopeId,
  );
  const authoritativeSend = {
    ...send,
    identity: { ...send.identity, dialogProcessId: processing.dialogProcessId },
  };
  await stopAfterModelInvocation(page, sessionId, send.identity.turnScopeId);
  const stop = await waitForCommand(capture, sessionId, "turn.stop", beforeCommands);
  await waitForLifecycle(capture, sessionId, "turn.stop_completed", 0, send.identity.turnScopeId);
  assertCommandChain(capture, sessionId);
  await assertTurnLifecycle(capture, sessionId, send.identity.turnScopeId);
  assertStopCommandIdentity(stop, authoritativeSend.identity);
  return { send: authoritativeSend, stop };
}

export async function continueAndStop({ page, capture, sessionId, previous, prompt }) {
  const beforeCommands = commandsForSession(capture, sessionId).length;
  await sendMessage(page, prompt);
  const next = await waitForCommand(capture, sessionId, "turn.continue", beforeCommands);
  assertContinuation(previous, next);
  const processing = await waitForLifecycle(
    capture,
    sessionId,
    "turn.processing_started",
    0,
    next.identity.turnScopeId,
  );
  await stopAfterModelInvocation(page, sessionId, next.identity.turnScopeId);
  await waitForCommand(capture, sessionId, "turn.stop", beforeCommands);
  await waitForLifecycle(capture, sessionId, "turn.stop_completed", 0, next.identity.turnScopeId);
  await assertTurnLifecycle(capture, sessionId, next.identity.turnScopeId);
  return { ...next, identity: { ...next.identity, dialogProcessId: processing.dialogProcessId } };
}

export async function assertPersistedSnapshots(userId, sessionId, count) {
  const snapshots = await readSnapshots(userId, sessionId);
  expect(snapshots).toHaveLength(count);
  snapshots.forEach(assertModelMessageSnapshot);
  return snapshots;
}

export function expectedSnapshotIdentity(userId, identity) {
  return normalizeSnapshotIdentity({ ...identity, userId });
}

export async function resendAndStop({
  page,
  capture,
  sessionId,
  content,
  attachment = null,
  removeAttachments = false,
}) {
  const beforeCommands = commandsForSession(capture, sessionId).length;
  await editLatestUserMessage(page, content, { attachment, removeAttachments });
  const resend = await waitForCommand(capture, sessionId, "turn.resend", beforeCommands);
  const processing = await waitForLifecycle(
    capture,
    sessionId,
    "turn.processing_started",
    0,
    resend.identity.turnScopeId,
  );
  expect(resend.identity.dialogProcessId).toBeTruthy();
  expect(processing.dialogProcessId).toBe(resend.identity.dialogProcessId);
  await stopAfterModelInvocation(page, sessionId, resend.identity.turnScopeId);
  await waitForLifecycle(capture, sessionId, "turn.stop_completed", 0, resend.identity.turnScopeId);
  await assertTurnLifecycle(capture, sessionId, resend.identity.turnScopeId);
  return resend;
}
