/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createSessionEventRouter } from "./sessionEventRouter.js";
import { StreamEventEnum } from "../../modules/chat/model/chatConstants.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { createWebSocketTransportSupervisor } from "./webSocketTransportSupervisor.js";
import { closeWebSocket, WEB_SOCKET_CLOSE_CODE } from "./closeWebSocket.js";
import { logTransportDiagnostics } from "../../modules/debug/loggers/transportDiagnosticsLogger.js";
import { emitLazyDebugSafely } from "../../modules/debug/loggers/lazyDebugSink.js";
import { isEventProcessingTimingEnabled } from "../../modules/debug/loggers/eventProcessingTimingLogger.js";
import {
  createEventProcessingTimingRecorder,
  summarizeReceivedEventData,
} from "./chatWebSocketEventObservation.js";
import {
  createTurnLifecycleReceipt,
  TURN_EVENT,
  TURN_LIFECYCLE_WIRE_EVENT,
} from "@noobot/session-protocol";
import {
  AGENT_TRANSPORT_DEBUG_TYPE,
  AGENT_TRANSPORT_ERROR_CODE,
  AGENT_TRANSPORT_EVENT,
  createReconnectControl,
  getAgentCommandIdentity,
  matchesAgentCommandResult,
  parseAgentTransportFrame,
  parseReconnectComplete,
  parseReconnectData,
  summarizeAgentTransportCommand,
} from "@noobot/agent-transport-protocol";
import { EVENT_FAMILY, readProtocolEventPayload } from "@noobot/event-protocol";

import { createWebSocketCommandRequests } from "./chatWebSocketCommandRequests.js";
import { createSocketHandlerRegistry } from "./chatWebSocketSocketHandlers.js";
import {
  createCommandResultError,
  isCommandFailureResult,
  COMMAND_RESULT_EVENTS,
  isEventForStreamScope,
  normalizeTrimmedString,
} from "./chatWebSocketProtocol.js";
import { isFunction } from "@noobot/shared/value";

export function createChatWebSocketClient({
  resolveWebSocketUrl = () => "",
  resolveApiKey = () => "",
  resolveTransportOwner = () => "",
  refreshAuthentication = null,
  sessionLogSink = null,
  translateText = (key = "") => String(key || ""),
} = {}) {
  const transport = createWebSocketTransportSupervisor({
    channelId: "chat",
    resolveWebSocketUrl,
    resolveApiKey,
    resolveTransportOwner,
    refreshAuthentication,
  });
  const streamContexts = new Map();
  let activeReconnectContext = null;
  let protocolRequestSerial = 0;

  let liveEventSubscriber = null;
  const transportClosedSubscribers = new Set();

  const RECONNECT_TIMEOUT_MS = TIME_THRESHOLDS.client.wsReconnectTimeoutMs;
  const sessions = createSessionEventRouter({
    connect,
    current: getActiveSocket,
    owner: resolveTransportOwner,
    fail: closeFailedSocket,
    timeoutMs: RECONNECT_TIMEOUT_MS,
  });
  function logAgentTransportCommand(event, command, extra = {}) {
    return emitLazyDebugSafely(sessionLogSink, AGENT_TRANSPORT_DEBUG_TYPE, event, () =>
      summarizeAgentTransportCommand(command, extra),
    );
  }
  const commandRequests = createWebSocketCommandRequests({
    getActiveSocket: () => getActiveSocket(),
    timeoutMs: RECONNECT_TIMEOUT_MS,
    translateText,
    onCommandSending: (command) =>
      logAgentTransportCommand("frontend.agentTransport.commandSending", command, {
        transport: "websocket",
      }),
    onCommandSent: (command) =>
      logAgentTransportCommand("frontend.agentTransport.commandSent", command, {
        transport: "websocket",
      }),
    onCommandSendFailed: (command, error) =>
      logAgentTransportCommand("frontend.agentTransport.commandSendFailed", command, {
        transport: "websocket",
        errorType: String(error?.name || "Error"),
        errorCode: String(error?.code || ""),
      }),
  });
  const { register: registerSocketHandlers } = createSocketHandlerRegistry();

  function nextRequestId(kind = "command") {
    protocolRequestSerial += 1;
    return `${kind}:${Date.now()}:${protocolRequestSerial}`;
  }
  function normalizeScopeFromPayload(payload = {}) {
    const identity = getAgentCommandIdentity(payload);
    return {
      sessionId: normalizeTrimmedString(identity.sessionId),
      dialogProcessId: normalizeTrimmedString(identity.dialogProcessId),
      turnScopeId: normalizeTrimmedString(identity.turnScopeId),
    };
  }

  function releaseSocketRequests(ws, error) {
    commandRequests.rejectAll(error ?? new Error(translateText("infra.websocketStreamError")));
    sessions.closed(ws);
  }

  function cleanupSocketRef(ws, error) {
    if (!transport.release(ws)) return false;
    releaseSocketRequests(ws, error);
    for (const subscriber of [...transportClosedSubscribers]) {
      try {
        subscriber();
      } catch {
        void 0;
      }
    }
    return true;
  }

  function subscribeTransportClosed(subscriber) {
    if (typeof subscriber !== "function") return () => {};
    transportClosedSubscribers.add(subscriber);
    return () => transportClosedSubscribers.delete(subscriber);
  }

  function closeFailedSocket(ws, reason = "transport_error") {
    cleanupSocketRef(ws);
    closeWebSocket(ws, WEB_SOCKET_CLOSE_CODE.CLIENT_TRANSPORT_FAILURE, reason);
  }

  function getActiveSocket() {
    return transport.current();
  }

  function logLifecycleReceipt(ws, identity, outcome) {
    logTransportDiagnostics("frontend.websocket.lifecycleReceipt", () => ({
      ...identity,
      readyState: Number.isInteger(ws?.readyState) ? ws.readyState : null,
      bufferedAmount: Number.isFinite(ws?.bufferedAmount) ? ws.bufferedAmount : null,
      isCurrentTransport: Boolean(ws) && ws === transport.current(),
      ...outcome,
    }));
  }

  function lifecycleReceiptIdentity(lifecycle) {
    return {
      sessionId: lifecycle.sessionId,
      dialogProcessId: lifecycle.dialogProcessId,
      turnScopeId: lifecycle.turnScopeId,
      eventId: lifecycle.eventId,
      eventType: lifecycle.eventType,
    };
  }

  function rejectTurnLifecycleFrame(ws, envelope, errors) {
    logLifecycleReceipt(
      ws,
      {
        sessionId: envelope.identity.sessionId,
        turnScopeId: envelope.identity.turnScopeId,
        eventId: envelope.identity.eventId,
      },
      { result: "rejected", reasons: errors },
    );
  }

  function admitTurnLifecycleFrame(ws, transportEvent) {
    if (transportEvent.event !== TURN_LIFECYCLE_WIRE_EVENT) {
      return { admitted: true, lifecycle: null };
    }
    const read = readProtocolEventPayload(transportEvent.data, {
      wireEvent: TURN_LIFECYCLE_WIRE_EVENT,
      family: EVENT_FAMILY.TURN_LIFECYCLE,
    });
    if (!read.valid) {
      rejectTurnLifecycleFrame(ws, transportEvent.data, read.errors);
      return { admitted: false, lifecycle: null };
    }
    return { admitted: true, lifecycle: read.payload };
  }

  function acknowledgeTurnLifecycleReceipt(ws, lifecycle) {
    if (lifecycle === null) return;
    const identity = lifecycleReceiptIdentity(lifecycle);
    try {
      ws.send(JSON.stringify(createTurnLifecycleReceipt(lifecycle)));
      logLifecycleReceipt(ws, identity, { result: "sent" });
    } catch (error) {
      logLifecycleReceipt(ws, identity, {
        result: "send_failed",
        errorType: normalizeTrimmedString(error?.name || "Error"),
        errorMessage: normalizeTrimmedString(error?.message),
      });
    }
  }

  function resolveAuthoritativeSequence(data = {}) {
    return Number(data?.ordering?.sequence) || null;
  }

  const recordEventProcessingTiming = createEventProcessingTimingRecorder();

  function findStreamContext({ event, data, channelSessionId }, lifecycle = null) {
    const identity = lifecycle || data?.identity || data;
    if (COMMAND_RESULT_EVENTS.has(event)) {
      const context = streamContexts.get(data.commandId);
      if (
        context &&
        (channelSessionId === undefined || channelSessionId === context.scope.sessionId) &&
        matchesAgentCommandResult(context.payload, data)
      )
        return context;
      return;
    }
    let scopeOwner;
    for (const context of streamContexts.values()) {
      if (!isEventForStreamScope(identity, context.scope, channelSessionId)) continue;
      if (scopeOwner) return;
      scopeOwner = context;
    }
    return scopeOwner;
  }

  function resolveEventOwner({ event, data }, streamContext, hasLiveSubscriber) {
    const reconnectControlEvent =
      event === StreamEventEnum.RECONNECT_DATA ||
      event === StreamEventEnum.RECONNECT_COMPLETE ||
      (event === AGENT_TRANSPORT_EVENT.ERROR &&
        data.code === AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED);
    if (activeReconnectContext && reconnectControlEvent) return "reconnect_handler";
    if (streamContext?.handleProtocolEvent) {
      return "stream_handler";
    }
    if (activeReconnectContext) return "reconnect_handler";
    if (hasLiveSubscriber) return "transport_live_subscriber";
    return "unowned";
  }

  function logCommandAccepted(lifecycleData, streamContext) {
    if (
      lifecycleData?.eventType !== TURN_EVENT.ACTION_ACCEPTED ||
      !streamContext?.payload ||
      streamContext.agentTransportAcceptedLogged === true
    )
      return;
    streamContext.agentTransportAcceptedLogged = true;
    logAgentTransportCommand("frontend.agentTransport.commandAccepted", streamContext.payload, {
      accepted: true,
      acknowledgedByBackend: true,
      transport: "websocket",
      lifecycleEventType: TURN_EVENT.ACTION_ACCEPTED,
      lifecycleEventId: normalizeTrimmedString(lifecycleData.eventId),
      lifecycleRevision: Number(lifecycleData.revision || 0),
    });
  }

  function attachTransportHandlers({ socket: ws, previousSocket }) {
    if (previousSocket) releaseSocketRequests(previousSocket);
    registerSocketHandlers(ws, "transport", {
      open: () => transport.markOpen(ws),
      message: (messageEvent) => {
        if (!transport.isCurrent(ws)) return;
        const timingStartedAt = isEventProcessingTimingEnabled() ? performance.now() : null;
        let parsedEvent = "";
        let parsedData = {};
        try {
          const parsed = JSON.parse(String(messageEvent?.data || "{}"));
          const transportEvent = parseAgentTransportFrame(parsed);
          const admission = admitTurnLifecycleFrame(ws, transportEvent);
          if (!admission.admitted) return;
          const lifecycleData = admission.lifecycle;
          const { event, data } = transportEvent;
          parsedEvent = event;
          parsedData = data;
          const hasLiveSubscriber = isFunction(liveEventSubscriber);
          logTransportDiagnostics("frontend.websocket.transportEventReceived", () => ({
            ...summarizeReceivedEventData(data),
            protocolEvent: event,
            transportSequence: null,
            authoritativeSequence: resolveAuthoritativeSequence(data),
            reconnecting: Boolean(activeReconnectContext),
            activeStream: streamContexts.size > 0,
            hasLiveSubscriber,
          }));
          if (event === AGENT_TRANSPORT_EVENT.READY) {
            transport.markReady(ws, { nextServerInstanceId: data?.serverInstanceId });
            sessions.ready(ws);
            return;
          }
          if (sessions.route(ws, transportEvent)) return;
          const settledRequest = commandRequests.settle(event, data);
          if (settledRequest && transportEvent.channelSessionId === undefined) return;
          const streamContext = findStreamContext(transportEvent, lifecycleData);
          const owner = resolveEventOwner(transportEvent, streamContext, hasLiveSubscriber);
          const dispatchEligible = owner !== "unowned";
          if (owner === "unowned" && streamContext) {
            acknowledgeTurnLifecycleReceipt(ws, lifecycleData);
            streamContext.pendingEvents.push(transportEvent);
            return;
          }
          if (event === TURN_LIFECYCLE_WIRE_EVENT) {
            logCommandAccepted(lifecycleData, streamContext);
            logTransportDiagnostics("frontend.websocket.lifecycleDispatchEvaluated", () => ({
              sessionId: normalizeTrimmedString(lifecycleData?.sessionId),
              parentSessionId: normalizeTrimmedString(lifecycleData?.parentSessionId),
              dialogProcessId: normalizeTrimmedString(lifecycleData?.dialogProcessId),
              turnScopeId: normalizeTrimmedString(lifecycleData?.turnScopeId),
              eventId: normalizeTrimmedString(lifecycleData?.eventId),
              eventType: normalizeTrimmedString(lifecycleData?.eventType),
              transportSequence: Number(data?.seq || 0) || null,
              authoritativeSequence: Number(lifecycleData?.sequence || 0) || null,
              reconnecting: Boolean(activeReconnectContext),
              activeStream: streamContexts.size > 0,
              hasLiveSubscriber,
              dispatchEligible,
              owner,
            }));

            acknowledgeTurnLifecycleReceipt(ws, lifecycleData);
          }
          if (owner === "reconnect_handler") {
            activeReconnectContext.handleProtocolEvent(transportEvent);
          } else if (owner === "stream_handler") {
            streamContext.handleProtocolEvent(transportEvent);
          } else if (owner === "transport_live_subscriber") {
            liveEventSubscriber(transportEvent);
          }
          if (timingStartedAt !== null) {
            recordEventProcessingTiming({
              messageEvent,
              timingStartedAt,
              dispatchEndedAt: performance.now(),
              event,
              data,
              lifecycleData,
              owner,
            });
          }
          logTransportDiagnostics("frontend.websocket.protocolEventDispatched", () => ({
            sessionId: normalizeTrimmedString(data?.sessionId),
            dialogProcessId: normalizeTrimmedString(data?.dialogProcessId),
            turnScopeId: normalizeTrimmedString(data?.turnScopeId),
            eventId: normalizeTrimmedString(data?.eventId || data?.event?.eventId),
            protocolEvent: event,
            transportSequence: Number(data?.seq || 0) || null,
            authoritativeSequence: resolveAuthoritativeSequence(data),
            owner,
            dispatched: dispatchEligible,
          }));
        } catch (error) {
          logTransportDiagnostics("frontend.websocket.transportEventRejected", () => ({
            sessionId: normalizeTrimmedString(parsedData?.sessionId),
            parentSessionId: normalizeTrimmedString(parsedData?.parentSessionId),
            dialogProcessId: normalizeTrimmedString(parsedData?.dialogProcessId),
            turnScopeId: normalizeTrimmedString(parsedData?.turnScopeId),
            protocolEvent: parsedEvent,
            eventId: normalizeTrimmedString(parsedData?.eventId),
            eventType: normalizeTrimmedString(parsedData?.eventType),
            errorType: normalizeTrimmedString(error?.name || "Error"),
            errorMessage: normalizeTrimmedString(error?.message),
            reconnecting: Boolean(activeReconnectContext),
            activeStream: streamContexts.size > 0,
          }));
        }
      },
      error: () => closeFailedSocket(ws),
      close: () => cleanupSocketRef(ws),
    });
    return ws;
  }

  function cancelStreamForTurn({ sessionId = "", turnScopeId = "", dialogProcessId = "" } = {}) {
    if (!sessionId || !turnScopeId) return false;
    let cancelled = false;
    for (const context of streamContexts.values()) {
      const scope = context.scope;
      if (sessionId !== scope.sessionId || turnScopeId !== scope.turnScopeId) continue;
      if (dialogProcessId && scope.dialogProcessId && dialogProcessId !== scope.dialogProcessId)
        continue;
      context.cancel();
      cancelled = true;
    }
    return cancelled;
  }

  function connect() {
    const attempt = transport.acquire();
    if (!attempt?.socket || attempt.reused) return attempt?.socket || null;
    return attachTransportHandlers(attempt);
  }

  async function stream(payload = {}, onEvent = () => {}, options = {}) {
    return new Promise((resolve, reject) => {
      const streamScope = normalizeScopeFromPayload(payload);
      const { commandId } = payload;
      if (!commandId || streamContexts.has(commandId))
        throw new TypeError("Stream requires a unique active commandId");
      const wirePayload = JSON.stringify(payload);
      const streamContext = {
        payload,
        scope: streamScope,
        pendingEvents: [],
      };
      streamContexts.set(commandId, streamContext);
      let settled = false;
      let handshakeTimeout = null;
      let authenticationRetryStarted = false;
      let unregisterStreamHandlers = () => {};
      let unregisterHandshakeHandlers = () => {};
      const finalize = (fn) => {
        if (settled) return;
        settled = true;
        if (handshakeTimeout) {
          clearTimeout(handshakeTimeout);
          handshakeTimeout = null;
        }
        streamContexts.delete(commandId);
        streamContext.pendingEvents.length = 0;
        unregisterHandshakeHandlers();
        unregisterStreamHandlers();
        fn();
      };

      streamContext.cancel = () => finalize(() => resolve());
      streamContext.reject = (error) => finalize(() => reject(error));
      let ws = null;
      beginHandshake();

      function rejectHandshake() {
        finalize(() => reject(new Error(translateText("infra.websocketStreamError"))));
      }

      async function recoverHandshakeAuthentication(failedSocket) {
        if (settled || failedSocket !== ws) return;
        unregisterHandshakeHandlers();
        ws = null;
        if (authenticationRetryStarted || !isFunction(refreshAuthentication)) {
          rejectHandshake();
          return;
        }
        authenticationRetryStarted = true;
        if (handshakeTimeout) {
          clearTimeout(handshakeTimeout);
          handshakeTimeout = null;
        }
        transport.noteFailure(failedSocket);
        closeWebSocket(failedSocket, 1000, "authentication_retry");
        const refreshed = await transport.refreshCredentials();
        if (settled) return;
        if (
          refreshed !== true ||
          !transport.scheduleReconnect(beginHandshake, { immediate: true })
        ) {
          rejectHandshake();
        }
      }

      function bindHandshakeHandlers(candidate) {
        unregisterHandshakeHandlers();
        unregisterHandshakeHandlers = registerSocketHandlers(candidate, `handshake:${commandId}`, {
          open: () => {
            if (!settled && candidate === getActiveSocket()) onSocketReady();
          },
          error: () => void recoverHandshakeAuthentication(candidate),
          close: () => void recoverHandshakeAuthentication(candidate),
        });
      }

      function beginHandshake() {
        if (settled) return;
        try {
          acquireStreamSocket();
        } catch (error) {
          streamContext.reject(error);
        }
      }

      function acquireStreamSocket() {
        ws = getActiveSocket();
        if (!ws || ![WebSocket.OPEN, WebSocket.CONNECTING].includes(ws.readyState)) {
          connect();
          ws = getActiveSocket();
        }
        if (!ws) {
          rejectHandshake();
          return;
        }
        if (ws.readyState === WebSocket.OPEN) {
          onSocketReady();
          return;
        }
        bindHandshakeHandlers(ws);
        if (!handshakeTimeout) {
          handshakeTimeout = setTimeout(() => {
            handshakeTimeout = null;
            void recoverHandshakeAuthentication(ws);
          }, TIME_THRESHOLDS.client.wsReconnectTimeoutMs);
        }
      }

      function onSocketReady() {
        if (handshakeTimeout) {
          clearTimeout(handshakeTimeout);
          handshakeTimeout = null;
        }
        ws = getActiveSocket();
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          finalize(() => reject(new Error(translateText("infra.websocketStreamError"))));
          return;
        }
        transport.markOpen(ws);
        bindStreamSocketHandlers(ws);
        if (settled) return;

        try {
          logAgentTransportCommand("frontend.agentTransport.commandSending", payload, {
            transport: "websocket",
            stream: true,
          });
          ws.send(wirePayload);
          logAgentTransportCommand("frontend.agentTransport.commandSent", payload, {
            transport: "websocket",
            stream: true,
          });
        } catch (error) {
          logAgentTransportCommand("frontend.agentTransport.commandSendFailed", payload, {
            transport: "websocket",
            stream: true,
            errorType: String(error?.name || "Error"),
            errorCode: String(error?.code || ""),
          });
          cleanupSocketRef(ws);
          finalize(() => reject(error));
          closeWebSocket(ws, WEB_SOCKET_CLOSE_CODE.CLIENT_TRANSPORT_FAILURE, "stream_send_failed");
          return;
        }
        try {
          options?.onPayloadSent?.(payload);
        } catch (error) {
          streamContext.reject(error);
        }
      }

      function bindStreamSocketHandlers(streamSocket) {
        if (!streamSocket) return;
        unregisterHandshakeHandlers();
        unregisterStreamHandlers();
        const handleProtocolEvent = (transportEvent) => {
          if (settled) return;
          try {
            const { event, data } = transportEvent;
            onEvent(transportEvent);
            if (!COMMAND_RESULT_EVENTS.has(event)) return;
            if (isCommandFailureResult(event, data)) {
              finalize(() => reject(createCommandResultError(event, data)));
            } else {
              finalize(() => resolve());
            }
          } catch (error) {
            streamContext.reject(error);
          }
        };
        unregisterStreamHandlers = registerSocketHandlers(streamSocket, `stream:${commandId}`, {
          error: () => cleanupSocketRef(streamSocket),
          close: () => {
            cleanupSocketRef(streamSocket);
            if (!settled) {
              finalize(() => reject(new Error(translateText("infra.websocketStreamError"))));
            }
          },
        });
        Object.assign(streamContext, {
          rebindSocket: bindStreamSocketHandlers,
          handleProtocolEvent,
        });
        const pending = streamContext.pendingEvents.splice(0);
        for (const packet of pending) handleProtocolEvent(packet);
      }
    });
  }

  async function reconnect({ identity, knownLifecycleSequenceMap, onReconnectData = () => {} }) {
    return new Promise((resolve, reject) => {
      if (activeReconnectContext) {
        reject(new Error(translateText("infra.reconnectInProgress")));
        return;
      }
      const requestId = nextRequestId("reconnect");
      const reconnectControl = createReconnectControl({
        requestId,
        identity,
        knownLifecycleSequenceMap,
      });
      const currentSessionId = reconnectControl.identity.sessionId;

      const currentSocket = getActiveSocket();
      const reusableSocket =
        currentSocket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(currentSocket.readyState)
          ? currentSocket
          : null;
      const replacement = reusableSocket ? null : transport.replace();
      const previousSocket = reusableSocket ? null : replacement?.previousSocket;
      const ws = reusableSocket || replacement?.socket;
      if (!ws) {
        reject(new Error(translateText("infra.reconnectConnectFailed")));
        return;
      }
      if (replacement?.socket) {
        attachTransportHandlers(replacement);
        for (const context of streamContexts.values()) context.rebindSocket?.(ws);
      }
      const retirePreviousSocket = () => {
        if (!previousSocket || previousSocket === ws) return;
        closeWebSocket(previousSocket, 1000, "replaced_by_reconnect");
      };
      let unregisterReconnectHandlers = () => {};
      const finishReconnect = () => {
        if (activeReconnectContext?.requestId !== requestId) return false;
        activeReconnectContext = null;
        clearTimeout(reconnectTimeout);
        unregisterReconnectHandlers();
        return true;
      };
      const failReconnect = (error) => {
        if (!finishReconnect()) return false;
        reject(error);
        return true;
      };
      const failReconnectTransport = (error) => {
        if (!failReconnect(error)) return;
        cleanupSocketRef(ws, error);
        closeWebSocket(ws, WEB_SOCKET_CLOSE_CODE.CLIENT_TRANSPORT_FAILURE, "reconnect_failed");
      };

      const reconnectTimeout = setTimeout(() => {
        failReconnectTransport(new Error(translateText("infra.reconnectTimeout")));
      }, RECONNECT_TIMEOUT_MS);

      const sendReconnectCommand = () => {
        if (activeReconnectContext?.requestId !== requestId) return;
        try {
          transport.markOpen(ws);
          ws.send(JSON.stringify(reconnectControl));
        } catch (error) {
          failReconnectTransport(error);
        }
      };
      const handleReconnectProtocolEvent = (transportEvent) => {
        if (activeReconnectContext?.requestId !== requestId) return;
        try {
          dispatchReconnectProtocolEvent(transportEvent);
        } catch (error) {
          failReconnectTransport(error);
        }
      };
      function dispatchReconnectProtocolEvent(transportEvent) {
        const { event, data } = transportEvent;
        if (event === AGENT_TRANSPORT_EVENT.READY) return;

        if (
          event === AGENT_TRANSPORT_EVENT.ERROR &&
          data.code === AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED
        ) {
          const error = new Error(data.message);
          error.code = data.code;
          failReconnect(error);
          return;
        }

        if (event === StreamEventEnum.RECONNECT_DATA) {
          const reconnectData = parseReconnectData(data);
          if (reconnectData.requestId !== requestId) {
            logTransportDiagnostics("frontend.websocket.reconnectControlRejected", () => ({
              sessionId: currentSessionId,
              protocolEvent: event,
              reason: "request_id_mismatch",
            }));
            return;
          }
          onReconnectData({ event, data: reconnectData });
          return;
        }

        if (event === StreamEventEnum.RECONNECT_COMPLETE) {
          const reconnectComplete = parseReconnectComplete(data);
          if (reconnectComplete.requestId !== requestId) {
            logTransportDiagnostics("frontend.websocket.reconnectControlRejected", () => ({
              sessionId: currentSessionId,
              protocolEvent: event,
              reason: "request_id_mismatch",
            }));
            return;
          }
          if (!finishReconnect()) return;
          liveEventSubscriber = onReconnectData;
          resolve(reconnectComplete);
          retirePreviousSocket();
          return;
        }

        onReconnectData(transportEvent);
      }
      activeReconnectContext = {
        requestId,
        handleProtocolEvent: handleReconnectProtocolEvent,
        fail: failReconnect,
      };
      unregisterReconnectHandlers = registerSocketHandlers(ws, "reconnect", {
        open: sendReconnectCommand,

        error: () => {
          failReconnectTransport(new Error(translateText("infra.reconnectConnectFailed")));
        },

        close: () => {
          failReconnectTransport(new Error(translateText("infra.reconnectClosed")));
        },
      });
      if (reusableSocket && ws.readyState === WebSocket.OPEN) {
        sendReconnectCommand();
      }
    });
  }

  function requestStop(stopPayload = {}) {
    return requestJson(stopPayload, { expectedEvents: [StreamEventEnum.TURN_LIFECYCLE] }).then(
      () => true,
    );
  }

  const sendJson = commandRequests.sendJson;
  const requestJson = commandRequests.requestJson;

  function dispose() {
    sessions.release();
    transportClosedSubscribers.clear();
    const error = new Error("websocket_client_disposed");
    if (activeReconnectContext) activeReconnectContext.fail(error);
    commandRequests.rejectAll(error);
    for (const context of [...streamContexts.values()]) context.reject(error);
    transport.dispose();
    liveEventSubscriber = null;
  }

  return {
    connect,
    stream,
    reconnect,
    requestStop,
    cancelStreamForTurn,
    sendJson,
    requestJson,
    getActiveSocket,
    getTransportStatus: transport.status,
    subscribeTransportClosed,
    subscribeSessionEvents: sessions.subscribeSessionEvents,
    dispose,
  };
}
