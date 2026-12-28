/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { SESSION_ERROR_CODE } from "@noobot/session-protocol";
import { createInteractionResponseCommand } from "../src/commands.js";
import { INTERACTION_IDENTITY } from "./helpers/command-identity.js";
import {
  AGENT_CHANNEL_STATE,
  AGENT_CHANNEL_STATE_SCOPE,
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  AGENT_TRANSPORT_NON_ENVELOPE_EVENT_KIND,
  classifyAgentTransportNonEnvelopeEvent,
  createAgentCommandReceipt,
  matchesAgentCommandResult,
  createAgentCommandRejection,
  validateAgentCommandRejection,
  createAgentTransportError,
  validateAgentTransportError,
  AGENT_TRANSPORT_ERROR_CODE,
  createAgentChannelState,
  createAgentChannelFrame,
  createAgentDirectFrame,
  parseAgentTransportFrame,
  parseAgentUpstreamFrame,
  validateAgentChannelState,
  hasAgentTransportNonEnvelopePayloadContract,
  validateAgentTransportNonEnvelopePayload,
  isInFlightAgentChannelState,
  isTerminalAgentChannelState,
} from "../src/events.js";

test("upstream frames retain explicit persistence scope without exposing it to clients", () => {
  const persistenceScope = {
    scopeId: "agent:child",
    parentSessionId: "parent",
    relativeDir: "runtime/agent/session/child",
    allowedRoot: "runtime/agent/session",
  };
  const frame = { event: "turn_lifecycle", data: {}, persistenceScope };
  assert.deepEqual(parseAgentUpstreamFrame(frame), frame);
  assert.ok(Object.isFrozen(parseAgentUpstreamFrame(frame).persistenceScope));
  assert.deepEqual(parseAgentUpstreamFrame({ ...frame, persistenceScope: null }), {
    ...frame,
    persistenceScope: null,
  });
  assert.throws(() => parseAgentUpstreamFrame({ ...frame, persistenceScope: {} }), TypeError);
  assert.throws(() => parseAgentUpstreamFrame({ ...frame, extra: true }), TypeError);
  assert.throws(
    () => parseAgentTransportFrame({ ...frame, channelSessionId: "parent" }),
    TypeError,
  );
});

test("interaction receipts have one direct route and a complete, derived identity", () => {
  const command = createInteractionResponseCommand({
    identity: INTERACTION_IDENTITY,
    interaction: { requestId: "r1", response: {} },
  });
  const event = AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT;
  const data = createAgentCommandReceipt({
    command,
    outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
    occurredAt: new Date().toISOString(),
  });
  assert.deepEqual(parseAgentTransportFrame({ event, data }), { event, data });
  assert.equal(matchesAgentCommandResult(command, data), true);
  for (const override of [
    { commandType: "stop" },
    { commandId: "interaction:another" },
    { identity: { ...data.identity, sessionId: "another" } },
    { identity: { ...data.identity, turnScopeId: "another" } },
    { identity: { ...data.identity, dialogProcessId: "another" } },
  ]) {
    assert.equal(matchesAgentCommandResult(command, { ...data, ...override }), false);
  }
  assert.throws(
    () => parseAgentTransportFrame({ event, data, channelSessionId: "session-1" }),
    /direct_event_sent_on_channel/,
  );
  for (const patch of [
    { commandId: "interaction:" },
    { commandId: "turn:r1" },
    { identity: { sessionId: "session-1" } },
    { outcome: AGENT_COMMAND_RECEIPT_OUTCOME.REBOUND },
    { outcome: AGENT_COMMAND_RECEIPT_OUTCOME.STOPPED },
  ]) {
    assert.throws(() => parseAgentUpstreamFrame({ event, data: { ...data, ...patch } }), TypeError);
  }
});

test("every channel state belongs to exactly one of terminal or in-flight", () => {
  const terminal = ["no_conversation", "completed", "user_stopped", "error", "expired"];
  const inFlight = ["sending", "interaction_pending", "stopping", "reconnecting"];
  assert.deepEqual([...terminal, ...inFlight].sort(), Object.values(AGENT_CHANNEL_STATE).sort());
  for (const state of terminal) {
    assert.equal(isTerminalAgentChannelState(state), true, state);
    assert.equal(isInFlightAgentChannelState(state), false, state);
  }
  for (const state of inFlight) {
    assert.equal(isInFlightAgentChannelState(state), true, state);
    assert.equal(isTerminalAgentChannelState(state), false, state);
  }
  for (const state of ["cancelled", " completed", "COMPLETED", "", undefined]) {
    assert.equal(isTerminalAgentChannelState(state), false, String(state));
    assert.equal(isInFlightAgentChannelState(state), false, String(state));
  }
});

test("non-envelope events are classified by the protocol and unregistered names are not", () => {
  const kind = AGENT_TRANSPORT_NON_ENVELOPE_EVENT_KIND;
  for (const eventName of [
    AGENT_TRANSPORT_EVENT.ERROR,
    AGENT_TRANSPORT_EVENT.CHANNEL_ERROR,
    AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
    AGENT_TRANSPORT_EVENT.COMMAND_REJECTED,
    AGENT_TRANSPORT_EVENT.CHANNEL_STATE,
  ]) {
    assert.equal(classifyAgentTransportNonEnvelopeEvent(eventName), kind.EXACT_PAYLOAD, eventName);
  }
  for (const eventName of [
    AGENT_TRANSPORT_EVENT.READY,
    AGENT_TRANSPORT_EVENT.RECONNECT_DATA,
    AGENT_TRANSPORT_EVENT.RECONNECT_COMPLETE,
  ]) {
    assert.equal(classifyAgentTransportNonEnvelopeEvent(eventName), kind.DIRECT_CONTROL, eventName);
  }
  for (const eventName of ["turn_committed", "turn_attachments_bound"]) {
    assert.equal(
      classifyAgentTransportNonEnvelopeEvent(eventName),
      kind.SESSION_RECEIPT,
      eventName,
    );
  }
  for (const eventName of [
    "message_event",
    "attachment_lifecycle",
    "",
    " channel_state",
    undefined,
  ]) {
    assert.equal(classifyAgentTransportNonEnvelopeEvent(eventName), "", String(eventName));
  }
});

test("non-envelope payload contract covers exact payloads and session receipts only", () => {
  for (const eventName of ["turn_committed", "turn_attachments_bound"]) {
    const validation = validateAgentTransportNonEnvelopePayload(eventName, {});
    assert.equal(validation.valid, false, eventName);
    assert.ok(validation.errors.includes("session_id_missing"), eventName);
  }
  assert.equal(
    validateAgentTransportNonEnvelopePayload(AGENT_TRANSPORT_EVENT.ERROR, {}).valid,
    false,
  );
  assert.equal(hasAgentTransportNonEnvelopePayloadContract("turn_committed"), true);
  assert.equal(
    hasAgentTransportNonEnvelopePayloadContract(AGENT_TRANSPORT_EVENT.CHANNEL_STATE),
    true,
  );
  for (const eventName of [AGENT_TRANSPORT_EVENT.READY, "message_event", "done"]) {
    assert.equal(hasAgentTransportNonEnvelopePayloadContract(eventName), false, eventName);
    assert.throws(
      () => validateAgentTransportNonEnvelopePayload(eventName, {}),
      /no non-envelope payload contract/,
      eventName,
    );
  }
});

test("channel frame keeps routing identity separate from authoritative data", () => {
  const data = Object.freeze({ eventType: "attachment.parsed" });
  const frame = createAgentChannelFrame({
    event: "attachment_lifecycle",
    data,
    channelSessionId: "session-1",
  });

  assert.equal(frame.data, data);
  assert.equal(frame.channelSessionId, "session-1");
  assert.deepEqual(parseAgentTransportFrame(JSON.parse(JSON.stringify(frame))), frame);
});

test("channel frame requires a canonical channel session", () => {
  for (const channelSessionId of [undefined, "", " session-1"]) {
    assert.throws(
      () => createAgentChannelFrame({ event: "attachment_lifecycle", data: {}, channelSessionId }),
      /missing_channel_session_id/,
    );
  }
});

test("direct frame only carries transport-owned events", () => {
  const frame = createAgentDirectFrame({ event: AGENT_TRANSPORT_EVENT.READY, data: {} });
  assert.deepEqual(Object.keys(frame), ["event", "data"]);
  assert.throws(
    () => createAgentDirectFrame({ event: "attachment_lifecycle", data: {} }),
    /channel_event_sent_direct:attachment_lifecycle/,
  );
  assert.throws(
    () => parseAgentTransportFrame({ event: "attachment_lifecycle", data: {} }),
    /channel_event_sent_direct/,
  );
});

test("channel frame rejects transport-owned direct events", () => {
  assert.throws(
    () =>
      createAgentChannelFrame({
        event: AGENT_TRANSPORT_EVENT.READY,
        data: {},
        channelSessionId: "session-1",
      }),
    /direct_event_sent_on_channel:transport_ready/,
  );
  assert.throws(
    () =>
      parseAgentTransportFrame({
        event: AGENT_TRANSPORT_EVENT.RECONNECT_COMPLETE,
        data: {},
        channelSessionId: "session-1",
      }),
    /direct_event_sent_on_channel/,
  );
});

test("command receipts travel only on channel frames and rejections only direct", () => {
  const receipt = createAgentCommandReceipt({
    command: { commandId: "command-1", commandType: "send", identity: { sessionId: "session-1" } },
    outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
    occurredAt: "2026-01-01T00:00:00.000Z",
  });
  assert.throws(
    () => createAgentDirectFrame({ event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT, data: receipt }),
    /channel_event_sent_direct:transport_command_receipt/,
  );
  const rejection = createAgentCommandRejection({
    command: {
      commandId: "command-1",
      commandType: "send",
      identity: { sessionId: "session-1", parentSessionId: "", turnScopeId: "" },
    },
    error: { code: "PERMISSION_DENIED", message: "permission denied" },
    occurredAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(rejection.identity, { sessionId: "session-1" });
  assert.equal(Object.hasOwn(rejection, "outcome"), false);
  assert.throws(
    () =>
      createAgentChannelFrame({
        event: AGENT_TRANSPORT_EVENT.COMMAND_REJECTED,
        data: rejection,
        channelSessionId: "session-1",
      }),
    /direct_event_sent_on_channel:transport_command_rejected/,
  );
  assert.equal(
    createAgentDirectFrame({ event: AGENT_TRANSPORT_EVENT.COMMAND_REJECTED, data: rejection }).data,
    rejection,
  );
});

test("command rejection requires canonical command, session and error facts", () => {
  const command = { commandId: "command-1", commandType: "send", identity: { sessionId: "s" } };
  assert.throws(
    () =>
      createAgentCommandRejection({
        command,
        error: { code: "", message: "m" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    /missing_rejection_code/,
  );
  assert.deepEqual(
    validateAgentCommandRejection({
      ...createAgentCommandRejection({
        command,
        error: { code: "c", message: "m" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
      outcome: "failed",
    }).errors,
    ["unknown_rejection_field:outcome"],
  );
  assert.deepEqual(
    validateAgentCommandRejection({
      ...createAgentCommandRejection({
        command,
        error: { code: "c", message: "m" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
      identity: { sessionId: " s" },
    }).errors,
    ["invalid_rejection_identity_field:sessionId", "missing_session_id"],
  );
});

test("transport error carries an enumerated code and projects canonical identity", () => {
  const occurredAt = "2026-01-01T00:00:00.000Z";
  const errorEvent = createAgentTransportError({
    code: AGENT_TRANSPORT_ERROR_CODE.UPSTREAM_UNAVAILABLE,
    message: "upstream unavailable",
    identity: { sessionId: "s", turnScopeId: "", parentSessionId: "p" },
    occurredAt,
  });
  assert.deepEqual(errorEvent.identity, { sessionId: "s" });
  assert.throws(
    () =>
      createAgentTransportError({
        code: "agentProxy upstream is unavailable",
        message: "m",
        identity: {},
        occurredAt,
      }),
    /invalid_transport_error_code/,
  );
  assert.deepEqual(validateAgentTransportError({ ...errorEvent, commandId: "c" }).errors, [
    "unknown_transport_error_field:commandId",
  ]);
  assert.deepEqual(validateAgentTransportError({ ...errorEvent, message: " m" }).errors, [
    "missing_transport_error_message",
  ]);
  assert.deepEqual(
    validateAgentTransportError({ ...errorEvent, identity: { sessionId: "" } }).errors,
    ["invalid_transport_error_identity_field:sessionId"],
  );
});

test("version conflict command results carry the authoritative current version only", () => {
  const command = { commandId: "command-1", commandType: "send", identity: { sessionId: "s" } };
  const occurredAt = "2026-01-01T00:00:00.000Z";
  const conflict = { code: SESSION_ERROR_CODE.AGGREGATE_VERSION_CONFLICT, message: "m" };
  const receipt = createAgentCommandReceipt({
    command,
    outcome: AGENT_COMMAND_RECEIPT_OUTCOME.FAILED,
    error: { ...conflict, currentVersion: 3 },
    occurredAt,
  });
  assert.deepEqual(receipt.error, { ...conflict, currentVersion: 3 });
  const rejection = createAgentCommandRejection({
    command,
    error: { ...conflict, currentVersion: 0 },
    occurredAt,
  });
  assert.deepEqual(rejection.error, { ...conflict, currentVersion: 0 });
  for (const currentVersion of [undefined, null, "3", -1, 1.5]) {
    assert.throws(
      () =>
        createAgentCommandReceipt({
          command,
          outcome: AGENT_COMMAND_RECEIPT_OUTCOME.FAILED,
          error: { ...conflict, currentVersion },
          occurredAt,
        }),
      /invalid_receipt_current_version/,
    );
  }
  assert.throws(
    () =>
      createAgentCommandRejection({
        command,
        error: { code: "c", message: "m", currentVersion: 3 },
        occurredAt,
      }),
    /unexpected_rejection_current_version/,
  );
});

test("command receipt outcome is matched exactly without case folding", () => {
  assert.throws(
    () =>
      createAgentCommandReceipt({
        command: {
          commandId: "command-1",
          commandType: "send",
          identity: { sessionId: "session-1" },
        },
        outcome: "Completed",
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    /invalid_outcome/,
  );
});

test("transport frame rejects missing event, non-object data and unknown fields", () => {
  assert.throws(() => createAgentDirectFrame({ event: "", data: {} }), /missing_transport_event/);
  assert.throws(
    () => createAgentDirectFrame({ event: AGENT_TRANSPORT_EVENT.READY, data: [] }),
    /invalid_transport_event_data/,
  );
  assert.throws(
    () => parseAgentTransportFrame({ event: AGENT_TRANSPORT_EVENT.READY, data: {}, seq: 1 }),
    /unknown_transport_frame_field:seq/,
  );
});

const channelStateBase = Object.freeze({
  sessionId: "session-1",
  sourceEvent: "init",
  seq: 0,
  createdAtMs: 1000,
  updatedAtMs: 1000,
});

test("session channel state carries no turn identity", () => {
  const channelState = createAgentChannelState({
    ...channelStateBase,
    scope: AGENT_CHANNEL_STATE_SCOPE.SESSION,
    state: AGENT_CHANNEL_STATE.NO_CONVERSATION,
  });
  assert.equal(channelState.scope, "session");
  assert.equal("turnScopeId" in channelState, false);
  assert.deepEqual(validateAgentChannelState({ ...channelState, turnScopeId: "turn-1" }).errors, [
    "session_channel_state_has_turnScopeId",
  ]);
});

test("turn channel state requires turnScopeId as its owner key", () => {
  const channelState = createAgentChannelState({
    ...channelStateBase,
    scope: AGENT_CHANNEL_STATE_SCOPE.TURN,
    turnScopeId: "turn-1",
    dialogProcessId: "dp-1",
    state: AGENT_CHANNEL_STATE.INTERACTION_PENDING,
    requestId: "req-1",
  });
  assert.equal(channelState.turnScopeId, "turn-1");
  assert.throws(
    () =>
      createAgentChannelState({
        ...channelStateBase,
        scope: AGENT_CHANNEL_STATE_SCOPE.TURN,
        state: AGENT_CHANNEL_STATE.SENDING,
      }),
    /missing_channel_state_turn_scope_id/,
  );
});

test("channel state rejects unknown fields, states and scopes", () => {
  const result = validateAgentChannelState({
    protocolVersion: 1,
    scope: "conversation",
    sessionId: "session-1",
    state: "running",
    sourceEvent: "init",
    seq: 0,
    createdAtMs: 1000,
    updatedAtMs: 1000,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(result.errors, [
    "unknown_channel_state_field:createdAt",
    "invalid_channel_state",
    "invalid_channel_state_scope",
  ]);
});

test("frames validate transport-owned payloads at the boundary", () => {
  const validError = createAgentTransportError({
    code: AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED,
    message: "reconnect failed",
    identity: { sessionId: "s-1" },
    occurredAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(
    parseAgentTransportFrame({ event: AGENT_TRANSPORT_EVENT.ERROR, data: validError }).data,
    validError,
  );
  assert.throws(
    () =>
      parseAgentTransportFrame({
        event: AGENT_TRANSPORT_EVENT.ERROR,
        data: { ...validError, code: "replayed_failure" },
      }),
    /invalid_transport_error_code/,
  );
  assert.throws(
    () =>
      parseAgentTransportFrame({
        event: AGENT_TRANSPORT_EVENT.CHANNEL_STATE,
        data: { protocolVersion: 1, sessionId: "s-1" },
        channelSessionId: "s-1",
      }),
    /invalid_channel_state/,
  );
  assert.throws(
    () =>
      createAgentChannelFrame({
        event: AGENT_TRANSPORT_EVENT.CHANNEL_ERROR,
        data: { ...validError, message: "" },
        channelSessionId: "s-1",
      }),
    /missing_transport_error_message/,
  );
});
