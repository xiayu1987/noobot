/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { WebSocket } from "ws";
import {
  commitTurnLifecycle,
  createAuthoritativeTurnSnapshot,
  selectAuthoritativeActiveTurn,
} from "@noobot/authoritative-state/application";
import {
  compactAuthorityEventOutbox,
  createEventEnvelope,
  EVENT_FAMILY,
  getEventFamily,
} from "@noobot/event-protocol";
import {
  acknowledgeCommittedDelivery as acknowledgeAuthorityEventDelivery,
  normalizeCommittedOutbox as normalizeAuthorityEventOutbox,
  listPendingCommittedEvents as listPendingAuthorityEvents,
  recordCommittedDeliveryAttempt as recordAuthorityEventDeliveryAttempt,
} from "./committed-outbox.fixtures.js";
import {
  createEmptyTurnLifecycle,
  createTurnLifecycleEnvelope,
  TURN_EVENT,
  TURN_COMMAND,
  TURN_PHASE,
  TURN_STATE,
} from "@noobot/session-protocol";
import {
  createAcceptedAgentExecutionIdentity,
  selectFakeTurnLifecycleRequest,
  createProtocolTestCommand,
} from "./chat-websocket-server.test-helpers.js";
import { TURN_SNAPSHOT_TERMINAL_LIMIT } from "@noobot/session-protocol/turn-lifecycle";
import { text } from "@noobot/shared/value";

const TEST_EVENT_FACTS = Object.freeze({
  [TURN_EVENT.ACTION_ACCEPTED]: Object.freeze({
    phase: TURN_PHASE.ACTION,
    state: TURN_STATE.ACTION_REQUESTING,
  }),
  [TURN_EVENT.PROCESSING_STARTED]: Object.freeze({
    phase: TURN_PHASE.PROCESSING,
    state: TURN_STATE.PROCESSING,
  }),
  [TURN_EVENT.PROCESSING_COMPLETED]: Object.freeze({
    phase: TURN_PHASE.COMPLETION,
    state: TURN_STATE.COMPLETION_REQUESTING,
  }),
  [TURN_EVENT.COMPLETED]: Object.freeze({
    phase: TURN_PHASE.COMPLETION,
    state: TURN_STATE.COMPLETED,
  }),
});

export function createTestLifecycleEnvelope({
  eventId,
  eventType = TURN_EVENT.PROCESSING_STARTED,
  sequence = 1,
  sessionId = "child-session",
  parentSessionId = "root-session",
  turnScopeId = "workflow-node:child-turn",
} = {}) {
  const facts = TEST_EVENT_FACTS[eventType];
  const payload = createTurnLifecycleEnvelope({
    updatedAt: "2026-01-01T00:00:00.000Z",
    occurredAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z",

    finishedAt: eventType === TURN_EVENT.COMPLETED ? "2026-01-01T00:00:00.000Z" : "",
    eventId,
    commandId: `${eventId}:command`,
    causationId: `${eventId}:command`,
    correlationId: turnScopeId,
    eventType,
    userId: "u1",
    sessionId,
    parentSessionId,
    turnScopeId,
    presentationMessageId: `${turnScopeId}:presentation`,
    dialogProcessId: `${turnScopeId}:dialog`,
    revision: sequence,
    sequence,
    phase: facts.phase,
    state: facts.state,
    action: "send",
    executionState: eventType === TURN_EVENT.COMPLETED ? "completed" : "sending",
    completionCommitId: eventType === TURN_EVENT.COMPLETED ? `${eventId}:completion` : "",
    summaryVersion: eventType === TURN_EVENT.COMPLETED ? 1 : 0,
  });
  return createEventEnvelope({
    family: EVENT_FAMILY.TURN_LIFECYCLE,
    schemaVersion: getEventFamily(EVENT_FAMILY.TURN_LIFECYCLE).schemaVersion,
    identity: {
      eventId: payload.eventId,
      eventType: "turn_lifecycle",
      sessionId: payload.sessionId,
      turnScopeId: payload.turnScopeId,
      executionId: payload.executionId,
    },
    causality: {
      commandId: payload.commandId,
      causationId: payload.causationId,
      correlationId: payload.correlationId,
    },
    ordering: {
      domain: "session",
      scopeId: payload.sessionId,
      sequence: payload.sequence,
      revision: payload.revision,
    },
    producer: { type: "test", id: "service-turn-lifecycle-fixture" },
    occurredAt: payload.occurredAt,
    payload,
  });
}

const AUTHORITATIVE_ROOT_PARENT_SESSION_ID = "";

export function createAuthoritativeBot({ persistSummary = true, failureAt = "" } = {}) {
  let lifecycle = createEmptyTurnLifecycle();
  let eventOutbox = [];
  let eventIdSequence = 0;
  let committedOrdinal = 0;
  const committed = [];
  const commitInputs = [];
  let runCount = 0;
  let lastRunConfig = null;
  let lastTurnAcceptance = null;
  const userMessages = new Map();
  const authorityNow = "2026-01-01T00:00:00.000Z";
  const bot = {
    runWorkspaceOperation: (_userId, operation) => operation(),
    async resolveExecutionIntent({ turnScopeId } = {}) {
      return createAcceptedAgentExecutionIdentity({ turnScopeId });
    },
    async runSession({ sessionId, turnScopeId, runConfig, turnAcceptance, eventListener }) {
      runCount += 1;
      lastRunConfig = structuredClone(runConfig);
      lastTurnAcceptance = structuredClone(turnAcceptance);
      if (failureAt === "action")
        throw Object.assign(new Error("agent initialization failed"), {
          code: "agent_init_failed",
        });
      eventListener.onEvent({
        event: "agent_lifecycle_state_changed",
        data: {
          state: "running",
          sessionId,
          turnScopeId,
          dialogProcessId: "dp-authoritative",
        },
      });
      if (failureAt === "processing")
        throw Object.assign(new Error("agent processing failed"), {
          code: "agent_processing_failed",
        });
      return {
        sessionId,
        dialogProcessId: "dp-authoritative",
        answer: "done",
        messages: [],
        traces: [],
        executionLogs: [],
      };
    },
    session: {
      readServerNow: () => new Date().toISOString(),
      async getRootSessionSelectedConnectorIds() {
        return [];
      },
      async applyTurnLifecycleEvent(input) {
        if (
          input.eventType === TURN_EVENT.ACTION_ACCEPTED &&
          input.action !== "resend" &&
          !text(input.dialogProcessId)
        ) {
          input.dialogProcessId = `dialog:${input.turnScopeId}`;
        }
        commitInputs.push(structuredClone(input));
        const result = commitTurnLifecycle({
          parentSessionId: "",
          lifecycle,
          event: selectFakeTurnLifecycleRequest(input),
          readPreparedEvent: (eventId) => eventOutbox.find((item) => item.eventId === eventId),
          createEventId: () => `authority-event-${++eventIdSequence}`,
          now: () => authorityNow,
          materializeTerminal: input.terminalStatus
            ? ({ terminalStatus, previousSummaryVersion }) =>
                persistSummary
                  ? {
                      materialized: true,
                      terminalStatus,
                      messages: [],
                      summaryVersion: previousSummaryVersion + 1,
                    }
                  : { materialized: false, reason: "summary_persistence_failed" }
            : undefined,
        });
        if (result.applied) {
          lifecycle = result.lifecycle;
          if (result.committedEvent) {
            eventOutbox = [
              ...eventOutbox,
              { ...result.committedEvent, ordinal: ++committedOrdinal, deliveries: {} },
            ];
          }
          committed.push(input.eventType);
        }
        let userMessage = null;
        if (input.eventType === TURN_EVENT.ACTION_ACCEPTED && input.action !== "resend") {
          userMessage = userMessages.get(input.turnScopeId) || {
            messageUid: `session-message:${input.turnScopeId}`,
            userMessageId: input.userMessage.userMessageId,
            role: "user",
            type: "message",
            content: input.userMessage.content,
            ts: authorityNow,
            sessionId: input.sessionId,
            parentSessionId: AUTHORITATIVE_ROOT_PARENT_SESSION_ID,
            dialogProcessId: input.dialogProcessId,
            parentDialogProcessId: input.userMessage.parentDialogProcessId,
            turnScopeId: input.turnScopeId,
            messageOrigin: input.userMessage.messageOrigin,
            attachments: [],
          };
          userMessages.set(input.turnScopeId, userMessage);
        }
        return {
          ...result,
          ...(input.terminalStatus && result.applied
            ? { turnStatus: result.turn.terminalStatus }
            : {}),
          ...(userMessage
            ? { userMessage, dialogProcessId: input.dialogProcessId, aggregateVersion: 1 }
            : {}),
        };
      },
      async prepareAuthorityEventDelivery({ consumerId }) {
        const events = listPendingAuthorityEvents(eventOutbox, { consumerId });
        for (const { eventId } of events) {
          const result = recordAuthorityEventDeliveryAttempt(eventOutbox, {
            eventId,
            consumerId,
            attemptedAt: new Date().toISOString(),
          });
          if (!result.found) throw new Error(result.reason);
          eventOutbox = result.outbox;
        }
        return {
          found: true,
          events: listPendingAuthorityEvents(eventOutbox, { consumerId }),
          hasMore: false,
        };
      },
      async compactAuthorityEvents({ retainDeliveredAfter }) {
        const result = compactAuthorityEventOutbox(normalizeAuthorityEventOutbox(eventOutbox), {
          retainDeliveredAfter,
        });
        eventOutbox = result.outbox;
        return {
          compacted: result.compacted,
          removed: result.removed,
          nextRetainedDeliveryAt: result.nextRetainedDeliveryAt,
        };
      },
      async acknowledgeAuthorityEvents({ consumerId, acknowledgements = [] } = {}) {
        let deduplicated = 0;
        for (const receipt of acknowledgements) {
          const result = acknowledgeAuthorityEventDelivery(eventOutbox, {
            eventId: receipt.eventId,
            consumerId,
            orderingDomain: receipt.orderingDomain,
            orderingScopeId: receipt.orderingScopeId,
            sequence: receipt.sequence,
            deliveredAt: new Date().toISOString(),
          });
          if (!result.found) return { acknowledged: false, reason: result.reason };
          if (result.deduplicated) deduplicated += 1;
          eventOutbox = result.outbox;
        }
        return {
          acknowledged: true,
          deduplicated,
          drained: listPendingAuthorityEvents(eventOutbox, { consumerId }).length === 0,
        };
      },
    },
  };
  return {
    bot,
    committed: () => [...committed],
    commitInputs: () => structuredClone(commitInputs),
    runCount: () => runCount,
    lastRunConfig: () => structuredClone(lastRunConfig),
    lastTurnAcceptance: () => structuredClone(lastTurnAcceptance),
    lifecycle: () => lifecycle,
    eventOutbox: () => structuredClone(eventOutbox),
  };
}

export const payload = {
  userId: "u1",
  sessionId: "s-authoritative",
  message: "hello",
  turnScopeId: "turn-authoritative",
  createIfAbsent: true,
  config: {
    turnScopeId: "turn-authoritative",
  },
};

export function installLifecycleSnapshotReader(authoritative) {
  authoritative.bot.session.getTurnLifecycleSnapshot = async ({
    sessionId,
    commandId,
    knownSequence,
    terminalLimit,
    resolveRecovery,
  }) => {
    const lifecycle = authoritative.lifecycle();
    const recovery = await resolveRecovery(selectAuthoritativeActiveTurn(lifecycle));
    return {
      found: true,
      snapshot: createAuthoritativeTurnSnapshot({
        lifecycle,
        turnTimings: [],
        terminalTurnScopeIds: Object.keys(lifecycle.turns),
        commandId,
        sessionId,
        knownSequence,
        terminalLimit,
        recovery,
        generatedAt: "2026-07-24T05:42:08.000Z",
      }),
    };
  };
}

export async function requestTurnSnapshot({
  port,
  sessionId,
  commandId,
  commandType = TURN_COMMAND.SNAPSHOT_GET,
}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
      headers: { authorization: "Bearer test-key" },
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("turn snapshot response timeout"));
    }, 2000);
    const settle = (callback, value) => {
      clearTimeout(timer);
      ws.close();
      callback(value);
    };
    ws.on("open", () =>
      ws.send(
        JSON.stringify(
          createProtocolTestCommand({
            commandType,
            userId: "u1",
            sessionId,
            commandId,
            knownSequence: 0,
            terminalLimit: TURN_SNAPSHOT_TERMINAL_LIMIT.DEFAULT,
          }),
        ),
      ),
    );
    ws.on("message", (raw) => {
      const message = JSON.parse(String(raw || "{}"));
      if (message?.event === "error")
        settle(reject, new Error(message?.data?.errorCode || "snapshot_error"));
      if (message?.event === "turn_snapshot") settle(resolve, message.data);
    });
    ws.on("error", (error) => settle(reject, error));
  });
}
