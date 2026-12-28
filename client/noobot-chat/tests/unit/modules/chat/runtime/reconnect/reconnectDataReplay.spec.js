/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { turnRecordFixture } from "../../helpers/turnRecordFixture.js";
import { applyReconnectDataReplay } from "../../../../../../src/modules/chat/runtime/reconnect/reconnectDataReplay.js";
import { ensureReconnectSessionActive } from "../../../../../../src/modules/chat/runtime/reconnect/sessionActivation.js";
import {
  createEventEnvelope,
  createReplayBatch,
  createTurnSnapshotEnvelope,
  EVENT_FAMILY,
  INTERACTION_EVENT_TYPE,
  INTERACTION_SEQUENCE_DOMAIN,
  getEventFamily,
  createTurnLifecycleEventEnvelope,
} from "@noobot/event-protocol";
import {
  createTurnLifecycleEnvelope,
  createTurnLifecycleSnapshot,
  TURN_EVENT,
  TURN_STATE,
} from "@noobot/session-protocol";
import {
  applyTurnLifecycleEnvelope,
  applyTurnLifecycleSnapshot,
  createTurnRuntimeRegistryState,
  resolveTurnRuntimeByScope,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import {
  createReconnectControl,
  createReconnectData,
  validateReconnectData,
} from "@noobot/agent-transport-protocol";

const reconnectControl = createReconnectControl({
  requestId: "reconnect-s-1",
  identity: { sessionId: "s-1", parentSessionId: "" },
  knownLifecycleSequenceMap: {},
});

function reconnectData(sessions) {
  return createReconnectData(reconnectControl, sessions);
}

function snapshot({
  sessionId = "s-1",
  turnScopeId = "turn-1",
  sequence = 4,
  state = TURN_STATE.PROCESSING,
} = {}) {
  return createTurnLifecycleSnapshot({
    generatedAt: "2026-01-01T00:00:00.000Z",
    recentTerminalTurns: [],
    replacedTurns: [],
    unchanged: false,
    recovery: "none",
    commandId: `snapshot-${turnScopeId}`,
    sessionId,
    sequence,
    activeTurnScopeId: turnScopeId,
    activeTurn: turnRecordFixture({
      sessionId,
      dialogProcessId: `dp-${turnScopeId}`,
      turnScopeId,
      presentationMessageId: `message-${turnScopeId}`,
      commandId: `command-${turnScopeId}`,
      action: "send",
      state,
      revision: 2,
      sequence,
      continuedByTurnScopeId: "",
      startedAt: "2026-01-01T00:00:00.000Z",
    }),
  });
}

function batch({
  sessionId = "s-1",
  turnScopeId = "turn-1",
  sequence = 4,
  state = TURN_STATE.PROCESSING,
  events = [],
  pendingInteractions = [],
} = {}) {
  const baseline = snapshot({ sessionId, turnScopeId, sequence, state });
  return createReplayBatch({
    sessionId,
    snapshot: createTurnSnapshotEnvelope(baseline, {
      eventId: `snapshot-event-${sessionId}-${sequence}`,
    }),
    snapshotSequence: sequence,
    events,
    pendingInteractions,
  });
}

function lifecycleEvent(sequence) {
  const payload = createTurnLifecycleEnvelope({
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "",
    updatedAt: "2026-01-01T00:00:00.000Z",
    eventType: TURN_EVENT.PROCESSING_STARTED,
    eventId: `event-${sequence}`,
    commandId: "command-1",
    sessionId: "s-1",
    parentSessionId: "",
    turnScopeId: "turn-1",
    presentationMessageId: "message-turn-1",
    dialogProcessId: "dp-turn-1",
    revision: 3,
    sequence,
    phase: "processing",
    state: "processing",
    action: "send",
    executionState: "sending",
    occurredAt: "2026-01-01T00:00:00.000Z",
  });
  return createTurnLifecycleEventEnvelope(payload, {
    producer: { type: "test", id: "reconnect-data-replay" },
  });
}

function pendingInteraction(requestId) {
  const payload = {
    requestId,
    dialogProcessId: "dp-1",
    interactionType: "approval",
    content: "approve?",
    lifecycle: "pending",
  };
  return createEventEnvelope({
    family: EVENT_FAMILY.INTERACTION_REQUEST,
    schemaVersion: getEventFamily(EVENT_FAMILY.INTERACTION_REQUEST).schemaVersion,
    identity: {
      eventId: `${requestId}-event`,
      eventType: INTERACTION_EVENT_TYPE.REQUEST,
      sessionId: "s-1",
      turnScopeId: "turn-1",
    },
    causality: {},
    ordering: { domain: INTERACTION_SEQUENCE_DOMAIN, scopeId: requestId, sequence: 1 },
    producer: { type: "test", id: "reconnect-data-replay" },
    occurredAt: "2026-01-01T00:01:00.000Z",
    payload,
  });
}

function fixture(overrides = {}) {
  return {
    ensureReconnectSessionActive: vi.fn(async () => {}),
    isCurrentActiveSession: vi.fn((id) => id === "s-1"),
    reconcileSessionState: vi.fn(async () => true),
    hydrateActiveSessionBeforeReplay: vi.fn(async () => true),
    applyTurnLifecycleEnvelope: vi.fn(async () => ({ applied: true })),
    applyTurnLifecycleSnapshot: vi.fn(() => ({ applied: true })),
    applyPendingInteractionSnapshot: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("applyReconnectDataReplay", () => {
  it("preserves a selection changed while the recoverable session is loading", async () => {
    const activeSession = { value: { sessionId: "requested" } };
    const sessions = { value: [activeSession.value] };
    const loaded = Promise.withResolvers();
    const chatList = { fetchSessions: vi.fn(() => loaded.promise), selectSession: vi.fn() };
    const activation = ensureReconnectSessionActive({
      activeSession,
      sessions,
      chatList,
      sessionId: "recovered",
      requestedSessionId: "requested",
    });
    activeSession.value = { sessionId: "selected" };
    sessions.value.push({ sessionId: "recovered" }, activeSession.value);
    loaded.resolve();
    await expect(activation).resolves.toBe(false);
    expect(chatList.selectSession).not.toHaveBeenCalled();
  });

  it("leaves session entry shape to the reconnect data protocol", () => {
    const data = { ...reconnectData([]), sessions: [{ sessionId: "s-1" }] };
    expect(validateReconnectData(data).errors).toEqual(["replay_batch_not_object:0"]);
    const withDialogs = {
      ...reconnectData([]),
      sessions: [{ sessionId: "s-1", replayBatch: batch(), dialogProcesses: [] }],
    };
    expect(validateReconnectData(withDialogs).errors).toEqual([
      "unknown_field:sessions.0.dialogProcesses",
    ]);
  });

  it("reconciles a session whose Authority Replay Batch is invalid", async () => {
    const f = fixture();
    await applyReconnectDataReplay({
      reconnectData: reconnectData([{ sessionId: "s-1", replayBatch: { sessionId: "s-1" } }]),
      ...f,
    });
    expect(f.reconcileSessionState).toHaveBeenCalledWith({
      sessionId: "s-1",
      reason: "invalid_replay_batch",
    });
    expect(f.applyTurnLifecycleSnapshot).not.toHaveBeenCalled();
  });

  it("reconciles invalid sessions before applying valid snapshots in their original order", async () => {
    const order = [];
    const f = fixture({
      reconcileSessionState: async ({ sessionId, reason }) => {
        order.push([reason, sessionId]);
      },
      applyTurnLifecycleSnapshot: ({ sessionId }) => {
        order.push(["snapshot", sessionId]);
        return { applied: true };
      },
    });
    await applyReconnectDataReplay({
      reconnectData: reconnectData([
        { sessionId: "s-2", replayBatch: batch({ sessionId: "s-2" }) },
        { sessionId: "invalid-2", replayBatch: { sessionId: "invalid-2" } },
        { sessionId: "s-1", replayBatch: batch() },
        { sessionId: "invalid-1", replayBatch: { sessionId: "invalid-1" } },
      ]),
      ...f,
    });
    expect(order).toEqual([
      ["invalid_replay_batch", "invalid-2"],
      ["invalid_replay_batch", "invalid-1"],
      ["snapshot", "s-2"],
      ["snapshot", "s-1"],
    ]);
  });

  it("applies the Authority snapshot before the ordered event tail", async () => {
    const baseline = snapshot({ sequence: 4 });
    const event = lifecycleEvent(5);
    const f = fixture();
    await applyReconnectDataReplay({
      reconnectData: reconnectData([{ sessionId: "s-1", replayBatch: batch({ events: [event] }) }]),
      ...f,
    });
    expect(f.applyTurnLifecycleSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        protocolVersion: baseline.protocolVersion,
        eventType: baseline.eventType,
        sessionId: baseline.sessionId,
        sequence: baseline.sequence,
        activeTurnScopeId: baseline.activeTurnScopeId,
      }),
    );
    expect(f.applyTurnLifecycleEnvelope).toHaveBeenCalledWith(event.payload);
    expect(f.applyTurnLifecycleSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
      f.applyTurnLifecycleEnvelope.mock.invocationCallOrder[0],
    );
  });

  it("reconciles a sequence gap and never applies the invalid tail", async () => {
    const replayBatch = { ...batch({ events: [lifecycleEvent(5)] }), events: [lifecycleEvent(7)] };
    const f = fixture();
    await applyReconnectDataReplay({
      reconnectData: reconnectData([{ sessionId: "s-1", replayBatch }]),
      ...f,
    });
    expect(f.reconcileSessionState).toHaveBeenCalledWith({
      sessionId: "s-1",
      reason: "invalid_replay_batch",
    });
    expect(f.applyTurnLifecycleEnvelope).not.toHaveBeenCalled();
  });

  it("does not hydrate a session whose authoritative active turn has failed", async () => {
    const f = fixture();
    await applyReconnectDataReplay({
      reconnectData: reconnectData([
        { sessionId: "s-1", replayBatch: batch({ state: TURN_STATE.PROCESSING_FAILED }) },
      ]),
      ...f,
    });
    expect(f.hydrateActiveSessionBeforeReplay).not.toHaveBeenCalled();
  });

  it("drives the ordered event tail through the real turn runtime reducer", async () => {
    const registry = createTurnRuntimeRegistryState();
    const results = [];
    const f = fixture({
      applyTurnLifecycleSnapshot: (value) => applyTurnLifecycleSnapshot(registry, value),
      applyTurnLifecycleEnvelope: async (value) => {
        const result = applyTurnLifecycleEnvelope(registry, value);
        results.push(result);
        return result;
      },
    });
    await applyReconnectDataReplay({
      reconnectData: reconnectData([
        { sessionId: "s-1", replayBatch: batch({ events: [lifecycleEvent(5)] }) },
      ]),
      ...f,
    });
    expect(results.map((result) => result.reason)).not.toContain("invalid_authoritative_envelope");
    expect(results).toHaveLength(1);
    expect(resolveTurnRuntimeByScope(registry, "turn-1", { sessionId: "s-1" }).lifecycleSeq).toBe(
      5,
    );
  });

  it("applies only complete pending interaction records from the batch", async () => {
    const interaction = pendingInteraction("request-1");
    const f = fixture();
    await applyReconnectDataReplay({
      reconnectData: reconnectData([
        { sessionId: "s-1", replayBatch: batch({ pendingInteractions: [interaction] }) },
      ]),
      ...f,
    });
    expect(f.applyPendingInteractionSnapshot).toHaveBeenCalledWith("s-1", [
      {
        ...interaction.payload,
        sessionId: interaction.identity.sessionId,
        turnScopeId: interaction.identity.turnScopeId,
      },
    ]);
  });

  it("materializes pending interactions before asynchronous session activation and hydration", async () => {
    const interaction = pendingInteraction("request-order");
    const order = [];
    const f = fixture({
      ensureReconnectSessionActive: vi.fn(async () => {
        order.push("activate");
      }),
      hydrateActiveSessionBeforeReplay: vi.fn(async () => {
        order.push("hydrate");
      }),
      applyPendingInteractionSnapshot: vi.fn(async () => {
        order.push("interaction");
      }),
    });
    await applyReconnectDataReplay({
      reconnectData: reconnectData([
        { sessionId: "s-1", replayBatch: batch({ pendingInteractions: [interaction] }) },
      ]),
      ...f,
    });
    expect(order).toEqual(["interaction", "activate", "hydrate"]);
  });
});
