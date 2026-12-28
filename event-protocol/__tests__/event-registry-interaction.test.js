/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_AUTHORITY,
  EVENT_FAMILY,
  EVENT_REDUCER_TARGET,
  createInteractionAuthority,
  getEventFamily,
  validateInteractionAuthority,
  validateInteractionRequestPayload,
  validateInteractionResponsePayload,
  INTERACTION_LIFECYCLE,
  isTerminalInteractionLifecycle,
  createEventEnvelope,
  createTurnLifecycleEventEnvelope,
  readProtocolEventPayload,
  readProtocolEventReducerInput,
  projectProtocolEventReducerInput,
  validateProtocolEvent,
} from "../src/index.js";
import {
  createTurnLifecycleEnvelope,
  TURN_EVENT,
  TURN_LIFECYCLE_WIRE_EVENT,
  TURN_PHASE,
  TURN_STATE,
} from "@noobot/session-protocol";

test("interaction authority is one strict Session and Turn routing protocol", () => {
  const source = {
    session: {
      userId: "user-1",
      sessionId: "child-session",
      parentSessionId: "root-session",
    },
    turn: { dialogProcessId: "child-dialog", turnScopeId: "child-turn" },
    persistenceScope: {
      scopeId: "agent:child-execution",
      parentSessionId: "root-session",
      relativeDir: "runtime/agent/session/child-session",
      allowedRoot: "runtime/agent/session",
    },
  };

  const validation = validateInteractionAuthority(source);
  assert.equal(validation.valid, true);
  assert.deepEqual(validation.authority, createInteractionAuthority(source));
  assert.equal(Object.isFrozen(validation.authority), true);
  assert.equal(Object.isFrozen(validation.authority.persistenceScope), true);
});

test("interaction authority rejects alternate shapes and conflicting persistence routing", () => {
  const source = {
    session: {
      userId: "user-1",
      sessionId: "child-session",
      parentSessionId: "root-session",
    },
    turn: { dialogProcessId: "child-dialog", turnScopeId: "child-turn" },
    persistenceScope: {
      scopeId: "agent:child-execution",
      parentSessionId: "different-root",
      relativeDir: "runtime/agent/session/child-session",
      allowedRoot: "runtime/agent/session",
      legacyPath: "runtime/legacy",
    },
    sessionId: "legacy-flat-session",
  };

  assert.deepEqual(validateInteractionAuthority(source).errors, [
    "unknown_interaction_authority_field",
    "unknown_persistence_scope_field",
  ]);
  assert.deepEqual(
    validateInteractionAuthority({
      session: source.session,
      turn: source.turn,
      persistenceScope: { scopeId: "agent:child-execution" },
    }).errors,
    ["incomplete_persistence_scope"],
  );
  const { legacyPath: _legacyPath, ...conflictingScope } = source.persistenceScope;
  const conflicting = validateInteractionAuthority({
    session: source.session,
    turn: source.turn,
    persistenceScope: conflictingScope,
  });
  assert.deepEqual(conflicting.errors, ["persistence_scope_parent_mismatch"]);
  assert.equal(conflicting.authority, undefined);
  assert.deepEqual(
    validateInteractionAuthority({ session: source.session, turn: source.turn }).errors,
    ["missing_persistence_scope"],
  );
  assert.throws(
    () => createInteractionAuthority({ session: source.session, turn: source.turn }),
    (error) => error.code === "SESSION_PERSISTENCE_SCOPE_INVALID",
  );
});

test("event family registry delegates authoritative domain events only", () => {
  const interaction = getEventFamily(EVENT_FAMILY.INTERACTION_REQUEST);
  assert.equal(interaction.authority, EVENT_AUTHORITY.AUTHORITATIVE);
  assert.equal(interaction.reducerTarget, EVENT_REDUCER_TARGET.INTERACTION);
});

test("protocol payload reader validates wire identity and returns the canonical domain fact", () => {
  const payload = createTurnLifecycleEnvelope({
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: "event-1",
    updatedAt: "2026-01-01T00:00:00.000Z",
    commandId: "command-1",
    sessionId: "session-1",
    turnScopeId: "turn-1",
    presentationMessageId: "presentation-1",
    dialogProcessId: "dialog-1",
    parentSessionId: "",
    revision: 2,
    sequence: 2,
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
  });
  const envelope = createTurnLifecycleEventEnvelope(payload, {
    producer: { type: "test", id: "event-registry" },
  });

  assert.equal(
    readProtocolEventPayload(envelope, {
      wireEvent: TURN_LIFECYCLE_WIRE_EVENT,
      family: EVENT_FAMILY.TURN_LIFECYCLE,
    }).payload,
    payload,
  );
  assert.deepEqual(
    readProtocolEventPayload(envelope, {
      wireEvent: "message_event",
      family: EVENT_FAMILY.TURN_LIFECYCLE,
    }).errors,
    ["transport_event_identity_mismatch"],
  );
  assert.deepEqual(
    readProtocolEventPayload(envelope, {
      wireEvent: TURN_LIFECYCLE_WIRE_EVENT,
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
    }).errors,
    ["event_family_mismatch"],
  );
});

test("event family declares the exact reducer input projection", () => {
  const turnPayload = createTurnLifecycleEnvelope({
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: "event-reducer-1",
    updatedAt: "2026-01-01T00:00:00.000Z",
    commandId: "command-reducer-1",
    sessionId: "session-reducer-1",
    turnScopeId: "turn-reducer-1",
    presentationMessageId: "presentation-reducer-1",
    dialogProcessId: "dialog-reducer-1",
    parentSessionId: "",
    revision: 2,
    sequence: 2,
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
  });
  const turnEnvelope = createTurnLifecycleEventEnvelope(turnPayload, {
    producer: { type: "test", id: "event-reducer" },
  });

  assert.equal(readProtocolEventReducerInput(turnEnvelope).input, turnPayload);
  assert.equal(projectProtocolEventReducerInput(turnEnvelope), turnPayload);
  assert.equal(getEventFamily(EVENT_FAMILY.ATTACHMENT_LIFECYCLE).reducerInput, "envelope");
  assert.equal(getEventFamily(EVENT_FAMILY.INTERACTION_REQUEST).reducerInput, "identity_payload");
  assert.equal(getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).reducerInput, "envelope");
  assert.equal(getEventFamily(EVENT_FAMILY.WORKFLOW_RUNTIME).reducerInput, "envelope");
});

test("interaction reducer input combines the canonical envelope identity with its payload", () => {
  const envelope = createEventEnvelope({
    family: EVENT_FAMILY.INTERACTION_REQUEST,
    schemaVersion: getEventFamily(EVENT_FAMILY.INTERACTION_REQUEST).schemaVersion,
    identity: {
      eventId: "interaction-event-1",
      eventType: "interaction_request",
      sessionId: "session-authority",
      turnScopeId: "turn-authority",
    },
    causality: {},
    ordering: { domain: "interaction", scopeId: "request-1", sequence: 1 },
    producer: { type: "test", id: "interaction-reducer" },
    occurredAt: "2026-08-18T00:00:00.000Z",
    payload: {
      requestId: "request-1",
      dialogProcessId: "dialog-1",
      content: "confirm",
      lifecycle: "pending",
    },
  });

  assert.deepEqual(
    projectProtocolEventReducerInput(envelope),
    readProtocolEventReducerInput(envelope).input,
  );
  assert.deepEqual(readProtocolEventReducerInput(envelope).input, {
    requestId: "request-1",
    dialogProcessId: "dialog-1",
    content: "confirm",
    lifecycle: "pending",
    sessionId: "session-authority",
    turnScopeId: "turn-authority",
  });
});

test("interaction envelope requires canonical turn scope and request-scoped ordering", () => {
  const build = (identity, ordering) =>
    createEventEnvelope({
      family: EVENT_FAMILY.INTERACTION_REQUEST,
      schemaVersion: getEventFamily(EVENT_FAMILY.INTERACTION_REQUEST).schemaVersion,
      identity: {
        eventId: "interaction-event-1",
        eventType: "interaction_request",
        sessionId: "session-authority",
        turnScopeId: "turn-authority",
        ...identity,
      },
      causality: {},
      ordering: { domain: "interaction", scopeId: "request-1", sequence: 1, ...ordering },
      producer: { type: "test", id: "interaction-envelope" },
      occurredAt: "2026-08-18T00:00:00.000Z",
      payload: {
        requestId: "request-1",
        dialogProcessId: "dialog-1",
        content: "confirm",
        lifecycle: "pending",
      },
    });

  assert.equal(validateProtocolEvent(build({}, {})).valid, true);
  assert.deepEqual(validateProtocolEvent(build({ turnScopeId: " turn-authority " }, {})).errors, [
    "missing_turn_scope_id",
  ]);
  assert.deepEqual(validateProtocolEvent(build({}, { scopeId: "request-2" })).errors, [
    "sequence_scope_mismatch",
  ]);
});

test("interaction lifecycle is canonical and terminal states require resolvedBy", () => {
  assert.equal(INTERACTION_LIFECYCLE.FAILED, "failed");
  assert.equal(isTerminalInteractionLifecycle("failed"), true);
  assert.equal(isTerminalInteractionLifecycle("pending"), false);
  const base = {
    requestId: "request-1",
    sessionId: "session-1",
    dialogProcessId: "process-1",
    turnScopeId: "turn-1",
    interactionType: "approval",
  };
  assert.equal(validateInteractionRequestPayload({ ...base, lifecycle: "failed" }).valid, false);
  assert.equal(
    validateInteractionRequestPayload({ ...base, lifecycle: "failed", resolvedBy: "system" }).valid,
    true,
  );
});

test("interaction request requires stable identity and a complete payload", () => {
  const base = {
    requestId: "request-1",
    sessionId: "session-1",
    dialogProcessId: "process-1",
    turnScopeId: "turn-1",
    interactionType: "approval",
  };
  assert.equal(validateInteractionRequestPayload(base).valid, true);
  assert.equal(validateInteractionRequestPayload({ ...base, requestId: "" }).valid, false);
  for (const field of ["requestId", "dialogProcessId"]) {
    const invalid = { ...base, [field]: " padded " };
    assert.equal(validateInteractionRequestPayload(invalid).valid, false);
    assert.equal(validateInteractionResponsePayload(invalid).valid, false);
  }
  assert.equal(validateInteractionRequestPayload({ ...base, interactionType: "" }).valid, false);
  assert.equal(
    validateInteractionRequestPayload({
      requestId: "request-1",
      sessionId: "session-1",
      dialogProcessId: "process-1",
      turnScopeId: "turn-1",
    }).valid,
    false,
  );
  assert.equal(validateInteractionRequestPayload({ ...base, timeoutMs: 0 }).valid, false);
  assert.equal(validateInteractionRequestPayload({ ...base, timeoutMs: 1000 }).valid, true);
  assert.deepEqual(validateInteractionRequestPayload({ ...base, ackMode: "manual" }).errors, [
    "retired_interaction_ack_mode",
  ]);
});

test("interaction payload validators return the registry {valid, errors} shape", () => {
  const base = {
    requestId: "request-1",
    dialogProcessId: "process-1",
    interactionType: "approval",
  };
  assert.deepEqual(validateInteractionRequestPayload(base), { valid: true, errors: [] });
  assert.deepEqual(validateInteractionRequestPayload(null), {
    valid: false,
    errors: ["payload_not_object"],
  });
  assert.deepEqual(validateInteractionRequestPayload({ interactionType: "approval" }), {
    valid: false,
    errors: ["missing_request_id", "missing_dialog_process_id"],
  });
  assert.deepEqual(validateInteractionRequestPayload({ ...base, timeoutMs: 0 }), {
    valid: false,
    errors: ["invalid_timeout_ms"],
  });
  assert.deepEqual(validateInteractionResponsePayload({ requestId: "request-1" }), {
    valid: false,
    errors: ["missing_dialog_process_id"],
  });
  assert.deepEqual(validateInteractionResponsePayload(undefined), {
    valid: false,
    errors: ["payload_not_object"],
  });
});

test("turn lifecycle envelope causality must equal the payload causality", () => {
  const payload = createTurnLifecycleEnvelope({
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: "event-causality-1",
    updatedAt: "2026-01-01T00:00:00.000Z",
    commandId: "command-causality-1",
    causationId: "cause-causality-1",
    correlationId: "turn-causality-1",
    sessionId: "session-causality-1",
    turnScopeId: "turn-causality-1",
    presentationMessageId: "presentation-causality-1",
    dialogProcessId: "dialog-causality-1",
    parentSessionId: "",
    revision: 2,
    sequence: 2,
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
  });
  const envelopeWith = (causality) =>
    createEventEnvelope({
      family: EVENT_FAMILY.TURN_LIFECYCLE,
      schemaVersion: getEventFamily(EVENT_FAMILY.TURN_LIFECYCLE).schemaVersion,
      identity: {
        eventId: payload.eventId,
        eventType: TURN_LIFECYCLE_WIRE_EVENT,
        sessionId: payload.sessionId,
        turnScopeId: payload.turnScopeId,
      },
      causality,
      ordering: { domain: "session", scopeId: payload.sessionId, sequence: 2, revision: 2 },
      producer: { type: "test", id: "event-registry" },
      occurredAt: payload.occurredAt,
      payload,
    });
  const exact = {
    commandId: payload.commandId,
    causationId: payload.causationId,
    correlationId: payload.correlationId,
  };

  assert.equal(validateProtocolEvent(envelopeWith(exact)).valid, true);
  assert.deepEqual(validateProtocolEvent(envelopeWith({ ...exact, commandId: "" })).errors, [
    "missing_command_id",
    "lifecycle_causality_commandId_mismatch",
  ]);
  assert.deepEqual(
    validateProtocolEvent(envelopeWith({ ...exact, commandId: "command-other" })).errors,
    ["lifecycle_causality_commandId_mismatch"],
  );
  assert.deepEqual(
    validateProtocolEvent(envelopeWith({ ...exact, causationId: "", correlationId: "x" })).errors,
    ["lifecycle_causality_causationId_mismatch", "lifecycle_causality_correlationId_mismatch"],
  );
});
