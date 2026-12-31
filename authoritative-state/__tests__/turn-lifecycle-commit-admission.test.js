/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { turnRecord } from "./helpers/turn-record.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyTurnLifecycle } from "@noobot/session-protocol";
import { TURN_EVENT, TURN_PHASE } from "@noobot/session-protocol/turn-lifecycle";
import { commitTurnLifecycle } from "../src/application/commit-turn-lifecycle.js";

const TEST_AUTHORITY_CLOCK = () => "2026-07-18T00:00:00.000Z";

test("malformed event identity and terminal shape are rejected before allocation", () => {
  const lifecycle = createEmptyTurnLifecycle();
  for (const [fields, reason] of [
    [{ eventId: " " }, "invalid_event_id"],
    [{ terminalStatus: [] }, "invalid_turn_terminal_status"],
    [{ terminalStatus: false }, "invalid_turn_terminal_status"],
  ]) {
    const result = commitTurnLifecycle({
      lifecycle,
      now: () => assert.fail("must not read clock"),
      createEventId: () => assert.fail("must not allocate"),
      event: {
        eventType: TURN_EVENT.COMPLETED,
        phase: TURN_PHASE.COMPLETION,
        commandId: "commit-1",
        causationId: "cause-1",
        turnScopeId: "turn-1",
        ...fields,
      },
    });
    assert.deepEqual(result, { applied: false, reason, lifecycle });
  }
});

test("unknown terminal fields are rejected before materialization or event allocation", () => {
  const lifecycle = {
    ...createEmptyTurnLifecycle(),
    sequence: 1,
    turns: { "turn-1": turnRecord() },
  };
  const before = structuredClone(lifecycle);
  assert.throws(
    () =>
      commitTurnLifecycle({
        now: TEST_AUTHORITY_CLOCK,
        parentSessionId: "",
        lifecycle,
        event: {
          eventType: TURN_EVENT.COMPLETED,
          phase: TURN_PHASE.COMPLETION,
          commandId: "commit-1",
          causationId: "cause-1",
          turnScopeId: "turn-1",
          terminalStatus: { command: "completed", extra: "unexpected" },
        },
        materializeTerminal: () => assert.fail("materializer must not run"),
        createEventId: () => assert.fail("event allocator must not run"),
      }),
    { code: "TURN_TERMINAL_FIELD_UNKNOWN", field: "extra" },
  );
  assert.deepEqual(lifecycle, before);
});

test("damaged lifecycle is rejected before terminal materialization or event allocation", () => {
  const lifecycle = {
    ...createEmptyTurnLifecycle(),
    sequence: 1,
    turns: { "turn-1": { turnScopeId: "turn-1", sequence: 2 } },
  };
  const before = structuredClone(lifecycle);
  assert.throws(
    () =>
      commitTurnLifecycle({
        now: TEST_AUTHORITY_CLOCK,
        parentSessionId: "",
        lifecycle,
        event: {
          eventType: TURN_EVENT.COMPLETED,
          turnScopeId: "turn-1",
          terminalStatus: { command: "completed" },
        },
        materializeTerminal: () => assert.fail("materializer must not run"),
        createEventId: () => assert.fail("event allocator must not run"),
      }),
    { code: "TURN_LIFECYCLE_RECORD_INVALID" },
  );
  assert.deepEqual(lifecycle, before);
});

test("turn lifecycle commit rejects events without causationId", () => {
  const result = commitTurnLifecycle({
    parentSessionId: "",
    lifecycle: createEmptyTurnLifecycle(),
    event: {
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      commandId: "missing-causation-command",
      userId: "user-1",
      sessionId: "session-1",
      turnScopeId: "turn-1",
      presentationMessageId: "presentation-1",
      action: "send",
      phase: TURN_PHASE.ACTION,
      expectedRevision: 0,
    },
    createEventId: () => "missing-causation-event",
    now: () => "2026-07-18T00:00:00.000Z",
  });
  assert.equal(result.applied, false);
  assert.equal(result.reason, "invalid_lifecycle_identity");
});

test("turn lifecycle commit rejects a terminal event without an explicit terminalStatus", () => {
  for (const eventType of [TURN_EVENT.COMPLETED, TURN_EVENT.STOP_COMPLETED, TURN_EVENT.FAILED]) {
    const lifecycle = createEmptyTurnLifecycle();
    const result = commitTurnLifecycle({
      parentSessionId: "",
      lifecycle,
      event: {
        eventType,
        commandId: `terminal-${eventType}`,
        causationId: `terminal-${eventType}`,
        userId: "user-1",
        sessionId: "session-1",
        turnScopeId: "turn-1",
        phase:
          eventType === TURN_EVENT.COMPLETED
            ? TURN_PHASE.COMPLETION
            : eventType === TURN_EVENT.STOP_COMPLETED
              ? TURN_PHASE.STOP
              : TURN_PHASE.PROCESSING,
        ...(eventType === TURN_EVENT.FAILED
          ? {
              failure: { code: "turn_failed", message: "turn failed", retryable: false },
            }
          : {}),
      },
      materializeTerminal: () => assert.fail("materializer must not run"),
      createEventId: () => "terminal-event",
      now: () => "2026-07-18T00:00:00.000Z",
    });
    assert.deepEqual(result, {
      applied: false,
      reason: "missing_turn_terminal_status",
      lifecycle,
    });
  }
});

test("turn lifecycle commit rejects terminalStatus on a retryable finalize failure", () => {
  for (const phase of [TURN_PHASE.COMPLETION, TURN_PHASE.STOP]) {
    const lifecycle = createEmptyTurnLifecycle();
    const result = commitTurnLifecycle({
      parentSessionId: "",
      lifecycle,
      event: {
        eventType: TURN_EVENT.FAILED,
        commandId: `retryable-${phase}`,
        causationId: `retryable-${phase}`,
        userId: "user-1",
        sessionId: "session-1",
        turnScopeId: "turn-1",
        phase,
        failure: { code: "finalize_failed", message: "finalize failed", retryable: true },
        terminalStatus: { command: "error" },
      },
      materializeTerminal: () => assert.fail("materializer must not run"),
      createEventId: () => "retryable-event",
      now: () => "2026-07-18T00:00:00.000Z",
    });
    assert.deepEqual(result, {
      applied: false,
      reason: "unexpected_turn_terminal_status",
      lifecycle,
    });
  }
});
