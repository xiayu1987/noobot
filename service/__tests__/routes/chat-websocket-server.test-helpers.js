/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import net from "node:net";
import fs from "node:fs/promises";
import { WebSocket } from "ws";
import { registerChatWebSocketServer } from "../../ws/chat-websocket-server.js";
import { createServiceBotAccess } from "../../services/service-bot-access.js";
import { commitTurnLifecycle } from "@noobot/authoritative-state/application";
import {
  compactAuthorityEventOutbox,
  createEventEnvelope,
  validateProtocolEvent,
  getEventFamily,
} from "@noobot/event-protocol";
import {
  acknowledgeCommittedDelivery as acknowledgeAuthorityEventDelivery,
  normalizeCommittedOutbox as normalizeAuthorityEventOutbox,
  listPendingCommittedEvents as listPendingAuthorityEvents,
  recordCommittedDeliveryAttempt as recordAuthorityEventDeliveryAttempt,
} from "./committed-outbox.fixtures.js";
import {
  AGENT_COMMAND,
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  EXECUTION_QUERY_COMMAND_TYPES,
  createExecutionQueryCommand,
  createInteractionResponseCommand,
  createTurnFinalizeCommand,
  createTurnRunCommand,
  createTurnSnapshotCommand,
  createTurnStopCommand,
  getAgentCommandIdentityKeys,
} from "@noobot/agent-transport-protocol";
import {
  assertTurnAcceptanceUserMessage,
  createEmptyTurnLifecycle,
  materializeTurnTerminalMessages,
} from "@noobot/session-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import {
  deriveAgentExecutionId,
  EXECUTION_KIND,
} from "@noobot/session-protocol/execution-lifecycle";
import { createChatRunService } from "../../services/chat-run-service.js";
import { text } from "@noobot/shared/value";

export function createAcceptedAgentExecutionIdentity({ turnScopeId } = {}) {
  const executionId = deriveAgentExecutionId({ turnScopeId });
  return {
    executionId,
    executionKind: EXECUTION_KIND.AGENT,
    parentExecutionId: "",
    rootExecutionId: executionId,
    origin: {},
    stage: "",
  };
}

export function selectFakeTurnLifecycleRequest({
  sessionCaller,
  persistenceScope,
  parentSessionId,
  createSessionIfAbsent,
  expectedAggregateVersion,
  ...event
}) {
  return event;
}

export function acceptFakeAgentTurnLifecycleEvent(lifecycle, input) {
  const { sessionCaller } = input;
  const event = selectFakeTurnLifecycleRequest(input);
  const acceptance = assertTurnAcceptanceUserMessage({ ...event, sessionCaller });
  const allocatesDialogProcess =
    acceptance.materialize &&
    sessionCaller === SESSION_CALLER.USER &&
    !lifecycle.turns[event.turnScopeId];
  return {
    lifecycleEvent: allocatesDialogProcess
      ? { ...event, dialogProcessId: `dialog:${event.turnScopeId}` }
      : event,
    acceptedUserMessage: acceptance.value,
  };
}

export function createProtocolTestCommand(payload = {}) {
  const action = text(payload?.action).toLowerCase();
  const commandType = text(payload?.commandType).toLowerCase();
  const config = payload?.config && typeof payload.config === "object" ? payload.config : {};
  const turnScopeId = text(payload?.turnScopeId);
  const identitySource = {
    sessionId: text(payload?.sessionId),
    parentSessionId: text(payload?.parentSessionId),
    dialogProcessId: text(payload?.dialogProcessId),
    parentDialogProcessId: text(payload?.parentDialogProcessId),
    turnScopeId,
  };
  const identityFor = (type) => {
    const keys = getAgentCommandIdentityKeys(type);
    for (const [key, value] of Object.entries(identitySource)) {
      if (value && !keys.includes(key)) {
        throw new TypeError(`protocol test command ${type} does not carry identity.${key}`);
      }
    }
    return Object.fromEntries(keys.map((key) => [key, identitySource[key]]));
  };
  const commandId = text(payload?.commandId);
  const derivesCommandId =
    action === "stop" ||
    action === "interaction_response" ||
    !commandType ||
    [AGENT_COMMAND.SEND, AGENT_COMMAND.CONTINUE, AGENT_COMMAND.RESEND].includes(commandType);
  if (commandId && derivesCommandId) {
    throw new TypeError("protocol test command id is derived by the protocol");
  }
  if (action === "stop") {
    return createTurnStopCommand({
      identity: identityFor(AGENT_COMMAND.STOP),
      concurrency: { expectedTurnRevision: payload?.expectedRevision ?? 1 },
      stop: { executionId: payload?.executionId },
    });
  }
  if (action === "interaction_response") {
    return createInteractionResponseCommand({
      identity: identityFor(AGENT_COMMAND.INTERACTION_RESPONSE),
      interaction: { requestId: payload?.requestId, response: payload?.response },
    });
  }
  if (EXECUTION_QUERY_COMMAND_TYPES.includes(commandType)) {
    return createExecutionQueryCommand({
      commandType,
      commandId,
      identity: identityFor(commandType),
      query: { executionId: payload?.executionId, rootExecutionId: payload?.rootExecutionId },
    });
  }
  if (commandType === AGENT_COMMAND.TURN_SNAPSHOT_GET) {
    return createTurnSnapshotCommand({
      commandId,
      identity: identityFor(commandType),
      options: { knownSequence: payload?.knownSequence, terminalLimit: payload?.terminalLimit },
    });
  }
  if (commandType === AGENT_COMMAND.FINALIZE) {
    return createTurnFinalizeCommand({
      commandId,
      identity: identityFor(commandType),
      options: { terminalLimit: payload?.terminalLimit },
    });
  }
  const resolvedRunCommandType = [
    AGENT_COMMAND.SEND,
    AGENT_COMMAND.CONTINUE,
    AGENT_COMMAND.RESEND,
  ].includes(commandType)
    ? commandType
    : action === "continue" || action === "resume"
      ? AGENT_COMMAND.CONTINUE
      : AGENT_COMMAND.SEND;
  if (!turnScopeId) throw new TypeError("protocol test run command requires turnScopeId");
  return createTurnRunCommand({
    commandType: resolvedRunCommandType,
    identity: identityFor(resolvedRunCommandType),
    session: { createIfAbsent: payload?.createIfAbsent === true },
    input: { message: payload?.message || "test message", attachments: payload?.attachments || [] },
    preferences: {
      allowUserInteraction: config.allowUserInteraction,
      sanitizeOutput: config.sanitizeOutput,
      streaming: config.streaming,
      safeConfirmLevel: config.safeConfirmLevel,
      locale: config.locale,
      scenario: config.scenario,
      selectedModel: config.selectedModel,
      memoryModel: config.memoryModel,
      pluginModelConfig: config.pluginModelConfig,
      selectedConnectorIds: config.selectedConnectorIds,
      selectedPlugins: config.selectedPlugins,
    },
    presentation: {
      userMessageId: payload?.userMessageId ?? `user-message:${turnScopeId}`,
      presentationMessageId: payload?.presentationMessageId ?? `assistant-message:${turnScopeId}`,
    },
    concurrency: {
      expectedTurnRevision: payload?.expectedTurnRevision ?? 0,
      expectedAggregateVersion:
        payload?.expectedAggregateVersion ?? config.expectedAggregateVersion ?? 0,
    },
    continuation: {
      dialogProcessId: config.resumeDialogProcessId,
      turnScopeId: config.resumeTurnScopeId,
    },
  });
}

function createInMemoryTerminalMaterializer() {
  const terminalSummaryVersions = new Map();
  return ({ event, terminalStatus, previousSummaryVersion }) => {
    assert.ok(terminalStatus, `unexpected terminal command: ${event.terminalStatus?.command}`);
    const materialization = materializeTurnTerminalMessages({
      messages: [],
      terminalStatus,
      previousSummaryVersion:
        terminalSummaryVersions.get(event.turnScopeId) || previousSummaryVersion,
    });
    if (materialization.materialized) {
      terminalSummaryVersions.set(event.turnScopeId, materialization.summaryVersion);
    }
    return materialization;
  };
}

async function listenChatWebSocketServer({ bot, resolveAuthByApiKey }) {
  const server = createServer((_req, res) => {
    res.statusCode = 404;
    res.end("not-found");
  });
  const { mapAgentRunCommand } = createChatRunService({
    normalizeLocale: (locale = "") => String(locale || "zh-CN"),
    defaultLocale: "zh-CN",
  });
  let currentBot = bot;
  const serviceBotAccess = createServiceBotAccess({ getBot: () => currentBot });
  const registered = registerChatWebSocketServer(server, {
    serviceBotAccess,
    resolveRequestLocale: () => "zh-CN",
    resolveAuthByApiKey,
    mapAgentRunCommand,
    normalizeLocale: (locale = "") => String(locale || "zh-CN"),
    defaultLocale: "zh-CN",
    translateText: (key = "") => String(key || ""),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    bot,
    registered,
    replaceBot: (candidate, beforePublish) =>
      serviceBotAccess.withRetirement(async () => {
        await beforePublish();
        currentBot = candidate;
      }),
    address: (...args) => server.address(...args),
  };
}

export function startAuthoritativeServerWithWs({
  bot,
  resolveAuthByApiKey = () => ({ userId: "primary-user" }),
}) {
  return listenChatWebSocketServer({ bot, resolveAuthByApiKey });
}

export async function startServerWithWs({
  runSession,
  materializeTerminalMessages = createInMemoryTerminalMaterializer(),
  initialTurnLifecycle = createEmptyTurnLifecycle(),
  resolveAuthByApiKey = () => ({ userId: "primary-user" }),
}) {
  let turnLifecycle = structuredClone(initialTurnLifecycle);
  let authorityEventOutbox = [];
  let authorityEventSequence = 0;
  let committedOrdinal = 0;
  const authorityNow = "2026-01-01T00:00:00.000Z";
  const sessionAuthorities = {
    applyTurnLifecycleEvent: async (event = {}) => {
      const { lifecycleEvent, acceptedUserMessage } = acceptFakeAgentTurnLifecycleEvent(
        turnLifecycle,
        event,
      );
      const result = commitTurnLifecycle({
        parentSessionId: "",
        lifecycle: turnLifecycle,
        event: lifecycleEvent,
        eventOutbox: authorityEventOutbox,
        createEventId: () => `test-authority-event-${++authorityEventSequence}`,
        now: () => authorityNow,
        materializeTerminal: event.terminalStatus
          ? ({ terminalStatus, previousSummaryVersion }) =>
              materializeTerminalMessages({
                event: lifecycleEvent,
                terminalStatus,
                previousSummaryVersion,
              })
          : undefined,
      });
      if (result.applied) {
        turnLifecycle = result.lifecycle;
        if (result.committedEvent) {
          authorityEventOutbox = [
            ...authorityEventOutbox,
            { ...result.committedEvent, ordinal: ++committedOrdinal, deliveries: {} },
          ];
        }
      }
      return {
        ...result,
        dialogProcessId: text(result.turn?.dialogProcessId),
        ...(result.applied && acceptedUserMessage
          ? {
              aggregateVersion: 1,
              userMessage: {
                messageUid: `session-message:${event.turnScopeId}`,
                userMessageId: acceptedUserMessage.userMessageId,
                role: "user",
                type: "message",
                content: acceptedUserMessage.content,
                ts: authorityNow,
                sessionId: event.sessionId,
                dialogProcessId: result.turn.dialogProcessId,
                turnScopeId: event.turnScopeId,
                messageOrigin: "natural",
                attachments: [],
              },
            }
          : {}),
      };
    },
    async prepareAuthorityEventDelivery({ consumerId }) {
      const events = listPendingAuthorityEvents(authorityEventOutbox, { consumerId });
      for (const { eventId } of events) {
        const result = recordAuthorityEventDeliveryAttempt(authorityEventOutbox, {
          eventId,
          consumerId,
          attemptedAt: new Date().toISOString(),
        });
        if (!result.found) throw new Error(result.reason);
        authorityEventOutbox = result.outbox;
      }
      return {
        found: true,
        events: listPendingAuthorityEvents(authorityEventOutbox, { consumerId }),
        hasMore: false,
      };
    },
    acknowledgeAuthorityEvents: async ({ consumerId, acknowledgements = [] } = {}) => {
      let delivered = 0;
      for (const receipt of acknowledgements) {
        const result = acknowledgeAuthorityEventDelivery(authorityEventOutbox, {
          eventId: receipt?.eventId,
          consumerId,
          orderingDomain: receipt?.orderingDomain,
          orderingScopeId: receipt?.orderingScopeId,
          sequence: receipt?.sequence,
          deliveredAt: new Date().toISOString(),
        });
        if (!result.found) {
          return { acknowledged: false, reason: result.reason, delivered };
        }
        authorityEventOutbox = result.outbox;
        delivered += 1;
      }
      return {
        acknowledged: true,
        delivered,
        drained: listPendingAuthorityEvents(authorityEventOutbox, { consumerId }).length === 0,
      };
    },
    compactAuthorityEvents: async ({ retainDeliveredAfter }) => {
      const result = compactAuthorityEventOutbox(
        normalizeAuthorityEventOutbox(authorityEventOutbox),
        { retainDeliveredAfter },
      );
      authorityEventOutbox = result.outbox;
      return {
        compacted: result.compacted,
        removed: result.removed,
        nextRetainedDeliveryAt: result.nextRetainedDeliveryAt,
      };
    },
  };
  const testBot = {
    runWorkspaceOperation: (_userId, operation) => operation(),
    resolveExecutionIntent: async ({ turnScopeId }) =>
      createAcceptedAgentExecutionIdentity({ turnScopeId }),
    runSession: async (payload) => {
      payload.eventListener.onEvent({
        event: "agent_lifecycle_state_changed",
        data: {
          state: "running",
          sessionId: payload.sessionId,
          turnScopeId: payload.turnScopeId,
        },
      });
      return runSession(payload);
    },
    session: {
      readServerNow: () => new Date().toISOString(),
      getRootSessionSelectedConnectorIds: async () => [],
      ...sessionAuthorities,
    },
    commitTestAuthorityEvent: async ({
      family,
      identity,
      causality,
      ordering,
      producer,
      payload,
    } = {}) => {
      const sequence = Math.max(1, Number(ordering?.sequence) || ++authorityEventSequence);
      const envelope = createEventEnvelope({
        family,
        schemaVersion: getEventFamily(family).schemaVersion,
        identity: {
          ...identity,
          eventId: String(identity?.eventId || `test-authority-event-${authorityEventSequence}`),
        },
        causality,
        ordering: { ...ordering, sequence },
        producer,
        occurredAt: new Date().toISOString(),
        payload,
      });
      const validation = validateProtocolEvent(envelope);
      if (!validation.valid) {
        throw new TypeError(`invalid test authority event: ${validation.errors.join(",")}`);
      }
      authorityEventOutbox = normalizeAuthorityEventOutbox([
        ...authorityEventOutbox,
        {
          eventId: envelope.identity.eventId,
          ordinal: ++committedOrdinal,
          envelope,
          committedAt: envelope.occurredAt,
          deliveries: {},
        },
      ]);
      return envelope;
    },
  };
  return listenChatWebSocketServer({ bot: testBot, resolveAuthByApiKey });
}

export async function readJsonl(filePath) {
  const content = await fs.readFile(filePath, "utf8");
  return content
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export async function waitForFile(filePath, { timeoutMs = 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      await fs.access(filePath);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw lastError;
}

export async function waitForCondition(
  predicate,
  { timeoutMs = 1000, intervalMs = 5, message = "condition wait timed out" } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(message);
}

export async function closeServer(serverHandle) {
  const server = serverHandle?.server || serverHandle;
  const registered = serverHandle?.registered || null;
  const webSocketServer = registered?.webSocketServer || null;
  for (const client of webSocketServer?.clients || []) {
    client.terminate?.();
  }
  if (webSocketServer && typeof webSocketServer.close === "function") {
    await new Promise((resolve) => {
      try {
        webSocketServer.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  if (!server?.listening) return;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

export async function callChatWs({ port, payload = {}, frame, timeoutMs = 2000 } = {}) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
      headers: { authorization: "Bearer test-key" },
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("chat websocket response timeout"));
    }, timeoutMs);
    const settle = (callback, value) => {
      clearTimeout(timer);
      callback(value);
    };
    ws.on("open", () => ws.send(JSON.stringify(frame ?? createProtocolTestCommand(payload))));
    ws.on("message", (raw) => {
      try {
        const parsed = JSON.parse(String(raw || "{}"));
        messages.push(parsed);
        if (
          parsed?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT &&
          parsed?.data?.outcome === AGENT_COMMAND_RECEIPT_OUTCOME.FAILED
        ) {
          ws.close();
        }
      } catch (error) {
        ws.terminate();
        settle(reject, error);
      }
    });
    ws.on("close", () => settle(resolve, messages));
    ws.on("error", (error) => settle(reject, error));
  });
}

export async function stopChatWs({ port, payload = {}, stopPayload = {}, timeoutMs = 2000 } = {}) {
  return new Promise((resolve, reject) => {
    const messages = [];
    let stopSent = false;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, {
      headers: { authorization: "Bearer test-key" },
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("chat websocket stop timeout"));
    }, timeoutMs);
    const settle = (callback, value) => {
      clearTimeout(timer);
      callback(value);
    };
    ws.on("open", () => {
      ws.send(JSON.stringify(createProtocolTestCommand(payload)));
    });
    ws.on("message", (raw) => {
      try {
        const parsed = JSON.parse(String(raw || "{}"));
        messages.push(parsed);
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
                sessionId: stopPayload.sessionId || payload.sessionId,
                turnScopeId: stopPayload.turnScopeId || payload.turnScopeId,
                expectedRevision: stopPayload.expectedRevision ?? parsed.data.ordering.revision,
                ...stopPayload,
              }),
            ),
          );
        }
      } catch (error) {
        ws.terminate();
        settle(reject, error);
      }
    });
    ws.on("close", () => settle(resolve, messages));
    ws.on("error", (error) => settle(reject, error));
  });
}

export async function requestRawUpgrade({ port, pathName = "/chat/ws" } = {}) {
  return new Promise((resolve, reject) => {
    let response = "";
    const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
      socket.write(
        [
          `GET ${pathName} HTTP/1.1`,
          "Host: 127.0.0.1",
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Sec-WebSocket-Version: 13",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          "Authorization: Bearer test-key",
          "",
          "",
        ].join("\r\n"),
      );
    });
    socket.setTimeout(1000, () => {
      socket.destroy(new Error("raw upgrade response timeout"));
    });
    socket.on("data", (chunk) => {
      response += chunk.toString("utf8");
    });
    socket.on("end", () => resolve(response));
    socket.on("close", () => resolve(response));
    socket.on("error", reject);
  });
}
