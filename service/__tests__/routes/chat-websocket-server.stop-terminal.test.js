/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import {
  createAcceptedAgentExecutionIdentity,
  acceptFakeAgentTurnLifecycleEvent,
  startServerWithWs,
  startAuthoritativeServerWithWs,
  closeServer,
  stopChatWs,
  createProtocolTestCommand,
} from "./chat-websocket-server.test-helpers.js";
import { commitTurnLifecycle } from "@noobot/authoritative-state/application";
import { compactAuthorityEventOutbox } from "@noobot/event-protocol";
import {
  acknowledgeCommittedDelivery as acknowledgeAuthorityEventDelivery,
  normalizeCommittedOutbox as normalizeAuthorityEventOutbox,
  listPendingCommittedEvents as listPendingAuthorityEvents,
  recordCommittedDeliveryAttempt as recordAuthorityEventDeliveryAttempt,
} from "./committed-outbox.fixtures.js";
import { createEmptyTurnLifecycle, TURN_EVENT } from "@noobot/session-protocol";
import {
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
} from "@noobot/agent-transport-protocol";
import { transitionTurnLifecycle } from "@noobot/authoritative-state/domain";
import { useProvisionedRuntimeEventsWorkspace } from "../runtime-events-root.test-helpers.js";

useProvisionedRuntimeEventsWorkspace(["primary-user"], {
  "primary-user": ["s1", "s-backfill", "session-idle-stop", "s-without-turn"],
});

test("chat-websocket-server: stop persists and emits authoritative stop completion identity", async () => {
  let materializedEvent = null;
  const server = await startServerWithWs({
    materializeTerminalMessages: ({ event, terminalStatus, previousSummaryVersion }) => {
      materializedEvent = event;
      return {
        materialized: true,
        terminalStatus,
        messages: [],
        summaryVersion: previousSummaryVersion + 1,
      };
    },
    runSession: async ({ abortSignal }) => {
      await new Promise((resolve) => {
        if (abortSignal?.aborted) {
          resolve();
          return;
        }
        abortSignal?.addEventListener?.("abort", resolve, { once: true });
      });
      const error = new Error("aborted by user");
      error.name = "AbortError";
      throw error;
    },
  });
  try {
    const { port } = server.address();
    const events = await stopChatWs({
      port,
      payload: {
        userId: "u1",
        sessionId: "s1",
        message: "hello",
        turnScopeId: "turn-new",
        config: { locale: "zh-CN" },
      },
      stopPayload: {
        turnScopeId: "turn-new",
      },
    });

    assert.equal(materializedEvent?.terminalStatus?.description, undefined);
    const stoppedEvent = events.find(
      (item) =>
        item?.event === "turn_lifecycle" &&
        item?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED,
    );
    assert.equal(stoppedEvent?.data?.identity?.sessionId, "s1");
    assert.equal(stoppedEvent?.data?.identity?.turnScopeId, "turn-new");
    assert.equal(stoppedEvent?.data?.payload?.dialogProcessId, "dialog:turn-new");
    assert.equal(stoppedEvent?.data?.payload?.phase, "stop");
    assert.equal(stoppedEvent?.data?.payload?.state, "stop_completed");
    assert.ok(stoppedEvent?.data?.identity?.eventId);
  } finally {
    await closeServer(server);
  }
});

test("chat-websocket-server: stop emits authoritative acceptance before run settles", async () => {
  let resolveRun = null;
  const runWait = new Promise((resolve) => {
    resolveRun = resolve;
  });
  const server = await startServerWithWs({
    runSession: async ({ abortSignal }) => {
      await new Promise((resolve) => {
        if (abortSignal?.aborted) {
          resolve();
          return;
        }
        abortSignal?.addEventListener?.("abort", resolve, { once: true });
      });
      await runWait;
      return { sessionId: "s1", dialogProcessId: "dp-slow", answer: "" };
    },
  });
  try {
    const { port } = server.address();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
      headers: { authorization: "Bearer test-key" },
    });
    const stoppingEvent = await new Promise((resolve, reject) => {
      let stopSent = false;
      ws.on("open", () => {
        ws.send(
          JSON.stringify(
            createProtocolTestCommand({
              userId: "u1",
              sessionId: "s1",
              message: "hello",
              turnScopeId: "turn-slow",
              config: { locale: "zh-CN" },
            }),
          ),
        );
      });
      ws.on("message", (raw) => {
        const parsed = JSON.parse(String(raw || "{}"));
        if (
          !stopSent &&
          parsed?.event === "turn_lifecycle" &&
          parsed?.data?.payload?.capabilities?.canStop === true
        ) {
          stopSent = true;
          ws.send(
            JSON.stringify(
              createProtocolTestCommand({
                action: "stop",
                sessionId: "s1",
                turnScopeId: "turn-slow",
                expectedRevision: parsed.data.ordering.revision,
              }),
            ),
          );
        }
        if (
          parsed?.event === "turn_lifecycle" &&
          parsed?.data?.payload?.eventType === TURN_EVENT.STOP_ACCEPTED
        ) {
          resolve(parsed);
        }
        if (
          parsed?.event === "turn_lifecycle" &&
          parsed?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED
        ) {
          reject(new Error(`unexpected terminal event before run settled: ${parsed.event}`));
        }
      });
      ws.on("error", reject);
      setTimeout(() => reject(new Error("stopping event timeout")), 1000);
    });
    assert.equal(stoppingEvent?.data?.identity?.turnScopeId, "turn-slow");
    assert.equal(stoppingEvent?.data?.payload?.dialogProcessId, "dialog:turn-slow");
    assert.equal(stoppingEvent?.data?.payload?.phase, "stop");
    resolveRun();
    ws.close();
  } finally {
    resolveRun?.();
    await closeServer(server);
  }
});

test("chat-websocket-server: stop request emits authoritative stop completion when runSession completes normally", async () => {
  const server = await startServerWithWs({
    materializeTerminalMessages: ({ terminalStatus, previousSummaryVersion }) => {
      return {
        materialized: true,
        terminalStatus,
        messages: [],
        summaryVersion: previousSummaryVersion + 1,
      };
    },
    runSession: async ({ abortSignal }) => {
      await new Promise((resolve) => {
        abortSignal?.addEventListener?.("abort", resolve, { once: true });
      });
      return {
        sessionId: "s1",
        dialogProcessId: "dp-normal-after-stop",
        answer: "completed",
        messages: [],
        traces: [],
      };
    },
  });
  try {
    const { port } = server.address();
    const events = await stopChatWs({
      port,
      payload: {
        userId: "u1",
        sessionId: "s1",
        message: "hello",
        turnScopeId: "turn-normal-after-stop",
        config: { locale: "zh-CN" },
      },
      stopPayload: {
        turnScopeId: "turn-normal-after-stop",
      },
    });

    assert.equal(
      events.some((item) => item?.event === "done"),
      false,
    );
    const stoppedEvent = events.find(
      (item) =>
        item?.event === "turn_lifecycle" &&
        item?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED,
    );
    assert.equal(stoppedEvent?.data?.identity?.sessionId, "s1");
    assert.equal(stoppedEvent?.data?.payload?.dialogProcessId, "dialog:turn-normal-after-stop");
    assert.equal(stoppedEvent?.data?.identity?.turnScopeId, "turn-normal-after-stop");
    assert.equal(stoppedEvent?.data?.payload?.state, "stop_completed");
    assert.ok(stoppedEvent?.data?.identity?.eventId);
  } finally {
    await closeServer(server);
  }
});

test("chat-websocket-server: authoritative stop completion uses the accepted assistant identity", async () => {
  const server = await startServerWithWs({
    materializeTerminalMessages: ({ terminalStatus, previousSummaryVersion }) => {
      return {
        materialized: true,
        terminalStatus,
        messages: [],
        summaryVersion: previousSummaryVersion + 1,
      };
    },
    runSession: async ({ abortSignal }) => {
      await new Promise((resolve) => {
        abortSignal?.addEventListener?.("abort", resolve, { once: true });
      });
      return {
        sessionId: "s-backfill",
        answer: "ignored-after-stop",
        messages: [],
      };
    },
  });
  try {
    const { port } = server.address();
    const events = await stopChatWs({
      port,
      payload: {
        userId: "u1",
        sessionId: "s-backfill",
        message: "hello",
        turnScopeId: "turn-backfill",
        config: { locale: "zh-CN" },
      },
      stopPayload: {
        turnScopeId: "turn-backfill",
      },
    });

    const stoppedEvent = events.find(
      (item) =>
        item?.event === "turn_lifecycle" &&
        item?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED,
    );
    assert.equal(stoppedEvent?.data?.identity?.sessionId, "s-backfill");
    assert.equal(stoppedEvent?.data?.payload?.dialogProcessId, "dialog:turn-backfill");
    assert.equal(stoppedEvent?.data?.identity?.turnScopeId, "turn-backfill");
    const authoritativeTerminal = events.find(
      (item) =>
        item?.event === "turn_lifecycle" &&
        item?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED,
    );
    assert.equal(authoritativeTerminal?.data?.payload?.state, "stop_completed");
    assert.equal(authoritativeTerminal?.data?.payload?.summaryVersion, 1);
    assert.equal(authoritativeTerminal?.data?.identity?.turnScopeId, "turn-backfill");
  } finally {
    await closeServer(server);
  }
});

test("chat-websocket-server: idle stop persists an authoritative user_stopped terminal fact", async () => {
  let lifecycle = createEmptyTurnLifecycle();
  let authorityEventOutbox = [];
  let authorityEventSequence = 0;
  let committedOrdinal = 0;
  const lifecycleEvents = [];
  const persistStoppedTurn = async (payload = {}) => {
    return {
      version: 1,
      sessionId: payload.sessionId || "",
      turnScopeId: payload.turnScopeId || "",
      dialogProcessId: payload.dialogProcessId || "",
      parentDialogProcessId: payload.parentDialogProcessId || "",
      status: "user_stopped",
      reason: "user_stop",
    };
  };
  for (const event of [
    {
      sessionId: "session-idle-stop",
      turnScopeId: "turn-idle-stop",
      ...createAcceptedAgentExecutionIdentity({ turnScopeId: "turn-idle-stop" }),
      commandId: "turn-idle-stop",
      causationId: "turn-idle-stop",
      eventType: "turn.action_accepted",
      phase: "action",
      action: "send",
      dialogProcessId: "dp-idle-stop",
      presentationMessageId: "msg-idle-stop",
    },
    {
      turnScopeId: "turn-idle-stop",
      commandId: "turn-idle-stop:processing-started",
      causationId: "turn-idle-stop:processing-started",
      eventType: "turn.processing_started",
      phase: "processing",
    },
  ]) {
    const seeded = transitionTurnLifecycle(lifecycle, event, () => "2026-01-01T00:00:00.000Z");
    assert.equal(seeded.applied, true);
    lifecycle = seeded.lifecycle;
  }
  const server = await startAuthoritativeServerWithWs({
    bot: {
      runWorkspaceOperation: (_userId, operation) => operation(),
      resolveExecutionIntent: async ({ turnScopeId }) =>
        createAcceptedAgentExecutionIdentity({ turnScopeId }),
      runSession: async () => ({}),
      session: {
        readServerNow: () => new Date().toISOString(),
        getRootSessionSelectedConnectorIds: async () => [],
        applyTurnLifecycleEvent: async (event = {}) => {
          lifecycleEvents.push(event);
          const terminalMaterialization = event.terminalStatus
            ? await persistStoppedTurn({
                sessionId: event.sessionId,
                turnScopeId: event.turnScopeId,
                dialogProcessId: event.dialogProcessId,
                parentDialogProcessId: event.parentDialogProcessId,
              })
            : null;
          const result = commitTurnLifecycle({
            parentSessionId: "",
            lifecycle,
            event: acceptFakeAgentTurnLifecycleEvent(lifecycle, event).lifecycleEvent,
            eventOutbox: authorityEventOutbox,
            createEventId: () => `idle-stop-authority-event-${++authorityEventSequence}`,
            now: () => "2026-01-01T00:00:00.000Z",
            materializeTerminal: event.terminalStatus
              ? ({ terminalStatus }) => ({
                  materialized: true,
                  summaryVersion: terminalMaterialization.version,
                  terminalStatus,
                  messages: [],
                })
              : undefined,
          });
          if (result.applied) {
            lifecycle = result.lifecycle;
            if (result.committedEvent) {
              authorityEventOutbox = [
                ...authorityEventOutbox,
                { ...result.committedEvent, ordinal: ++committedOrdinal, deliveries: {} },
              ];
            }
          }
          return result;
        },
        async prepareAuthorityEventDelivery({ consumerId }) {
          const events = listPendingAuthorityEvents(authorityEventOutbox, { consumerId });
          for (const { eventId } of events) {
            const result = recordAuthorityEventDeliveryAttempt(authorityEventOutbox, {
              eventId,
              consumerId,
              attemptedAt: new Date().toISOString(),
            });
            assert.equal(result.found, true);
            authorityEventOutbox = result.outbox;
          }
          return {
            found: true,
            events: listPendingAuthorityEvents(authorityEventOutbox, { consumerId }),
            hasMore: false,
          };
        },
        compactAuthorityEvents: async ({ retainDeliveredAfter }) => {
          const result = compactAuthorityEventOutbox(
            normalizeAuthorityEventOutbox(authorityEventOutbox),
            {
              retainDeliveredAfter,
            },
          );
          authorityEventOutbox = result.outbox;
          return {
            compacted: result.compacted,
            removed: result.removed,
            nextRetainedDeliveryAt: result.nextRetainedDeliveryAt,
          };
        },
        acknowledgeAuthorityEvents: async ({ consumerId, acknowledgements = [] } = {}) => {
          for (const receipt of acknowledgements) {
            const result = acknowledgeAuthorityEventDelivery(authorityEventOutbox, {
              eventId: receipt.eventId,
              consumerId,
              orderingDomain: receipt.orderingDomain,
              orderingScopeId: receipt.orderingScopeId,
              sequence: receipt.sequence,
              deliveredAt: new Date().toISOString(),
            });
            if (!result.found) return { acknowledged: false, reason: result.reason };
            authorityEventOutbox = result.outbox;
          }
          return {
            acknowledged: true,
            drained: listPendingAuthorityEvents(authorityEventOutbox, { consumerId }).length === 0,
          };
        },
      },
    },
  });
  try {
    const { port } = server.address();
    const events = await new Promise((resolve, reject) => {
      const messages = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
        headers: { authorization: "Bearer test-key" },
      });
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error(`idle stop response timeout: ${JSON.stringify(messages)}`));
      }, 1000);
      ws.on("open", () => {
        ws.send(
          JSON.stringify(
            createProtocolTestCommand({
              action: "stop",
              sessionId: "session-idle-stop",
              turnScopeId: "turn-idle-stop",
              expectedRevision: 2,
            }),
          ),
        );
      });
      ws.on("message", (raw) => {
        try {
          const parsed = JSON.parse(String(raw || "{}"));
          messages.push(parsed);
          if (
            parsed?.event === "turn_lifecycle" &&
            parsed?.data?.payload?.eventType === TURN_EVENT.STOP_COMPLETED
          ) {
            ws.close(1000, "idle_stop_persisted");
          }
        } catch (error) {
          clearTimeout(timer);
          reject(error);
        }
      });
      ws.on("close", () => {
        clearTimeout(timer);
        resolve(messages);
      });
      ws.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });

    const wireLifecycleEvents = events
      .filter((item) => item?.event === "turn_lifecycle")
      .map((item) => item.data);
    assert.deepEqual(
      wireLifecycleEvents.map((item) => item.payload.eventType),
      [TURN_EVENT.STOP_ACCEPTED, TURN_EVENT.STOP_PROCESSING_COMPLETED, TURN_EVENT.STOP_COMPLETED],
    );
    assert.equal(
      wireLifecycleEvents.every((item) => item.identity.turnScopeId === "turn-idle-stop"),
      true,
    );
    assert.equal(
      wireLifecycleEvents.every((item) => item.payload.dialogProcessId === "dp-idle-stop"),
      true,
    );
    assert.equal(
      events.some((item) => item?.event === "channel_state"),
      false,
    );
    const authoritativeTerminal = wireLifecycleEvents.find(
      (item) => item.payload.eventType === TURN_EVENT.STOP_COMPLETED,
    );
    assert.equal(authoritativeTerminal?.identity?.sessionId, "session-idle-stop");
    assert.equal(authoritativeTerminal?.identity?.turnScopeId, "turn-idle-stop");
    assert.equal(authoritativeTerminal?.payload?.dialogProcessId, "dp-idle-stop");
    assert.equal(authoritativeTerminal?.payload?.phase, "stop");
    assert.equal(authoritativeTerminal?.payload?.state, "stop_completed");
    assert.ok(authoritativeTerminal?.identity?.eventId);
    assert.equal(authoritativeTerminal?.payload?.summaryVersion, 1);
    assert.equal(
      events.some((item) => item?.event === "error"),
      false,
    );
    assert.deepEqual(
      lifecycleEvents.map((item) => item.eventType),
      ["turn.stop_accepted", "turn.stop_processing_completed", "turn.stop_completed"],
    );
    assert.equal(lifecycle.activeTurnScopeId, "");
    assert.equal(lifecycle.turns["turn-idle-stop"]?.state, "stop_completed");
    const nextAction = transitionTurnLifecycle(
      lifecycle,
      {
        sessionId: "session-idle-stop",
        turnScopeId: "turn-after-idle-stop",
        ...createAcceptedAgentExecutionIdentity({ turnScopeId: "turn-after-idle-stop" }),
        commandId: "turn-after-idle-stop",
        causationId: "turn-after-idle-stop",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        dialogProcessId: "dp-after-idle-stop",
        presentationMessageId: "msg-after-idle-stop",
      },
      () => "2026-01-01T00:00:00.000Z",
    );
    assert.equal(nextAction.applied, true);
  } finally {
    await closeServer(server);
  }
});

test("chat-websocket-server: stop without an authoritative Turn is rejected", async () => {
  const server = await startServerWithWs({ runSession: async () => ({}) });
  try {
    const { port } = server.address();
    const events = await new Promise((resolve, reject) => {
      const messages = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
        headers: { authorization: "Bearer test-key" },
      });
      ws.on("open", () =>
        ws.send(
          JSON.stringify(
            createProtocolTestCommand({
              action: "stop",
              sessionId: "s-without-turn",
              turnScopeId: "turn-without-authority",
            }),
          ),
        ),
      );
      ws.on("message", (raw) => {
        const parsed = JSON.parse(String(raw || "{}"));
        messages.push(parsed);
        if (parsed?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT) {
          ws.close(1000, "stop_rejected");
        }
      });
      ws.on("close", () => resolve(messages));
      ws.on("error", reject);
    });

    const errorEvent = events.find(
      (item) =>
        item?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT &&
        item?.data?.outcome === AGENT_COMMAND_RECEIPT_OUTCOME.FAILED,
    );
    assert.equal(errorEvent?.data?.error?.code, "turn_message_identity_incomplete");
    assert.equal(
      events.some((item) => item?.event === "channel_state"),
      false,
    );
  } finally {
    await closeServer(server);
  }
});
