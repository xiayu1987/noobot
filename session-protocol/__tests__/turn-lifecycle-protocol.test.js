/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { turnRecord } from "./helpers/turn-record.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  TURN_EVENT,
  TURN_PHASE,
  TURN_RECOVERY_ACTION,
  TURN_STATE,
  TURN_TERMINAL_FIXED_DESCRIPTION,
  createTurnLifecycleEnvelope,
  createTurnLifecycleSnapshot,
  createTurnLifecycleReceipt,
  createTurnTerminalResolution,
  deriveAuthoritativeTurnCapabilities,
  deriveTurnEventType,
  validateTurnLifecycleEnvelope,
  validateTurnLifecycleSnapshot,
  validateTurnLifecycleReceipt,
  validateTurnTerminalResolution,
  validateSessionProvisionIntent,
} from "@noobot/session-protocol";

const productionTurn = (turn) => turnRecord({ ...turn });
const snapshotInput = (input) => ({
  activeTurnScopeId: "",
  activeTurn: null,
  recentTerminalTurns: [],
  replacedTurns: [],
  unchanged: false,
  recovery: TURN_RECOVERY_ACTION.NONE,
  generatedAt: "2026-08-02T10:00:00.000Z",
  ...input,
});

test("snapshot runtime diagnostics do not depend on preceding invalid records", () => {
  const activeTurn = productionTurn({ sessionId: "s1", capabilities: { canStop: "yes" } });
  const snapshot = {
    protocolVersion: 2,
    eventType: TURN_EVENT.SNAPSHOT,
    commandId: "snapshot-1",
    sessionId: "s1",
    sequence: 1,
    ...snapshotInput({ activeTurn, activeTurnScopeId: activeTurn.turnScopeId }),
  };
  for (const records of [[], [null]]) {
    const result = validateTurnLifecycleSnapshot({ ...snapshot, recentTerminalTurns: records });
    assert.equal(result.valid, false);
    assert.ok(result.errors.includes("invalid_runtime_capabilities"));
  }
  const result = validateTurnLifecycleSnapshot({
    ...snapshot,
    activeTurn: null,
    activeTurnScopeId: "",
    recentTerminalTurns: [null, activeTurn],
  });
  assert.ok(result.errors.includes("invalid_snapshot_turn"));
  assert.ok(result.errors.includes("invalid_runtime_capabilities"));
});

test("turn lifecycle event type is derived from authoritative state", () => {
  assert.equal(deriveTurnEventType(TURN_STATE.COMPLETED), TURN_EVENT.COMPLETED);
  assert.equal(deriveTurnEventType(TURN_STATE.STOP_COMPLETED), TURN_EVENT.STOP_COMPLETED);
  assert.equal(
    deriveTurnEventType(TURN_STATE.ACTION_REQUESTING, { action: "stop" }),
    TURN_EVENT.STOP_ACCEPTED,
  );
  assert.equal(deriveTurnEventType(TURN_STATE.PROCESSING_FAILED), TURN_EVENT.FAILED);
});

test("terminal resolution binds terminal state to the committed Session aggregate version", () => {
  const resolution = createTurnTerminalResolution({
    generatedAt: "2026-08-02T10:00:00.000Z",
    commandId: "resolve-terminal-version",
    sessionId: "session-terminal-version",
    turnScopeId: "turn-terminal-version",
    resolved: true,
    aggregateVersion: 12,
    turn: productionTurn({
      sessionId: "session-terminal-version",
      turnScopeId: "turn-terminal-version",
      state: TURN_STATE.STOP_COMPLETED,
      finishedAt: "2026-08-02T10:00:00.000Z",
      phase: TURN_PHASE.STOP,
      revision: 5,
      sequence: 5,
      terminalStatus: {
        turnScopeId: "turn-terminal-version",
        status: "user_stopped",
        reason: "user_stop",
        description: TURN_TERMINAL_FIXED_DESCRIPTION.user_stopped,
        dialogProcessId: "dialog-1",
        updatedAt: "2026-08-02T10:00:00.000Z",
      },
    }),
  });

  assert.equal(resolution.aggregateVersion, 12);
  assert.deepEqual(validateTurnTerminalResolution(resolution), { valid: true, errors: [] });
  assert.deepEqual(
    validateTurnTerminalResolution({ ...resolution, aggregateVersion: null }).errors,
    ["invalid_aggregate_version"],
  );
  assert.deepEqual(validateTurnTerminalResolution({ ...resolution, turn: null }).errors, [
    "invalid_turn_record",
  ]);
  assert.deepEqual(validateTurnTerminalResolution(undefined).errors, [
    "invalid_terminal_resolution",
  ]);
});

test("turn lifecycle snapshot carries authoritative replacement tombstones", () => {
  const snapshot = createTurnLifecycleSnapshot(
    snapshotInput({
      commandId: "snapshot-replacement-1",
      sessionId: "session-replacement-1",
      sequence: 8,
      replacedTurns: [
        {
          turnScopeId: "turn-old",
          replacementDialogProcessId: "dialog-new",
          replacementTurnScopeId: "turn-new",
          replacementUserMessageUid: "user-new",
          requestHash: "request-hash-replace-command-1",
          commandId: "replace-command-1",
          committedAggregateVersion: 4,
          replacedTurnScopeIds: ["turn-old", "turn-tail"],
          sequence: 8,
          committedAt: "2026-08-02T10:00:00.000Z",
        },
        {
          turnScopeId: "turn-tail",
          replacementDialogProcessId: "dialog-new",
          replacementTurnScopeId: "turn-new",
          replacementUserMessageUid: "user-new",
          requestHash: "request-hash-replace-command-1",
          commandId: "replace-command-1",
          committedAggregateVersion: 4,
          replacedTurnScopeIds: ["turn-old", "turn-tail"],
          sequence: 8,
          committedAt: "2026-08-02T10:00:00.000Z",
        },
      ],
    }),
  );

  assert.deepEqual(validateTurnLifecycleSnapshot(snapshot), { valid: true, errors: [] });
  assert.deepEqual(
    validateTurnLifecycleSnapshot({
      ...snapshot,
      recentTerminalTurns: snapshot.recentTerminalTurns.map((turn) => ({
        ...turn,
        parentSessionId: "parent-session",
      })),
    }).errors,
    snapshot.recentTerminalTurns.map(() => "unexpected_snapshot_turn_field:parentSessionId"),
  );
  assert.deepEqual(
    snapshot.replacedTurns.map((item) => item.turnScopeId),
    ["turn-old", "turn-tail"],
  );
  assert.deepEqual(
    validateTurnLifecycleSnapshot({ ...snapshot, replacedTurns: undefined }).errors,
    ["missing_replaced_turns"],
  );
  assert.deepEqual(
    validateTurnLifecycleSnapshot({
      ...snapshot,
      activeTurnScopeId: "turn-old",
      activeTurn: productionTurn({
        sessionId: snapshot.sessionId,
        turnScopeId: "turn-old",
        presentationMessageId: "presentation-old",
        dialogProcessId: "dialog-old",
        state: TURN_STATE.PROCESSING,
        revision: 1,
        sequence: 7,
        startedAt: "2026-08-02T09:59:00.000Z",
      }),
    }).errors,
    ["replaced_turn_still_materialized"],
  );
});

test("snapshot turn state must be an authoritative turn state", () => {
  const activeTurn = productionTurn({
    sessionId: "session-state-1",
    turnScopeId: "turn-state-1",
    presentationMessageId: "presentation-state-1",
    dialogProcessId: "dialog-state-1",
    state: TURN_STATE.PROCESSING,
    revision: 1,
    sequence: 1,
    startedAt: "2026-08-02T09:59:00.000Z",
  });
  const base = {
    ...createTurnLifecycleSnapshot(
      snapshotInput({ commandId: "snapshot-state-1", sessionId: "session-state-1", sequence: 1 }),
    ),
    activeTurnScopeId: "turn-state-1",
  };
  assert.deepEqual(validateTurnLifecycleSnapshot({ ...base, activeTurn }).errors, []);
  for (const state of [undefined, "", " processing", "running", "user_stopped"]) {
    assert.deepEqual(
      validateTurnLifecycleSnapshot({ ...base, activeTurn: { ...activeTurn, state } }).errors,
      ["invalid_turn_state"],
    );
  }
  assert.deepEqual(
    validateTurnLifecycleSnapshot({
      ...base,
      recentTerminalTurns: [
        productionTurn({ sessionId: activeTurn.sessionId, turnScopeId: "turn-state-0", state: "" }),
      ],
    }).errors,
    ["invalid_turn_state"],
  );
});

test("snapshot turn sessionId is required and must equal the snapshot sessionId", () => {
  const activeTurn = productionTurn({
    sessionId: "session-turn-identity",
    turnScopeId: "turn-identity-1",
    presentationMessageId: "presentation-identity-1",
    dialogProcessId: "dialog-identity-1",
    state: TURN_STATE.PROCESSING,
    revision: 1,
    sequence: 1,
    startedAt: "2026-08-02T09:59:00.000Z",
  });
  const base = {
    ...createTurnLifecycleSnapshot(
      snapshotInput({
        commandId: "snapshot-identity-1",
        sessionId: "session-turn-identity",
        sequence: 1,
      }),
    ),
    activeTurnScopeId: "turn-identity-1",
  };
  assert.deepEqual(validateTurnLifecycleSnapshot({ ...base, activeTurn }).errors, []);
  assert.deepEqual(
    validateTurnLifecycleSnapshot({ ...base, activeTurn: { ...activeTurn, sessionId: "" } }).errors,
    [
      "missing_turn_session_id",
      "missing_runtime_authoritative_identity",
      "turn_session_identity_mismatch",
    ],
  );
  assert.deepEqual(
    validateTurnLifecycleSnapshot({
      ...base,
      recentTerminalTurns: [
        {
          ...activeTurn,
          turnScopeId: "turn-identity-0",
          executionId: "agent:turn-identity-0",
          rootExecutionId: "agent:turn-identity-0",
          state: TURN_STATE.COMPLETED,
          phase: TURN_PHASE.COMPLETION,
          finishedAt: "2026-08-02T10:00:00.000Z",
          sessionId: "session-other",
        },
      ],
    }).errors,
    ["turn_session_identity_mismatch"],
  );
});

test("snapshot recovery is an explicit read-side assessment bound to the active turn", () => {
  const base = {
    commandId: "snapshot-recovery",
    sessionId: "session-recovery",
    sequence: 1,
  };
  const idle = createTurnLifecycleSnapshot(snapshotInput(base));
  assert.equal(idle.recovery, TURN_RECOVERY_ACTION.NONE);
  assert.deepEqual(validateTurnLifecycleSnapshot(idle), { valid: true, errors: [] });
  assert.throws(
    () => createTurnLifecycleSnapshot(snapshotInput({ ...base, recovery: undefined })),
    {
      code: "TURN_LIFECYCLE_SNAPSHOT_INVALID",
      errors: ["invalid_snapshot_recovery"],
    },
  );

  const activeTurn = productionTurn({
    sessionId: "session-recovery",
    turnScopeId: "turn-recovery",
    presentationMessageId: "presentation-recovery",
    dialogProcessId: "dialog-recovery",
    state: TURN_STATE.PROCESSING,
    revision: 1,
    sequence: 1,
    startedAt: "2026-07-18T00:00:00.000Z",
  });
  const orphan = createTurnLifecycleSnapshot(
    snapshotInput({
      ...base,
      activeTurnScopeId: activeTurn.turnScopeId,
      activeTurn,
      recovery: TURN_RECOVERY_ACTION.ORPHAN,
    }),
  );
  assert.equal(orphan.recovery, TURN_RECOVERY_ACTION.ORPHAN);
  assert.deepEqual(validateTurnLifecycleSnapshot(orphan), { valid: true, errors: [] });

  assert.deepEqual(validateTurnLifecycleSnapshot({ ...idle, recovery: undefined }).errors, [
    "invalid_snapshot_recovery",
  ]);
  assert.deepEqual(validateTurnLifecycleSnapshot({ ...idle, recovery: "repair" }).errors, [
    "invalid_snapshot_recovery",
  ]);
  assert.deepEqual(
    validateTurnLifecycleSnapshot({ ...idle, recovery: TURN_RECOVERY_ACTION.FINALIZE }).errors,
    ["recovery_without_active_turn"],
  );
  for (const unchanged of [undefined, null, 0, "false"]) {
    assert.deepEqual(validateTurnLifecycleSnapshot({ ...idle, unchanged }).errors, [
      "invalid_snapshot_unchanged",
    ]);
  }
});

test("active Turn snapshot requires its authoritative start time", () => {
  const input = snapshotInput({
    commandId: "snapshot-active-timing",
    sessionId: "session-active-timing",
    sequence: 1,
    activeTurnScopeId: "turn-active",
    activeTurn: productionTurn({
      sessionId: "session-active-timing",
      turnScopeId: "turn-active",
      presentationMessageId: "presentation-active",
      startedAt: undefined,
      dialogProcessId: "dialog-active",
      state: TURN_STATE.PROCESSING,
      revision: 1,
      sequence: 1,
    }),
  });

  assert.throws(() => createTurnLifecycleSnapshot(input), {
    code: "TURN_LIFECYCLE_RECORD_INVALID",
    protocolErrors: ["invalid_turn_startedAt"],
  });
});

test("turn lifecycle receipt identifies one authoritative delivery without carrying state", () => {
  const receipt = createTurnLifecycleReceipt({
    eventId: "evt-receipt-1",
    sessionId: "session-receipt-1",
    turnScopeId: "turn-receipt-1",
  });
  assert.deepEqual(validateTurnLifecycleReceipt(receipt), { valid: true, errors: [] });
  assert.deepEqual(Object.keys(receipt).sort(), [
    "action",
    "eventId",
    "protocolVersion",
    "sessionId",
    "turnScopeId",
  ]);
  assert.equal(validateTurnLifecycleReceipt({ ...receipt, eventId: "" }).valid, false);
  assert.deepEqual(
    validateTurnLifecycleReceipt({
      ...receipt,
      turnScopeId: " workflow-node:workflow_client-turn_1",
    }).errors,
    ["non_canonical_turn_scope_id"],
  );
  assert.deepEqual(validateTurnLifecycleReceipt({ ...receipt, eventId: " evt-receipt-1" }).errors, [
    "missing_event_id",
  ]);
  assert.deepEqual(
    validateTurnLifecycleReceipt({ ...receipt, protocolVersion: String(receipt.protocolVersion) })
      .errors,
    ["unsupported_protocol_version"],
  );
  assert.deepEqual(validateTurnLifecycleReceipt({ ...receipt, extra: true }).errors, [
    "unknown_field:extra",
  ]);
  assert.deepEqual(validateTurnLifecycleReceipt(null).errors, ["invalid_receipt"]);
  assert.throws(
    () => createTurnLifecycleReceipt({ eventId: "evt-1", sessionId: " s", turnScopeId: "turn-1" }),
    /missing_session_id/,
  );
});

test("turn lifecycle envelope requires stable identity and monotonic coordinates", () => {
  const envelope = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: "evt-1",
    commandId: "cmd-1",
    sessionId: "session-1",
    turnScopeId: "turn-1",
    presentationMessageId: "assistant-1",
    dialogProcessId: "dialog-1",
    parentSessionId: "",
    revision: 2,
    sequence: 2,
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
  });
  assert.deepEqual(validateTurnLifecycleEnvelope(envelope), { valid: true, errors: [] });
  assert.equal(envelope.presentationMessageId, "assistant-1");
  for (const field of ["capabilities", "failure", "continuationSource"])
    assert.equal(Object.hasOwn(envelope, field), false, field);
  assert.deepEqual(JSON.parse(JSON.stringify(envelope)), envelope);
});

test("turn lifecycle envelope rejects storage locator fields", () => {
  const persistenceScope = {
    scopeId: "agent:node-1",
    parentSessionId: "root-session",
    relativeDir: "runtime/plugin/session/root/node-1",
    allowedRoot: "runtime/plugin/session",
  };
  const envelope = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: "evt-scoped",
    commandId: "cmd-scoped",
    sessionId: "child-session",
    parentSessionId: "root-session",
    turnScopeId: "turn-scoped",
    presentationMessageId: "presentation-scoped",
    dialogProcessId: "dialog-scoped",
    revision: 2,
    sequence: 2,
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
    persistenceScope,
  });
  assert.equal("persistenceScope" in envelope, false);
  assert.deepEqual(validateTurnLifecycleEnvelope(envelope), { valid: true, errors: [] });
  assert.deepEqual(validateTurnLifecycleEnvelope({ ...envelope, persistenceScope }).errors, [
    "unsupported_persistence_scope",
  ]);
});

test("turn lifecycle envelope preserves parent identity without leaking mutation intents", () => {
  const envelope = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    eventId: "evt-child",
    commandId: "cmd-child",
    sessionId: "child-session",
    parentSessionId: "parent-session",
    turnScopeId: "child-turn",
    presentationMessageId: "child-presentation",
    dialogProcessId: "dialog-child",
    revision: 1,
    sequence: 1,
    phase: TURN_PHASE.ACTION,
    state: TURN_STATE.ACTION_REQUESTING,
    createSessionIfAbsent: true,
    finalizeIntent: { requested: true },
  });
  assert.equal(envelope.parentSessionId, "parent-session");
  assert.equal("createSessionIfAbsent" in envelope, false);
  assert.equal("finalizeIntent" in envelope, false);
  assert.deepEqual(validateTurnLifecycleEnvelope(envelope), { valid: true, errors: [] });
});

test("turn lifecycle envelope rejects missing identity and invalid revision", () => {
  const input = { eventType: TURN_EVENT.FAILED, eventId: "evt-2", revision: 0, sequence: 1 };
  assert.throws(() => createTurnLifecycleEnvelope(input), { code: "TURN_SCOPE_ID_INVALID" });
  const result = validateTurnLifecycleEnvelope(
    createTurnLifecycleEnvelope({
      updatedAt: "2026-01-01T00:00:00.000Z",
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      ...input,
      turnScopeId: "turn-2",
    }),
  );
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors, [
    "missing_session_id",
    "missing_presentation_message_id",
    "missing_dialog_process_id",
    "invalid_parent_session_id",
    "invalid_revision",
    "event_phase_mismatch",
    "event_state_mismatch",
  ]);
});

test("turn lifecycle envelope rejects event, phase and state contradictions", () => {
  const envelope = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    eventType: TURN_EVENT.COMPLETED,
    eventId: "evt-completed-contract",
    commandId: "cmd-completed-contract",
    sessionId: "session-completed-contract",
    turnScopeId: "turn-completed-contract",
    presentationMessageId: "presentation-completed-contract",
    dialogProcessId: "dialog-completed-contract",
    parentSessionId: "",
    revision: 4,
    sequence: 4,
    phase: TURN_PHASE.COMPLETION,
    state: TURN_STATE.COMPLETED,
    completionCommitId: "commit-completed-contract",
    summaryVersion: 1,
    finishedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(validateTurnLifecycleEnvelope(envelope), { valid: true, errors: [] });
  assert.deepEqual(
    validateTurnLifecycleEnvelope({ ...envelope, phase: TURN_PHASE.PROCESSING }).errors,
    ["event_phase_mismatch"],
  );
  assert.deepEqual(
    validateTurnLifecycleEnvelope({ ...envelope, state: TURN_STATE.PROCESSING }).errors,
    ["event_state_mismatch"],
  );
});

test("turn lifecycle envelope requires explicit Authority timing", () => {
  const envelope = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:02.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:02.000Z",
    eventType: TURN_EVENT.COMPLETED,
    eventId: "evt-timing-contract",
    commandId: "cmd-timing-contract",
    sessionId: "session-timing-contract",
    turnScopeId: "turn-timing-contract",
    presentationMessageId: "presentation-timing-contract",
    dialogProcessId: "dialog-timing-contract",
    parentSessionId: "",
    revision: 4,
    sequence: 4,
    phase: TURN_PHASE.COMPLETION,
    state: TURN_STATE.COMPLETED,
    completionCommitId: "commit-timing-contract",
    summaryVersion: 1,
  });
  const errorsOf = (override) => validateTurnLifecycleEnvelope({ ...envelope, ...override }).errors;
  assert.deepEqual(validateTurnLifecycleEnvelope(envelope), { valid: true, errors: [] });
  assert.deepEqual(errorsOf({ occurredAt: undefined }), ["missing_occurred_at"]);
  assert.deepEqual(errorsOf({ startedAt: undefined }), ["missing_started_at"]);
  assert.deepEqual(errorsOf({ startedAt: "" }), ["missing_started_at"]);
  assert.deepEqual(errorsOf({ finishedAt: undefined }), ["invalid_finished_at"]);
  assert.deepEqual(errorsOf({ finishedAt: " 2026-01-01T00:00:02.000Z" }), ["invalid_finished_at"]);
  assert.deepEqual(errorsOf({ finishedAt: "" }), ["missing_finished_at"]);
});

test("action acceptance enforces one continuation source contract", () => {
  const base = {
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    eventId: "continue-contract-event",
    commandId: "continue-contract-command",
    sessionId: "continue-contract-session",
    turnScopeId: "continue-contract-turn",
    presentationMessageId: "continue-contract-presentation",
    dialogProcessId: "dialog-continue-contract",
    parentSessionId: "",
    revision: 1,
    sequence: 1,
    phase: TURN_PHASE.ACTION,
    state: TURN_STATE.ACTION_REQUESTING,
  };
  const missingSource = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    ...base,
    action: "continue",
  });
  assert.deepEqual(validateTurnLifecycleEnvelope(missingSource), {
    valid: false,
    errors: ["missing_continuation_source"],
  });
  const unexpectedSource = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    ...base,
    action: "send",
    continuationSource: { turnScopeId: "stopped-turn", dialogProcessId: "stopped-dialog" },
  });
  assert.deepEqual(validateTurnLifecycleEnvelope(unexpectedSource), {
    valid: false,
    errors: ["unexpected_continuation_source"],
  });
  const validSource = { turnScopeId: "stopped-turn", dialogProcessId: "stopped-dialog" };
  for (const continuationSource of [
    { ...validSource, extra: true },
    { ...validSource, turnScopeId: base.turnScopeId },
  ]) {
    const malformed = { ...missingSource, continuationSource };
    assert.deepEqual(validateTurnLifecycleEnvelope(malformed), {
      valid: false,
      errors: ["missing_continuation_source"],
    });
    assert.throws(() => createTurnLifecycleEnvelope(malformed), {
      code: "TURN_CONTINUATION_SOURCE_INVALID",
    });
  }
});

test("only authoritative processing/sending is stoppable", () => {
  assert.equal(
    deriveAuthoritativeTurnCapabilities({
      state: TURN_STATE.PROCESSING,
      executionState: "sending",
    }).canStop,
    true,
  );
  for (const executionState of ["reconnecting", "interaction_pending", "stopping"]) {
    assert.equal(
      deriveAuthoritativeTurnCapabilities({
        state: TURN_STATE.PROCESSING,
        executionState,
      }).canStop,
      false,
    );
  }
  assert.equal(
    deriveAuthoritativeTurnCapabilities({
      state: TURN_STATE.COMPLETION_REQUESTING,
      executionState: "sending",
    }).canStop,
    false,
  );
});

test("session provision intent is explicit and restricted to the first send acceptance", () => {
  assert.deepEqual(
    validateSessionProvisionIntent({
      createSessionIfAbsent: true,
      sessionCaller: "user",
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      action: "send",
      expectedRevision: 0,
    }),
    { valid: true, requested: true, errors: [] },
  );
  for (const input of [
    { createSessionIfAbsent: "true", eventType: TURN_EVENT.ACTION_ACCEPTED, action: "send" },
    { createSessionIfAbsent: true, eventType: TURN_EVENT.ACTION_ACCEPTED, action: "send" },
    {
      createSessionIfAbsent: true,
      sessionCaller: "admin",
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      action: "send",
    },
    { createSessionIfAbsent: true, eventType: TURN_EVENT.ACTION_ACCEPTED, action: "resend" },
    { createSessionIfAbsent: true, eventType: TURN_EVENT.PROCESSING_STARTED, action: "send" },
    {
      createSessionIfAbsent: true,
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      action: "send",
      expectedRevision: 1,
    },
  ])
    assert.equal(validateSessionProvisionIntent(input).valid, false);
});

test("turn lifecycle snapshot validation rejects non-object input without throwing", () => {
  for (const value of [null, "snapshot", 42, true]) {
    assert.deepEqual(validateTurnLifecycleSnapshot(value), {
      valid: false,
      errors: ["snapshot_not_object"],
    });
  }
});
