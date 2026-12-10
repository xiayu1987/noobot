/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "./length-thresholds.js";
import { TIME_THRESHOLDS } from "./time-thresholds.js";
import { QUANTITY_THRESHOLDS } from "./quantity-thresholds.js";

import { deepFreeze } from "./deep-freeze.js";
import { text, isObjectLike } from "./value.js";

export const RUNTIME_EVENTS_CONFIG_ENVS = deepFreeze({
  sessionLogControls: {
    log: {
      state: "NOOBOT_RUNTIME_EVENT_STATE_LOG",
      message: "NOOBOT_RUNTIME_EVENT_MESSAGE_LOG",
      interaction: "NOOBOT_RUNTIME_EVENT_INTERACTION_LOG",
      transport: "NOOBOT_RUNTIME_EVENT_TRANSPORT_LOG",
      agentProxy: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_LOG",
      system: "NOOBOT_RUNTIME_EVENT_SYSTEM_LOG",
      frontendLifecycle: "NOOBOT_RUNTIME_EVENT_FRONTEND_LIFECYCLE_LOG",
      agentProxyHttp: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_LOG",
      agentProxyWebSocket: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_WEBSOCKET_LOG",
      agentProxyRoute: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_LOG",
      backendWebSocket: "NOOBOT_RUNTIME_EVENT_BACKEND_WEBSOCKET_LOG",
      backendLifecycle: "NOOBOT_RUNTIME_EVENT_BACKEND_LIFECYCLE_LOG",
    },
    debug: {
      stateMachine: "NOOBOT_RUNTIME_EVENT_STATE_MACHINE_DEBUG",
      resend: "NOOBOT_RUNTIME_EVENT_RESEND_DEBUG",
      stop: "NOOBOT_RUNTIME_EVENT_STOP_DEBUG",
      sessionLogWs: "NOOBOT_RUNTIME_EVENT_SESSION_LOG_WS_DEBUG",
      frontendStopContinue: "NOOBOT_RUNTIME_EVENT_FRONTEND_STOP_CONTINUE_DEBUG",
      frontendReconnectTiming: "NOOBOT_RUNTIME_EVENT_FRONTEND_RECONNECT_TIMING_DEBUG",
      frontendThinkingReplay: "NOOBOT_RUNTIME_EVENT_FRONTEND_THINKING_REPLAY_DEBUG",
      timelinePipeline: "NOOBOT_RUNTIME_EVENT_TIMELINE_PIPELINE_DEBUG",
      frontendToolLogWindow: "NOOBOT_RUNTIME_EVENT_FRONTEND_TOOL_LOG_WINDOW_DEBUG",
      frontendTerminalResolution: "NOOBOT_RUNTIME_EVENT_FRONTEND_TERMINAL_RESOLUTION_DEBUG",
      agentProxyRoute: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_DEBUG",
      workflowDiagnostics: "NOOBOT_RUNTIME_EVENT_WORKFLOW_DIAGNOSTICS_DEBUG",
      contextIdentity: "NOOBOT_RUNTIME_EVENT_CONTEXT_IDENTITY_DEBUG",
      agentContext: "NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_DEBUG",
      agentTransport: "NOOBOT_RUNTIME_EVENT_AGENT_TRANSPORT_DEBUG",
      agentContextProtocol: "NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_PROTOCOL_DEBUG",
      modelContextTrace: "NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG",
      frontendStreamDelta: "NOOBOT_RUNTIME_EVENT_FRONTEND_STREAM_DELTA_DEBUG",
      frontendTransportDiagnostics: "NOOBOT_RUNTIME_EVENT_FRONTEND_TRANSPORT_DIAGNOSTICS_DEBUG",
      fileAccess: "NOOBOT_RUNTIME_EVENT_FILE_ACCESS_DEBUG",
      pluginRunConfig: "NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG",
      semanticTransfer: "NOOBOT_RUNTIME_EVENT_SEMANTIC_TRANSFER_DEBUG",
      agentProxyHttpTrace: "NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_TRACE_DEBUG",
      frontendTurnRuntimeDiagnostics:
        "NOOBOT_RUNTIME_EVENT_FRONTEND_TURN_RUNTIME_DIAGNOSTICS_DEBUG",
      frontendPluginRuntimeDiagnostics:
        "NOOBOT_RUNTIME_EVENT_FRONTEND_PLUGIN_RUNTIME_DIAGNOSTICS_DEBUG",
      frontendMessageMutationDiagnostics:
        "NOOBOT_RUNTIME_EVENT_FRONTEND_MESSAGE_MUTATION_DIAGNOSTICS_DEBUG",
      frontendEventProcessingTiming: "NOOBOT_RUNTIME_EVENT_FRONTEND_EVENT_PROCESSING_TIMING_DEBUG",
      backendDeliveryTiming: "NOOBOT_RUNTIME_EVENT_BACKEND_DELIVERY_TIMING_DEBUG",
    },
  },
  hookRuntimeEvents: {
    mode: "NOOBOT_HOOK_RUNTIME_EVENTS_MODE",
  },
  executionLogControls: {
    sessionTurnFullDebug: "NOOBOT_RUNTIME_EVENT_SESSION_TURN_FULL_DEBUG",
    messagePersistenceSuccessDebug: "NOOBOT_RUNTIME_EVENT_MESSAGE_PERSISTENCE_SUCCESS_DEBUG",
  },
});

export const RUNTIME_EVENTS_CONFIG_DEFAULTS = deepFreeze({
  sessionLogControls: {
    log: {
      state: true,
      message: true,
      interaction: true,
      transport: true,
      agentProxy: true,
      system: true,
      frontendLifecycle: true,
      agentProxyHttp: true,
      agentProxyWebSocket: true,
      agentProxyRoute: true,
      backendWebSocket: true,
      backendLifecycle: true,
    },
    debug: {
      stateMachine: false,
      resend: false,
      stop: false,
      sessionLogWs: false,
      frontendStopContinue: false,
      frontendReconnectTiming: false,
      frontendThinkingReplay: false,
      timelinePipeline: false,
      frontendToolLogWindow: false,
      frontendTerminalResolution: false,
      agentProxyRoute: false,
      workflowDiagnostics: false,
      contextIdentity: false,
      agentContext: false,
      agentTransport: false,
      agentContextProtocol: false,
      modelContextTrace: false,
      frontendStreamDelta: false,
      frontendTransportDiagnostics: false,
      fileAccess: false,
      pluginRunConfig: false,
      semanticTransfer: false,
      agentProxyHttpTrace: false,
      frontendTurnRuntimeDiagnostics: false,
      frontendPluginRuntimeDiagnostics: false,
      frontendMessageMutationDiagnostics: false,
      frontendEventProcessingTiming: false,
      backendDeliveryTiming: false,
    },
  },
  hookRuntimeEvents: {
    mode: "summary",
  },
  executionLogControls: {
    sessionTurnFullDebug: false,
    messagePersistenceSuccessDebug: false,
  },
});

export const RUNTIME_EVENTS_EXECUTION_LOG_EVENT_CONTROLS = deepFreeze({
  session_turn_full: "sessionTurnFullDebug",
  assistant_message_saved: "messagePersistenceSuccessDebug",
  tool_message_saved: "messagePersistenceSuccessDebug",
});

export const RUNTIME_EVENTS_SESSION_LOG_CONTROL_KEYS = deepFreeze({
  state: "state",
  message: "message",
  interaction: "interaction",
  transport: "transport",
  "agent-proxy": "agentProxy",
  system: "system",
  "frontend-lifecycle": "frontendLifecycle",
  "agent-proxy-http": "agentProxyHttp",
  "agent-proxy-websocket": "agentProxyWebSocket",
  "agent-proxy-route": "agentProxyRoute",
  "backend-websocket": "backendWebSocket",
  "backend-lifecycle": "backendLifecycle",
});

export const STREAM_DELTA_DEBUG_TYPE = "stream-delta";
export const FILE_ACCESS_DEBUG_TYPE = "file-access";
export const FILE_TRACE_ID_HEADER = "x-noobot-file-trace-id";

export const RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES = deepFreeze({
  "state-machine": { controlKey: "stateMachine", exposeToClient: true },
  resend: { controlKey: "resend", exposeToClient: true },
  stop: { controlKey: "stop", exposeToClient: true },
  "session-log-ws": { controlKey: "sessionLogWs", exposeToClient: true },
  "stop-continue": { controlKey: "frontendStopContinue", exposeToClient: true },
  "reconnect-timing": { controlKey: "frontendReconnectTiming", exposeToClient: true },
  "thinking-replay": { controlKey: "frontendThinkingReplay", exposeToClient: true },
  "timeline-pipeline": { controlKey: "timelinePipeline", exposeToClient: false },
  "tool-log-window": { controlKey: "frontendToolLogWindow", exposeToClient: true },
  "terminal-resolution": { controlKey: "frontendTerminalResolution", exposeToClient: true },
  "agent-proxy-route": { controlKey: "agentProxyRoute", exposeToClient: false },
  "workflow-diagnostics": { controlKey: "workflowDiagnostics", exposeToClient: true },
  "context-identity": {
    controlKey: "contextIdentity",
    exposeToClient: false,
    executionCategory: "context_identity",
    gatesExecutionBundle: true,
  },
  "agent-context": {
    controlKey: "agentContext",
    exposeToClient: false,
    executionCategory: "agent_context",
    gatesExecutionBundle: true,
  },
  "agent-transport": { controlKey: "agentTransport", exposeToClient: true },
  "agent-context-protocol": {
    controlKey: "agentContextProtocol",
    exposeToClient: false,
    executionCategory: "agent_context_protocol",
    gatesExecutionBundle: true,
  },

  "model-context-trace": {
    controlKey: "modelContextTrace",
    exposeToClient: false,
    executionCategory: "model_context_trace",
    gatesExecutionBundle: true,
  },

  [STREAM_DELTA_DEBUG_TYPE]: { controlKey: "frontendStreamDelta", exposeToClient: true },

  "transport-diagnostics": {
    controlKey: "frontendTransportDiagnostics",
    exposeToClient: true,
  },

  [FILE_ACCESS_DEBUG_TYPE]: { controlKey: "fileAccess", exposeToClient: false },

  "plugin-run-config": { controlKey: "pluginRunConfig", exposeToClient: false },

  "semantic-transfer": {
    controlKey: "semanticTransfer",
    exposeToClient: false,
    executionCategory: "semantic_transfer",
    gatesExecutionBundle: false,
  },

  "agent-proxy-http-trace": { controlKey: "agentProxyHttpTrace", exposeToClient: false },
  "turn-runtime-diagnostics": {
    controlKey: "frontendTurnRuntimeDiagnostics",
    exposeToClient: true,
  },
  "plugin-runtime-diagnostics": {
    controlKey: "frontendPluginRuntimeDiagnostics",
    exposeToClient: true,
  },
  "message-mutation-diagnostics": {
    controlKey: "frontendMessageMutationDiagnostics",
    exposeToClient: true,
  },
  "event-processing-timing": {
    controlKey: "frontendEventProcessingTiming",
    exposeToClient: true,
  },
  "delivery-timing": {
    controlKey: "backendDeliveryTiming",
    exposeToClient: false,
  },
});

export function isRegisteredSessionLogDebugType(debugType) {
  return (
    typeof debugType === "string" &&
    Object.prototype.hasOwnProperty.call(RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES, debugType)
  );
}

const EXECUTION_CATEGORY_DEBUG_TYPES = Object.freeze(
  Object.fromEntries(
    Object.entries(RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES)
      .filter(([, descriptor]) => descriptor.executionCategory)
      .map(([debugType, descriptor]) => [descriptor.executionCategory, debugType]),
  ),
);

export function resolveExecutionCategoryDebugType(category = "") {
  const normalized = text(category).toLowerCase();
  return EXECUTION_CATEGORY_DEBUG_TYPES[normalized] || "";
}

const HOOK_RUNTIME_EVENT_VERBOSE_VALUES = deepFreeze([
  "verbose",
  "trace",
  "debug",
  "full",
  "1",
  "true",
  "on",
  "yes",
]);

function resolveBooleanEnv(env, name, defaultValue) {
  const raw = env?.[name];
  if (raw === undefined || raw === "") return defaultValue;
  const value = String(raw).trim().toLowerCase();
  if (["1", "true", "on", "yes", "enabled"].includes(value)) return true;
  if (["0", "false", "off", "no", "disabled"].includes(value)) return false;
  return defaultValue;
}

export function resolveRuntimeEventsMaxFileBytes() {
  return LENGTH_THRESHOLDS.runtimeEvents.maxFileBytes;
}

export function resolveRuntimeEventsRetentionDays() {
  return TIME_THRESHOLDS.runtimeEvents.retentionDays;
}

export function resolveRuntimeEventsMaxArchives() {
  return QUANTITY_THRESHOLDS.runtimeEvents.maxArchives;
}

function resolveBooleanControls(env, names, defaults) {
  const controls = {};
  for (const key of Object.keys(defaults)) {
    controls[key] = resolveBooleanEnv(env, names[key], defaults[key]);
  }
  return controls;
}

export function resolveRuntimeEventsSessionLogControls(env = process.env) {
  const defaults = RUNTIME_EVENTS_CONFIG_DEFAULTS.sessionLogControls;
  const names = RUNTIME_EVENTS_CONFIG_ENVS.sessionLogControls;
  return {
    log: resolveBooleanControls(env, names.log, defaults.log),
    debug: resolveBooleanControls(env, names.debug, defaults.debug),
  };
}

export function resolveRuntimeEventsExecutionLogControls(env = process.env) {
  return resolveBooleanControls(
    env,
    RUNTIME_EVENTS_CONFIG_ENVS.executionLogControls,
    RUNTIME_EVENTS_CONFIG_DEFAULTS.executionLogControls,
  );
}

const WARNING_LEVELS = new Set(["warn", "error", "fatal"]);
const FAILURE_STATUSES = new Set(["failed", "failure", "error"]);

function isWarningOrFailure(event) {
  if (!isObjectLike(event)) return false;
  const level = text(event.level).toLowerCase();
  const category = text(event.category).toLowerCase();
  const status = String(event.status || event.data?.status || "")
    .trim()
    .toLowerCase();
  return (
    WARNING_LEVELS.has(level) ||
    WARNING_LEVELS.has(category) ||
    FAILURE_STATUSES.has(status) ||
    event.success === false ||
    event.data?.success === false ||
    Boolean(event.error || event.data?.error)
  );
}

export function shouldRecordRuntimeExecutionLog(event = {}, { env = process.env } = {}) {
  if (isWarningOrFailure(event)) return true;
  const debugType = resolveExecutionCategoryDebugType(event?.category);
  const descriptor = RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES[debugType];

  if (descriptor?.gatesExecutionBundle === true) {
    const key = descriptor.controlKey;
    return resolveBooleanEnv(
      env,
      RUNTIME_EVENTS_CONFIG_ENVS.sessionLogControls.debug[key],
      RUNTIME_EVENTS_CONFIG_DEFAULTS.sessionLogControls.debug[key],
    );
  }
  const eventName = String(typeof event === "string" ? event : event?.event || event?.name || "")
    .trim()
    .toLowerCase();
  const controlKey = RUNTIME_EVENTS_EXECUTION_LOG_EVENT_CONTROLS[eventName];
  if (!Object.hasOwn(RUNTIME_EVENTS_EXECUTION_LOG_EVENT_CONTROLS, eventName)) return true;
  return resolveBooleanEnv(
    env,
    RUNTIME_EVENTS_CONFIG_ENVS.executionLogControls[controlKey],
    RUNTIME_EVENTS_CONFIG_DEFAULTS.executionLogControls[controlKey],
  );
}

export function resolveHookRuntimeEventsMode(env = process.env) {
  return (
    text(env?.[RUNTIME_EVENTS_CONFIG_ENVS.hookRuntimeEvents.mode]) ||
    RUNTIME_EVENTS_CONFIG_DEFAULTS.hookRuntimeEvents.mode
  ).toLowerCase();
}

export function isHookRuntimeEventVerboseEnabled(env = process.env) {
  return HOOK_RUNTIME_EVENT_VERBOSE_VALUES.includes(resolveHookRuntimeEventsMode(env));
}
